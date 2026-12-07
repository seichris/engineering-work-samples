import { proposeCaseUpdate } from './proposals';
import type { AnomalyItem, AuditEntry, ProposalItem, QueueItem, Resolution, ReviewState } from './types';

export const DISMISS_REASONS = {
  source_data_incorrect: 'Source data looks incorrect',
  needs_source_confirmation: 'Needs confirmation from the source team first',
  handled_outside_tool: 'Already handled outside this tool',
} as const;
export type DismissReason = keyof typeof DISMISS_REASONS;

export function isDismissReason(value: string): value is DismissReason {
  return Object.hasOwn(DISMISS_REASONS, value);
}

/** Operator actions either succeed with a new state or explain why not. */
export type ActionResult =
  | { ok: true; state: ReviewState; message: string }
  | { ok: false; message: string };

const NOT_PENDING: Record<Exclude<ProposalItem['status'], 'pending'>, string> = {
  approved: 'This update was already approved.',
  dismissed: 'This update was already dismissed.',
  superseded: 'This update was superseded by a newer one and can no longer be approved or dismissed.',
};

function findPendingProposal(state: ReviewState, itemId: string): ProposalItem | string {
  const item = state.queue.find((candidate) => candidate.itemId === itemId);
  if (!item) return `No review item with ID ${itemId}.`;
  if (item.kind !== 'proposal') return 'Quarantined events carry no proposal to approve or dismiss.';
  if (item.status !== 'pending') return NOT_PENDING[item.status];
  return item;
}

/**
 * Event ID conflicts raised against a delivery: later deliveries that reused
 * its event ID with different content. Kept as history even once reviewed.
 */
export function idConflicts(state: ReviewState, deliveryId: number): AnomalyItem[] {
  return state.queue.filter(
    (item): item is AnomalyItem =>
      item.kind === 'anomaly' &&
      item.reason === 'event_id_conflict' &&
      item.conflictsWithDeliveryId === deliveryId,
  );
}

/**
 * The conflicts that still block approval of a delivery's proposal. An ID is
 * "disputed" until an operator has reviewed every conflicting delivery; only
 * then is it reasonable to trust the original enough to apply it.
 */
export function openIdConflicts(state: ReviewState, deliveryId: number): AnomalyItem[] {
  return idConflicts(state, deliveryId).filter((item) => item.status === 'needs_attention');
}

function resolve(
  state: ReviewState,
  resolved: QueueItem,
  action: AuditEntry['action'],
  resolution: Resolution,
): ReviewState {
  return {
    ...state,
    queue: state.queue.map((item) => (item.itemId === resolved.itemId ? resolved : item)),
    audit: [...state.audit, { at: resolution.at, itemId: resolved.itemId, action, summary: resolution.summary }],
  };
}

/**
 * Applies a pending proposal to the internal case. The proposal is recomputed
 * from the case as it is at approval time, so the operator approves exactly
 * what is applied even if another approval landed in between.
 */
export function approveProposal(state: ReviewState, itemId: string, at: string): ActionResult {
  const item = findPendingProposal(state, itemId);
  if (typeof item === 'string') return { ok: false, message: item };

  const disputes = openIdConflicts(state, item.deliveryId);
  if (disputes.length > 0) {
    const deliveries = disputes.map((dispute) => dispute.deliveryId).join(', ');
    return {
      ok: false,
      message:
        `Approval is on hold: event ID ${item.event.eventId} was reused with different content ` +
        `(delivery ${deliveries}). Review the quarantined delivery first.`,
    };
  }

  const current = state.cases.get(item.event.accountId);
  if (!current) return { ok: false, message: `No internal case for account ${item.event.accountId}.` };

  const { next, changes } = proposeCaseUpdate(current, item.event);
  const changed = changes.length > 0;
  const summary = changed
    ? `Approved for ${current.caseId}: ${changes.map((c) => `${c.label} ${c.from} to ${c.to}`).join('; ')}.`
    : `Confirmed for ${current.caseId}: the case already matched this update, so nothing changed.`;
  const resolution: Resolution = { at, summary, appliedChanges: changes };

  const withCase: ReviewState = changed
    ? { ...state, cases: new Map(state.cases).set(current.accountId, { ...next, revision: current.revision + 1 }) }
    : state;

  return {
    ok: true,
    state: resolve(withCase, { ...item, status: 'approved', resolution }, 'approved', resolution),
    message: summary,
  };
}

/** Closes a pending proposal without changing the case. A reason is required. */
export function dismissProposal(
  state: ReviewState,
  itemId: string,
  reason: DismissReason,
  at: string,
): ActionResult {
  const item = findPendingProposal(state, itemId);
  if (typeof item === 'string') return { ok: false, message: item };

  const summary = `Dismissed without changing the case. Reason: ${DISMISS_REASONS[reason]}.`;
  const resolution: Resolution = { at, summary, appliedChanges: [] };
  return {
    ok: true,
    state: resolve(state, { ...item, status: 'dismissed', resolution }, 'dismissed', resolution),
    message: summary,
  };
}

/**
 * Records that an operator has looked at a quarantined delivery. Reviewing the
 * last open event ID conflict releases the hold on the original proposal; it
 * never approves it. The operator still decides that separately.
 */
export function acknowledgeAnomaly(state: ReviewState, itemId: string, at: string): ActionResult {
  const item = state.queue.find((candidate) => candidate.itemId === itemId);
  if (!item) return { ok: false, message: `No review item with ID ${itemId}.` };
  if (item.kind !== 'anomaly') return { ok: false, message: 'Only quarantined events can be marked as reviewed.' };
  if (item.status !== 'needs_attention') return { ok: false, message: 'This event was already marked as reviewed.' };

  const original = item.conflictsWithDeliveryId;
  const releasesHold =
    original !== null &&
    openIdConflicts(state, original).every((conflict) => conflict.itemId === item.itemId) &&
    state.queue.some(
      (candidate) =>
        candidate.kind === 'proposal' && candidate.deliveryId === original && candidate.status === 'pending',
    );

  const summary = releasesHold
    ? `Marked as reviewed. No case was changed. The proposal from delivery ${original} is no longer on hold.`
    : 'Marked as reviewed. No case was changed.';
  const resolution: Resolution = { at, summary, appliedChanges: [] };
  const resolved: AnomalyItem = { ...item, status: 'acknowledged', resolution };
  return { ok: true, state: resolve(state, resolved, 'acknowledged', resolution), message: summary };
}

/** Items that still need an operator decision. */
export function openItems(state: ReviewState): QueueItem[] {
  return state.queue.filter((item) => item.status === 'pending' || item.status === 'needs_attention');
}
