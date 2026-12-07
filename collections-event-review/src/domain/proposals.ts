import { CASE_STATUS_LABEL, formatMinor } from './format';
import type { CaseRecord, FeedEvent, FieldChange } from './types';

export interface Proposal {
  /** The case as it would look if an operator approved the update. */
  next: CaseRecord;
  /** Field-by-field difference between the current case and `next`. */
  changes: FieldChange[];
  /** Things the reviewer should check before approving. */
  cautions: string[];
}

function diff(current: CaseRecord, next: CaseRecord): FieldChange[] {
  const changes: FieldChange[] = [];
  if (current.outstandingMinor !== next.outstandingMinor) {
    changes.push({
      field: 'outstandingMinor',
      label: 'Outstanding balance',
      from: formatMinor(current.outstandingMinor),
      to: formatMinor(next.outstandingMinor),
    });
  }
  if (current.status !== next.status) {
    changes.push({
      field: 'status',
      label: 'Case status',
      from: CASE_STATUS_LABEL[current.status],
      to: CASE_STATUS_LABEL[next.status],
    });
  }
  if (current.disputeReference !== next.disputeReference) {
    changes.push({
      field: 'disputeReference',
      label: 'Dispute reference',
      from: current.disputeReference ?? 'None',
      to: next.disputeReference ?? 'None',
    });
  }
  return changes;
}

/**
 * Works out what an accepted event would change on the internal case.
 *
 * This only ever produces a proposal. It is derived from the case as it is
 * now, so a proposal shown after an earlier approval reflects that approval.
 * Closing a case is never proposed: a zero balance only moves the case to
 * "pending closure review" for a person to decide.
 */
export function proposeCaseUpdate(current: CaseRecord, event: FeedEvent): Proposal {
  const cautions: string[] = [];
  let next: CaseRecord = current;

  if (event.type === 'balance_reported') {
    const reported = event.payload.outstandingMinor;
    next = { ...next, outstandingMinor: reported };

    if (reported > current.outstandingMinor) {
      cautions.push(
        'The reported balance is higher than the case balance. Confirm the reason with the bank feed owner before approving.',
      );
    }
    if (reported === 0 && current.status === 'open') {
      next = { ...next, status: 'pending_closure_review' };
    } else if (reported === 0 && current.status === 'on_hold_dispute') {
      cautions.push('The balance is zero but a dispute is open, so the case status is left on hold.');
    } else if (reported > 0 && current.status === 'pending_closure_review') {
      next = { ...next, status: 'open' };
      cautions.push('The balance is no longer zero, so the case would return to open.');
    }
  } else {
    const { disputeStatus, disputeReference } = event.payload;
    const onHoldFor = current.status === 'on_hold_dispute' ? current.disputeReference : null;

    if (disputeStatus === 'opened') {
      if (onHoldFor !== null && onHoldFor !== disputeReference) {
        cautions.push(
          `The case is already on hold for dispute ${onHoldFor}. This prototype tracks one dispute per case, so nothing would change.`,
        );
      } else {
        next = { ...next, status: 'on_hold_dispute', disputeReference };
      }
    } else if (onHoldFor === disputeReference) {
      next = {
        ...next,
        status: current.outstandingMinor === 0 ? 'pending_closure_review' : 'open',
        disputeReference: null,
      };
    } else {
      cautions.push(
        `The case has no open dispute with reference ${disputeReference}, so there is nothing to withdraw.`,
      );
    }
  }

  return { next, changes: diff(current, next), cautions };
}
