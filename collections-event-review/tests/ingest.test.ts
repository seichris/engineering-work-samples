import { describe, expect, it } from 'vitest';
import { createInitialState, ingestAll } from '../src/domain/ingest';
import { approveProposal } from '../src/domain/review';
import { SYNTHETIC_CASES } from '../src/fixtures/cases';
import { SCENARIOS } from '../src/fixtures/feeds';
import { AT, balance, caseFor, dispute, outcomes, receive, start } from './helpers';

describe('ingest: fresh events', () => {
  it('accepts the first update and queues a proposal without changing the case', () => {
    const state = receive(start(), balance(40_000));

    expect(outcomes(state)).toEqual(['accepted']);
    expect(state.queue).toMatchObject([{ kind: 'proposal', itemId: 'Q-001', deliveryId: 1, status: 'pending' }]);
    expect(caseFor(state, 'ACC-1')).toEqual(caseFor(start(), 'ACC-1'));
  });

  it('accepts a newer version and explains what it replaced', () => {
    const state = receive(start(), balance(40_000), balance(30_000, { eventId: 'EVT-BAL-2', sourceVersion: 6 }));

    expect(outcomes(state)).toEqual(['accepted', 'accepted']);
    expect(state.log[1]?.decision.explanation).toContain('version 6 is newer than version 5');
  });

  it('tracks versions per account and per event type', () => {
    const state = receive(
      start(),
      balance(40_000, { sourceVersion: 9 }),
      // Lower version numbers, but a different aspect and a different account.
      dispute('opened', 'DSP-1', { sourceVersion: 2 }),
      balance(10_000, { eventId: 'EVT-BAL-2', accountId: 'ACC-2', sourceVersion: 1 }),
    );

    expect(outcomes(state)).toEqual(['accepted', 'accepted', 'accepted']);
  });
});

describe('ingest: duplicates', () => {
  it('ignores an identical redelivery even though it arrives later', () => {
    const state = receive(start(), balance(40_000), balance(40_000));

    expect(outcomes(state)).toEqual(['accepted', 'ignored:duplicate']);
    expect(state.queue).toHaveLength(1);
    expect(state.log[1]?.decision.explanation).toContain('delivery 1');
  });

  it('replaying a whole batch adds log entries and nothing else', () => {
    const batch = [balance(40_000), dispute('opened', 'DSP-1'), balance(0, { eventId: 'EVT-BAL-2', accountId: 'ACC-2' })];
    const once = receive(start(), ...batch);
    const twice = receive(once, ...batch);

    expect(outcomes(twice).slice(3)).toEqual(['ignored:duplicate', 'ignored:duplicate', 'ignored:duplicate']);
    expect(twice.queue).toEqual(once.queue);
    expect(twice.cases).toEqual(once.cases);
    expect(twice.latestAccepted).toEqual(once.latestAccepted);
  });

  it('still recognises a redelivery of an event that was ignored or quarantined', () => {
    const stale = balance(45_000, { eventId: 'EVT-BAL-0', sourceVersion: 4 });
    const unknown = balance(1, { eventId: 'EVT-BAL-X', accountId: 'ACC-404' });
    const state = receive(start(), balance(40_000), stale, unknown, stale, unknown);

    expect(outcomes(state)).toEqual([
      'accepted',
      'ignored:stale',
      'quarantined:unknown_account',
      'ignored:duplicate',
      'ignored:duplicate',
    ]);
  });
});

describe('ingest: stale events', () => {
  it.each([
    ['an older version', 4],
    ['the same version under a new event ID', 5],
  ])('ignores %s', (_name, sourceVersion) => {
    const state = receive(start(), balance(40_000), balance(45_000, { eventId: 'EVT-BAL-LATE', sourceVersion }));

    expect(outcomes(state)).toEqual(['accepted', 'ignored:stale']);
    expect(state.queue).toHaveLength(1);
    expect(state.log[1]?.decision.explanation).toContain('not newer than version 5');
  });

  it('stays stale after the newer update was approved', () => {
    const accepted = receive(start(), balance(40_000));
    const approved = approveProposal(accepted, 'Q-001', AT);
    if (!approved.ok) throw new Error(approved.message);

    const state = receive(approved.state, balance(45_000, { eventId: 'EVT-BAL-LATE', sourceVersion: 4 }));

    expect(outcomes(state)).toEqual(['accepted', 'ignored:stale']);
    expect(caseFor(state, 'ACC-1').outstandingMinor).toBe(40_000);
  });
});

describe('ingest: superseding', () => {
  it('closes an older pending proposal when a newer snapshot of the same aspect arrives', () => {
    const state = receive(start(), balance(40_000), balance(30_000, { eventId: 'EVT-BAL-2', sourceVersion: 6 }));

    expect(state.queue.map((item) => item.status)).toEqual(['superseded', 'pending']);
    expect(state.queue[0]?.resolution?.summary).toContain('Superseded by delivery 2');
    expect(state.audit).toMatchObject([{ itemId: 'Q-001', action: 'superseded' }]);
    expect(caseFor(state, 'ACC-1').outstandingMinor).toBe(50_000);
  });

  it('leaves approved proposals and other aspects alone', () => {
    const first = receive(start(), balance(40_000), dispute('opened', 'DSP-1'));
    const approved = approveProposal(first, 'Q-001', AT);
    if (!approved.ok) throw new Error(approved.message);

    const state = receive(approved.state, balance(30_000, { eventId: 'EVT-BAL-2', sourceVersion: 6 }));

    expect(state.queue.map((item) => item.status)).toEqual(['approved', 'pending', 'pending']);
  });
});

describe('ingest: quarantine', () => {
  it('quarantines a reused event ID with different content and keeps the first version', () => {
    const state = receive(start(), balance(40_000), balance(4_000));

    expect(outcomes(state)).toEqual(['accepted', 'quarantined:event_id_conflict']);
    expect(state.queue[1]).toMatchObject({ kind: 'anomaly', reason: 'event_id_conflict', conflictsWithDeliveryId: 1 });
    expect(state.seen.get('EVT-BAL-1')?.deliveryId).toBe(1);
  });

  it('quarantines an update for an account with no case', () => {
    const state = receive(start(), balance(1, { accountId: 'ACC-404' }));

    expect(outcomes(state)).toEqual(['quarantined:unknown_account']);
    expect(state.queue).toMatchObject([{ kind: 'anomaly', status: 'needs_attention' }]);
  });

  it('quarantines unreadable input with the list of problems and derives nothing from it', () => {
    const state = receive(start(), balance(2875.5, { sourceVersion: '5' }), 'not json');

    expect(outcomes(state)).toEqual(['quarantined:malformed', 'quarantined:malformed']);
    expect(state.log[0]?.event).toBeNull();
    expect(state.log[0]?.decision).toMatchObject({ issues: [expect.stringContaining('sourceVersion'), expect.stringContaining('outstandingMinor')] });
    expect(state.seen.size).toBe(0);
  });

  it('treats IDs that collide with object internals as ordinary strings', () => {
    const odd = balance(1, { eventId: 'constructor', accountId: '__proto__' });
    const state = receive(start(), odd, odd);

    expect(outcomes(state)).toEqual(['quarantined:unknown_account', 'ignored:duplicate']);
  });
});

describe('ingest: purity', () => {
  it('returns a new state and leaves the previous one untouched', () => {
    const before = receive(start(), balance(40_000));
    const snapshot = structuredClone(before);

    receive(before, balance(30_000, { eventId: 'EVT-BAL-2', sourceVersion: 6 }));

    expect(before).toEqual(snapshot);
  });
});

describe('fixture feeds', () => {
  const run = (id: string) => {
    const scenario = SCENARIOS.find((candidate) => candidate.id === id);
    if (!scenario) throw new Error(`Unknown scenario ${id}.`);
    return ingestAll(createInitialState(SYNTHETIC_CASES), scenario.deliveries);
  };

  it('classifies the mixed feed the way the README describes', () => {
    const state = run('mixed');

    expect(outcomes(state)).toEqual([
      'accepted',
      'accepted',
      'ignored:duplicate',
      'ignored:stale',
      'accepted',
      'quarantined:unknown_account',
      'quarantined:event_id_conflict',
      'quarantined:malformed',
      'quarantined:unsupported_type',
      'accepted',
      'accepted',
      'accepted',
    ]);
    expect(state.queue.map((item) => `${item.itemId}:${item.status}`)).toEqual([
      'Q-001:superseded',
      'Q-002:superseded',
      'Q-005:pending',
      'Q-006:needs_attention',
      'Q-007:needs_attention',
      'Q-008:needs_attention',
      'Q-009:needs_attention',
      'Q-010:pending',
      'Q-011:pending',
      'Q-012:pending',
    ]);
    expect([...state.cases.values()]).toEqual(SYNTHETIC_CASES);
  });

  it('treats a full replay as duplicates', () => {
    expect(outcomes(run('replay'))).toEqual([
      'accepted',
      'accepted',
      'accepted',
      'ignored:duplicate',
      'ignored:duplicate',
      'ignored:duplicate',
    ]);
  });

  it('handles an empty feed', () => {
    const state = run('quiet');

    expect(state.log).toEqual([]);
    expect(state.queue).toEqual([]);
  });
});
