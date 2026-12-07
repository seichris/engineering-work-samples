import { EVENT_TYPE_LABEL } from './format';
import { parseFeedEvent } from './validate';
import type {
  AuditEntry,
  CaseRecord,
  Decision,
  Delivery,
  FeedEvent,
  QuarantineReason,
  QueueItem,
  ReviewState,
} from './types';

export function createInitialState(cases: readonly CaseRecord[]): ReviewState {
  return {
    cases: new Map(cases.map((record) => [record.accountId, record])),
    seen: new Map(),
    latestAccepted: new Map(),
    log: [],
    queue: [],
    audit: [],
  };
}

/**
 * Updates are versioned snapshots of one aspect of one account, so "newest
 * version wins" is tracked per account and event type.
 */
export function aspectKey(event: FeedEvent): string {
  return JSON.stringify([event.accountId, event.type]);
}

/**
 * Canonical content of an event, used to tell a harmless redelivery from a
 * reused event ID that carries different data. Field order is fixed here so
 * equal events always produce equal strings. Delivery metadata is excluded.
 */
export function fingerprint(event: FeedEvent): string {
  const payload =
    event.type === 'balance_reported'
      ? [event.payload.outstandingMinor, event.payload.currency]
      : [event.payload.disputeStatus, event.payload.disputeReference];
  return JSON.stringify([
    event.eventId,
    event.source,
    event.accountId,
    event.sourceVersion,
    event.occurredAt,
    event.type,
    ...payload,
  ]);
}

export function queueItemId(deliveryId: number): string {
  return `Q-${String(deliveryId).padStart(3, '0')}`;
}

function record(
  state: ReviewState,
  delivery: Delivery,
  event: FeedEvent | null,
  decision: Decision,
): ReviewState {
  return { ...state, log: [...state.log, { delivery, event, decision }] };
}

function quarantine(
  state: ReviewState,
  delivery: Delivery,
  event: FeedEvent | null,
  reason: QuarantineReason,
  explanation: string,
  issues: string[] = [],
  conflictsWithDeliveryId: number | null = null,
): ReviewState {
  const item: QueueItem = {
    kind: 'anomaly',
    itemId: queueItemId(delivery.deliveryId),
    deliveryId: delivery.deliveryId,
    reason,
    conflictsWithDeliveryId,
    status: 'needs_attention',
    resolution: null,
  };
  const next = record(state, delivery, event, { outcome: 'quarantined', reason, explanation, issues });
  return { ...next, queue: [...next.queue, item] };
}

function accept(state: ReviewState, delivery: Delivery, event: FeedEvent): ReviewState {
  const key = aspectKey(event);
  const aspect = EVENT_TYPE_LABEL[event.type];
  const previous = state.latestAccepted.get(key);

  // A newer snapshot replaces any older one still waiting for review. The
  // older proposal is closed without touching the case.
  const supersededAudit: AuditEntry[] = [];
  const queue = state.queue.map((item): QueueItem => {
    if (item.kind !== 'proposal' || item.status !== 'pending' || aspectKey(item.event) !== key) {
      return item;
    }
    const summary =
      `Superseded by delivery ${delivery.deliveryId} (source version ${event.sourceVersion}). ` +
      'No case change was made.';
    supersededAudit.push({ at: delivery.receivedAt, itemId: item.itemId, action: 'superseded', summary });
    return {
      ...item,
      status: 'superseded',
      resolution: { at: delivery.receivedAt, summary, appliedChanges: [] },
    };
  });

  const explanation = previous
    ? `Source version ${event.sourceVersion} is newer than version ${previous.sourceVersion}, ` +
      `the latest ${aspect} update already accepted for this account. Queued for review.`
    : `First ${aspect} update received for this account (source version ${event.sourceVersion}). ` +
      'Queued for review.';

  const next = record(state, delivery, event, { outcome: 'accepted', explanation });
  return {
    ...next,
    latestAccepted: new Map(state.latestAccepted).set(key, {
      sourceVersion: event.sourceVersion,
      deliveryId: delivery.deliveryId,
    }),
    queue: [
      ...queue,
      {
        kind: 'proposal',
        itemId: queueItemId(delivery.deliveryId),
        deliveryId: delivery.deliveryId,
        event,
        status: 'pending',
        resolution: null,
      },
    ],
    audit: [...state.audit, ...supersededAudit],
  };
}

/**
 * Decides what to do with one delivery. Pure: the same state and delivery
 * always give the same result, and nothing outside the returned state changes.
 *
 * Order of checks:
 *   1. shape        - unreadable or unsupported input is quarantined
 *   2. event ID     - an identical redelivery is ignored; a reused ID with
 *                     different content is quarantined, never auto-resolved,
 *                     and puts the first delivery's pending approval on hold
 *                     (see review.ts)
 *   3. account      - an update for an account with no case is quarantined
 *   4. version      - a snapshot that is not newer than the accepted one is
 *                     ignored as stale
 *   5. otherwise    - accepted and queued; the case itself is not changed
 */
export function ingest(state: ReviewState, delivery: Delivery): ReviewState {
  const parsed = parseFeedEvent(delivery.raw);
  if (!parsed.ok) {
    const explanation =
      parsed.reason === 'unsupported_type'
        ? 'The event is well formed but its type is outside what this prototype handles, so it was set aside.'
        : 'The event could not be read safely, so nothing was derived from it.';
    return quarantine(state, delivery, null, parsed.reason, explanation, parsed.issues);
  }

  const event = parsed.event;
  const print = fingerprint(event);
  const firstSeen = state.seen.get(event.eventId);
  if (firstSeen) {
    if (firstSeen.fingerprint === print) {
      return record(state, delivery, event, {
        outcome: 'ignored',
        reason: 'duplicate',
        explanation:
          `Event ID ${event.eventId} was already processed as delivery ${firstSeen.deliveryId} ` +
          'with identical content. Processing it again would change nothing, so it was skipped.',
      });
    }
    return quarantine(
      state,
      delivery,
      event,
      'event_id_conflict',
      `Event ID ${event.eventId} was already used by delivery ${firstSeen.deliveryId} with different ` +
        'content. Neither version is trusted automatically. If the first delivery is still waiting for ' +
        'review, its approval is on hold until this one has been reviewed; an approval already made is ' +
        'kept as recorded.',
      [],
      firstSeen.deliveryId,
    );
  }

  const withSeen: ReviewState = {
    ...state,
    seen: new Map(state.seen).set(event.eventId, { fingerprint: print, deliveryId: delivery.deliveryId }),
  };

  if (!state.cases.has(event.accountId)) {
    return quarantine(
      withSeen,
      delivery,
      event,
      'unknown_account',
      `No internal case exists for account ${event.accountId}, so there is nothing to propose a change to.`,
    );
  }

  const latest = state.latestAccepted.get(aspectKey(event));
  if (latest && event.sourceVersion <= latest.sourceVersion) {
    return record(withSeen, delivery, event, {
      outcome: 'ignored',
      reason: 'stale',
      explanation:
        `Source version ${event.sourceVersion} is not newer than version ${latest.sourceVersion}, ` +
        `already accepted from delivery ${latest.deliveryId}. Applying it would roll the ` +
        `${EVENT_TYPE_LABEL[event.type]} back to older information.`,
    });
  }

  return accept(withSeen, delivery, event);
}

export function ingestAll(state: ReviewState, deliveries: readonly Delivery[]): ReviewState {
  return deliveries.reduce(ingest, state);
}
