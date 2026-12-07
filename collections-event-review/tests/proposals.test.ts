import { describe, expect, it } from 'vitest';
import { proposeCaseUpdate } from '../src/domain/proposals';
import { parseFeedEvent } from '../src/domain/validate';
import type { CaseRecord, CaseStatus, FeedEvent } from '../src/domain/types';
import { CASES, balance, dispute } from './helpers';

function event(raw: unknown): FeedEvent {
  const parsed = parseFeedEvent(raw);
  if (!parsed.ok) throw new Error(`Test setup error: ${parsed.issues.join(' ')}`);
  return parsed.event;
}

function caseWith(overrides: Partial<CaseRecord>): CaseRecord {
  const base = CASES[0];
  if (!base) throw new Error('Test setup error: no base case.');
  return { ...base, ...overrides };
}

describe('proposeCaseUpdate: balance reported', () => {
  const rows: Array<{
    name: string;
    current: Partial<CaseRecord>;
    reported: number;
    balance: number;
    status: CaseStatus;
    cautions: number;
  }> = [
    { name: 'lower balance', current: {}, reported: 40_000, balance: 40_000, status: 'open', cautions: 0 },
    { name: 'unchanged balance', current: {}, reported: 50_000, balance: 50_000, status: 'open', cautions: 0 },
    { name: 'higher balance carries a caution', current: {}, reported: 60_000, balance: 60_000, status: 'open', cautions: 1 },
    { name: 'zero balance asks for a closure review', current: {}, reported: 0, balance: 0, status: 'pending_closure_review', cautions: 0 },
    {
      name: 'zero balance during a dispute leaves the hold',
      current: { status: 'on_hold_dispute', disputeReference: 'DSP-1' },
      reported: 0,
      balance: 0,
      status: 'on_hold_dispute',
      cautions: 1,
    },
    {
      name: 'balance returning above zero reopens a closure review',
      current: { status: 'pending_closure_review', outstandingMinor: 0 },
      reported: 2_500,
      balance: 2_500,
      status: 'open',
      cautions: 2,
    },
  ];

  it.each(rows)('$name', ({ current, reported, balance: expectedBalance, status, cautions }) => {
    const proposal = proposeCaseUpdate(caseWith(current), event(balance(reported)));

    expect(proposal.next.outstandingMinor).toBe(expectedBalance);
    expect(proposal.next.status).toBe(status);
    expect(proposal.cautions).toHaveLength(cautions);
  });

  it('lists each changed field with readable before and after values', () => {
    const proposal = proposeCaseUpdate(caseWith({}), event(balance(0)));

    expect(proposal.changes).toEqual([
      { field: 'outstandingMinor', label: 'Outstanding balance', from: '$500.00', to: '$0.00' },
      { field: 'status', label: 'Case status', from: 'Open', to: 'Pending closure review' },
    ]);
  });

  it('proposes no changes when the case already matches', () => {
    expect(proposeCaseUpdate(caseWith({}), event(balance(50_000))).changes).toEqual([]);
  });

  it('never changes the revision or the case it was given', () => {
    const current = caseWith({});
    const proposal = proposeCaseUpdate(current, event(balance(1)));

    expect(proposal.next.revision).toBe(current.revision);
    expect(current.outstandingMinor).toBe(50_000);
  });
});

describe('proposeCaseUpdate: dispute status', () => {
  const rows: Array<{
    name: string;
    current: Partial<CaseRecord>;
    raw: Record<string, unknown>;
    status: CaseStatus;
    reference: string | null;
    cautions: number;
  }> = [
    { name: 'opened puts the case on hold', current: {}, raw: dispute('opened', 'DSP-1'), status: 'on_hold_dispute', reference: 'DSP-1', cautions: 0 },
    {
      name: 'opened again for the same reference changes nothing',
      current: { status: 'on_hold_dispute', disputeReference: 'DSP-1' },
      raw: dispute('opened', 'DSP-1'),
      status: 'on_hold_dispute',
      reference: 'DSP-1',
      cautions: 0,
    },
    {
      name: 'a second dispute does not replace the first',
      current: { status: 'on_hold_dispute', disputeReference: 'DSP-1' },
      raw: dispute('opened', 'DSP-2'),
      status: 'on_hold_dispute',
      reference: 'DSP-1',
      cautions: 1,
    },
    {
      name: 'withdrawn releases the matching hold',
      current: { status: 'on_hold_dispute', disputeReference: 'DSP-1' },
      raw: dispute('withdrawn', 'DSP-1'),
      status: 'open',
      reference: null,
      cautions: 0,
    },
    {
      name: 'withdrawn with a zero balance asks for a closure review',
      current: { status: 'on_hold_dispute', disputeReference: 'DSP-1', outstandingMinor: 0 },
      raw: dispute('withdrawn', 'DSP-1'),
      status: 'pending_closure_review',
      reference: null,
      cautions: 0,
    },
    {
      name: 'withdrawn for another reference changes nothing',
      current: { status: 'on_hold_dispute', disputeReference: 'DSP-1' },
      raw: dispute('withdrawn', 'DSP-7'),
      status: 'on_hold_dispute',
      reference: 'DSP-1',
      cautions: 1,
    },
    { name: 'withdrawn with no dispute changes nothing', current: {}, raw: dispute('withdrawn', 'DSP-1'), status: 'open', reference: null, cautions: 1 },
  ];

  it.each(rows)('$name', ({ current, raw, status, reference, cautions }) => {
    const proposal = proposeCaseUpdate(caseWith(current), event(raw));

    expect(proposal.next.status).toBe(status);
    expect(proposal.next.disputeReference).toBe(reference);
    expect(proposal.cautions).toHaveLength(cautions);
  });
});
