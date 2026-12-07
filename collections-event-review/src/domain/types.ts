/**
 * Domain types for the account update review prototype.
 *
 * Everything here describes synthetic data. Money is always an integer number
 * of minor units (US cents), never a floating point amount.
 */

export const FEED_SOURCES = ['crm', 'bank_feed'] as const;
export type FeedSource = (typeof FEED_SOURCES)[number];

export type Currency = 'USD';

interface EventEnvelope {
  /** Idempotency key assigned by the source system. A redelivery reuses it. */
  eventId: string;
  source: FeedSource;
  accountId: string;
  /** Version of the account record at the source. Higher means newer. */
  sourceVersion: number;
  /** When the change happened at the source (ISO-8601, UTC). */
  occurredAt: string;
}

/** The bank feed reports the full outstanding balance, not a delta. */
export interface BalanceReported extends EventEnvelope {
  type: 'balance_reported';
  payload: { outstandingMinor: number; currency: Currency };
}

/** The CRM reports the current dispute status for one dispute reference. */
export interface DisputeStatusChanged extends EventEnvelope {
  type: 'dispute_status_changed';
  payload: { disputeStatus: 'opened' | 'withdrawn'; disputeReference: string };
}

export type FeedEvent = BalanceReported | DisputeStatusChanged;
export type FeedEventType = FeedEvent['type'];

/** One arrival from the feed. The same event can be delivered more than once. */
export interface Delivery {
  /** Arrival order, starting at 1. */
  deliveryId: number;
  /** When this consumer received the delivery (ISO-8601, UTC). */
  receivedAt: string;
  /** Untrusted input exactly as received. Validated before use. */
  raw: unknown;
}

export type CaseStatus = 'open' | 'on_hold_dispute' | 'pending_closure_review';

/** Internal case record. Only an operator approval may change it. */
export interface CaseRecord {
  caseId: string;
  accountId: string;
  /** Fictional account holder label, used only for display. */
  accountLabel: string;
  status: CaseStatus;
  outstandingMinor: number;
  currency: Currency;
  disputeReference: string | null;
  /** Incremented each time an approved update changes the case. */
  revision: number;
}

export type IgnoreReason = 'duplicate' | 'stale';
export type QuarantineReason =
  | 'malformed'
  | 'unsupported_type'
  | 'unknown_account'
  | 'event_id_conflict';

/** What the pipeline decided for one delivery, with a reviewer-readable why. */
export type Decision =
  | { outcome: 'accepted'; explanation: string }
  | { outcome: 'ignored'; reason: IgnoreReason; explanation: string }
  | { outcome: 'quarantined'; reason: QuarantineReason; explanation: string; issues: string[] };

export interface LogEntry {
  delivery: Delivery;
  /** The validated event, or null when the delivery could not be parsed. */
  event: FeedEvent | null;
  decision: Decision;
}

export interface FieldChange {
  field: 'outstandingMinor' | 'status' | 'disputeReference';
  label: string;
  from: string;
  to: string;
}

export interface Resolution {
  at: string;
  summary: string;
  /** Changes that were applied to the case. Empty unless approved. */
  appliedChanges: FieldChange[];
}

export type ProposalStatus = 'pending' | 'approved' | 'dismissed' | 'superseded';
export type AnomalyStatus = 'needs_attention' | 'acknowledged';

/** An accepted event waiting for an operator to approve or dismiss it. */
export interface ProposalItem {
  kind: 'proposal';
  itemId: string;
  deliveryId: number;
  event: FeedEvent;
  status: ProposalStatus;
  resolution: Resolution | null;
}

/** A quarantined delivery an operator should look at. It never changes a case. */
export interface AnomalyItem {
  kind: 'anomaly';
  itemId: string;
  deliveryId: number;
  reason: QuarantineReason;
  /**
   * For an event ID conflict: the earlier delivery that first used the ID.
   * While this item is unreviewed, that delivery's proposal cannot be approved.
   */
  conflictsWithDeliveryId: number | null;
  status: AnomalyStatus;
  resolution: Resolution | null;
}

export type QueueItem = ProposalItem | AnomalyItem;

export interface AuditEntry {
  at: string;
  itemId: string;
  action: 'approved' | 'dismissed' | 'acknowledged' | 'superseded';
  summary: string;
}

export interface SeenEvent {
  fingerprint: string;
  deliveryId: number;
}

export interface AcceptedVersion {
  sourceVersion: number;
  deliveryId: number;
}

/**
 * Everything the review screen needs. Treated as immutable: every operation
 * returns a new state. Lookups use Map so that IDs such as "constructor" or
 * "__proto__" arriving from a feed cannot collide with object internals.
 */
export interface ReviewState {
  cases: ReadonlyMap<string, CaseRecord>;
  /** Event IDs already processed, keyed by eventId. */
  seen: ReadonlyMap<string, SeenEvent>;
  /** Newest accepted source version per account and event type. */
  latestAccepted: ReadonlyMap<string, AcceptedVersion>;
  log: readonly LogEntry[];
  queue: readonly QueueItem[];
  audit: readonly AuditEntry[];
}
