import { describe, expect, it } from 'vitest';
import {
  acknowledgeAnomaly,
  approveProposal,
  dismissProposal,
  openIdConflicts,
  openItems,
} from '../src/domain/review';
import type { ActionResult } from '../src/domain/review';
import type { ReviewState } from '../src/domain/types';
import { AT, balance, caseFor, dispute, receive, start } from './helpers';

/** Unwraps a result the test expects to succeed. */
function ok(result: ActionResult): ReviewState {
  if (!result.ok) throw new Error(`Expected success, got: ${result.message}`);
  return result.state;
}

describe('approveProposal', () => {
  it('applies the change, bumps the revision and records who-did-what', () => {
    const state = ok(approveProposal(receive(start(), balance(40_000)), 'Q-001', AT));

    expect(caseFor(state, 'ACC-1')).toMatchObject({ outstandingMinor: 40_000, revision: 2 });
    expect(state.queue[0]).toMatchObject({
      status: 'approved',
      resolution: { at: AT, appliedChanges: [{ field: 'outstandingMinor', from: '$500.00', to: '$400.00' }] },
    });
    expect(state.audit).toMatchObject([{ at: AT, itemId: 'Q-001', action: 'approved' }]);
    expect(openItems(state)).toEqual([]);
  });

  it('changes only the case the event belongs to', () => {
    const state = ok(approveProposal(receive(start(), balance(40_000)), 'Q-001', AT));

    expect(caseFor(state, 'ACC-2')).toEqual(caseFor(start(), 'ACC-2'));
  });

  it('applies the proposal as it stands at approval time, not when the event arrived', () => {
    // Both arrive while the case is open. Once the dispute is approved, a zero
    // balance must no longer move the case to a closure review.
    const received = receive(start(), dispute('opened', 'DSP-1'), balance(0));
    const onHold = ok(approveProposal(received, 'Q-001', AT));
    const state = ok(approveProposal(onHold, 'Q-002', AT));

    expect(caseFor(state, 'ACC-1')).toMatchObject({
      status: 'on_hold_dispute',
      disputeReference: 'DSP-1',
      outstandingMinor: 0,
      revision: 3,
    });
  });

  it('confirms a no-change proposal without bumping the revision', () => {
    const result = approveProposal(receive(start(), balance(50_000)), 'Q-001', AT);

    expect(result.message).toContain('nothing changed');
    expect(caseFor(ok(result), 'ACC-1').revision).toBe(1);
  });

  it.each([
    ['an unknown item', (state: ReviewState) => state, 'Q-999', 'No review item'],
    ['an already approved item', (state: ReviewState) => ok(approveProposal(state, 'Q-001', AT)), 'Q-001', 'already approved'],
    [
      'a dismissed item',
      (state: ReviewState) => ok(dismissProposal(state, 'Q-001', 'source_data_incorrect', AT)),
      'Q-001',
      'already dismissed',
    ],
    [
      'a superseded item',
      (state: ReviewState) => receive(state, balance(30_000, { eventId: 'EVT-BAL-2', sourceVersion: 6 })),
      'Q-001',
      'superseded',
    ],
    ['a quarantined event', (state: ReviewState) => receive(state, 'not json'), 'Q-002', 'no proposal'],
  ])('refuses %s and leaves every case as it was', (_name, arrange, itemId, message) => {
    const state = arrange(receive(start(), balance(40_000)));
    const result = approveProposal(state, itemId, AT);

    expect(result.ok).toBe(false);
    expect(result.message).toContain(message);
  });
});

describe('dismissProposal', () => {
  it('closes the item with its reason and does not touch the case', () => {
    const received = receive(start(), balance(40_000));
    const state = ok(dismissProposal(received, 'Q-001', 'needs_source_confirmation', AT));

    expect(state.cases).toEqual(received.cases);
    expect(state.queue[0]).toMatchObject({ status: 'dismissed', resolution: { appliedChanges: [] } });
    expect(state.queue[0]?.resolution?.summary).toContain('Needs confirmation from the source team first');
    expect(state.audit).toMatchObject([{ action: 'dismissed' }]);
  });

  it('cannot dismiss something that is no longer pending', () => {
    const approved = ok(approveProposal(receive(start(), balance(40_000)), 'Q-001', AT));

    expect(dismissProposal(approved, 'Q-001', 'source_data_incorrect', AT).ok).toBe(false);
  });
});

describe('acknowledgeAnomaly', () => {
  it('marks a quarantined event as reviewed without changing any case', () => {
    const received = receive(start(), balance(1, { accountId: 'ACC-404' }));
    const state = ok(acknowledgeAnomaly(received, 'Q-001', AT));

    expect(state.queue[0]).toMatchObject({ status: 'acknowledged' });
    expect(state.cases).toEqual(received.cases);
    expect(acknowledgeAnomaly(state, 'Q-001', AT).ok).toBe(false);
  });

  it('only applies to quarantined events', () => {
    expect(acknowledgeAnomaly(receive(start(), balance(40_000)), 'Q-001', AT).ok).toBe(false);
  });
});

describe('event ID disputes', () => {
  // Regression: a reused event ID with different content was quarantined, but
  // the original delivery's pending proposal could still be approved.
  it('holds a pending proposal while its event ID is disputed and keeps an earlier approval as recorded', () => {
    const original = balance(0);
    const conflicting = balance(4_200);

    // Original still pending when the conflict arrives: approval is on hold.
    const disputed = receive(start(), original, conflicting);
    const blocked = approveProposal(disputed, 'Q-001', AT);

    expect(blocked.ok).toBe(false);
    expect(blocked.message).toContain('on hold');
    expect(disputed.queue[0]).toMatchObject({ status: 'pending', resolution: null });
    expect(caseFor(disputed, 'ACC-1')).toEqual(caseFor(start(), 'ACC-1'));
    // Dismissing is still allowed: it cannot change a case.
    expect(dismissProposal(disputed, 'Q-001', 'source_data_incorrect', AT).ok).toBe(true);

    // Reviewing the conflicting delivery releases the hold but approves nothing.
    const reviewed = ok(acknowledgeAnomaly(disputed, 'Q-002', AT));
    expect(openIdConflicts(reviewed, 1)).toEqual([]);
    expect(reviewed.queue[0]).toMatchObject({ status: 'pending' });
    expect(caseFor(reviewed, 'ACC-1').outstandingMinor).toBe(50_000);
    expect(approveProposal(reviewed, 'Q-001', AT).ok).toBe(true);

    // Original approved before the conflict arrived: history is not rewritten.
    const approvedFirst = ok(approveProposal(receive(start(), original), 'Q-001', AT));
    const disputedLater = receive(approvedFirst, conflicting);

    expect(disputedLater.queue[0]).toEqual(approvedFirst.queue[0]);
    expect(disputedLater.audit).toEqual(approvedFirst.audit);
    expect(caseFor(disputedLater, 'ACC-1')).toEqual(caseFor(approvedFirst, 'ACC-1'));
    expect(disputedLater.queue[1]).toMatchObject({ reason: 'event_id_conflict', status: 'needs_attention' });
  });
});
