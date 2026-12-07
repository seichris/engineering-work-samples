import { createInitialState, ingest } from '../src/domain/ingest';
import type { CaseRecord, ReviewState } from '../src/domain/types';

/** Small synthetic cases used only by tests. */
export const CASES: readonly CaseRecord[] = [
  {
    caseId: 'CASE-A',
    accountId: 'ACC-1',
    accountLabel: 'Test Holder A',
    status: 'open',
    outstandingMinor: 50_000,
    currency: 'USD',
    disputeReference: null,
    revision: 1,
  },
  {
    caseId: 'CASE-B',
    accountId: 'ACC-2',
    accountLabel: 'Test Holder B',
    status: 'open',
    outstandingMinor: 20_000,
    currency: 'USD',
    disputeReference: null,
    revision: 1,
  },
];

export const AT = '2026-11-18T10:00:00Z';

/** A raw balance event as the bank feed would send it. */
export function balance(outstandingMinor: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventId: 'EVT-BAL-1',
    source: 'bank_feed',
    accountId: 'ACC-1',
    sourceVersion: 5,
    occurredAt: '2026-11-18T09:00:00Z',
    type: 'balance_reported',
    payload: { outstandingMinor, currency: 'USD' },
    ...overrides,
  };
}

/** A raw dispute event as the CRM would send it. */
export function dispute(
  disputeStatus: 'opened' | 'withdrawn',
  disputeReference: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    eventId: 'EVT-DSP-1',
    source: 'crm',
    accountId: 'ACC-1',
    sourceVersion: 3,
    occurredAt: '2026-11-18T09:00:00Z',
    type: 'dispute_status_changed',
    payload: { disputeStatus, disputeReference },
    ...overrides,
  };
}

export function start(cases: readonly CaseRecord[] = CASES): ReviewState {
  return createInitialState(cases);
}

/** Delivers raw bodies in order, numbering them after what was already received. */
export function receive(state: ReviewState, ...raws: unknown[]): ReviewState {
  return raws.reduce<ReviewState>((current, raw) => {
    const deliveryId = current.log.length + 1;
    const receivedAt = `2026-11-18T09:30:${String(deliveryId).padStart(2, '0')}Z`;
    return ingest(current, { deliveryId, receivedAt, raw });
  }, state);
}

/** Compact decision per delivery, for example "accepted" or "ignored:stale". */
export function outcomes(state: ReviewState): string[] {
  return state.log.map(({ decision }) =>
    decision.outcome === 'accepted' ? 'accepted' : `${decision.outcome}:${decision.reason}`,
  );
}

export function caseFor(state: ReviewState, accountId: string): CaseRecord {
  const record = state.cases.get(accountId);
  if (!record) throw new Error(`Test setup error: no case for ${accountId}.`);
  return record;
}
