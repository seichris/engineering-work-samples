import { describe, expect, it } from 'vitest';
import { parseFeedEvent } from '../src/domain/validate';
import { balance, dispute } from './helpers';

describe('parseFeedEvent', () => {
  it('normalises a valid balance event and drops fields it does not know', () => {
    const result = parseFeedEvent({ ...balance(40_000), internalNote: 'ignored', payload: { outstandingMinor: 40_000, currency: 'USD', extra: true } });

    expect(result).toEqual({
      ok: true,
      event: {
        eventId: 'EVT-BAL-1',
        source: 'bank_feed',
        accountId: 'ACC-1',
        sourceVersion: 5,
        occurredAt: '2026-11-18T09:00:00Z',
        type: 'balance_reported',
        payload: { outstandingMinor: 40_000, currency: 'USD' },
      },
    });
  });

  it('accepts a zero balance and a dispute event', () => {
    expect(parseFeedEvent(balance(0)).ok).toBe(true);
    expect(parseFeedEvent(dispute('withdrawn', 'DSP-9')).ok).toBe(true);
  });

  const malformed: Array<[name: string, raw: unknown, issue: string]> = [
    ['null', null, 'JSON object'],
    ['a string', 'EVT-1', 'JSON object'],
    ['an array', [balance(1)], 'JSON object'],
    ['missing event ID', balance(1, { eventId: undefined }), 'eventId'],
    ['blank event ID', balance(1, { eventId: '   ' }), 'eventId'],
    ['missing account', balance(1, { accountId: '' }), 'accountId'],
    ['unknown source', balance(1, { source: 'spreadsheet' }), 'source must be one of'],
    ['version sent as text', balance(1, { sourceVersion: '5' }), 'sourceVersion'],
    ['version zero', balance(1, { sourceVersion: 0 }), 'sourceVersion'],
    ['fractional version', balance(1, { sourceVersion: 1.5 }), 'sourceVersion'],
    ['local timestamp', balance(1, { occurredAt: '2026-11-18 09:00' }), 'occurredAt'],
    ['impossible date', balance(1, { occurredAt: '2026-13-45T09:00:00Z' }), 'occurredAt'],
    ['missing type', balance(1, { type: undefined }), 'type'],
    ['missing payload', balance(1, { payload: undefined }), 'payload'],
    ['fractional cents', balance(2875.5), 'outstandingMinor'],
    ['amount sent as text', balance(1, { payload: { outstandingMinor: '100', currency: 'USD' } }), 'outstandingMinor'],
    ['negative balance', balance(-1), 'outstandingMinor'],
    ['amount beyond exact integer range', balance(Number.MAX_SAFE_INTEGER + 1), 'outstandingMinor'],
    ['other currency', balance(1, { payload: { outstandingMinor: 1, currency: 'EUR' } }), 'currency'],
    ['balance from the CRM', balance(1, { source: 'crm' }), 'only accepted from bank_feed'],
    ['dispute from the bank feed', dispute('opened', 'DSP-1', { source: 'bank_feed' }), 'only accepted from crm'],
    ['unknown dispute status', dispute('escalated' as 'opened', 'DSP-1'), 'disputeStatus'],
    ['blank dispute reference', dispute('opened', ''), 'disputeReference'],
  ];

  it.each(malformed)('rejects %s as malformed', (_name, raw, issue) => {
    const result = parseFeedEvent(raw);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('malformed');
    expect(result.issues.join(' ')).toContain(issue);
  });

  it('reports every problem, not just the first', () => {
    const result = parseFeedEvent(balance(12.5, { sourceVersion: '5', eventId: '' }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toHaveLength(3);
  });

  it('separates a well-formed but unsupported type from broken input', () => {
    const result = parseFeedEvent(balance(1, { type: 'contact_preference_changed', payload: { channel: 'post' } }));

    expect(result).toEqual({
      ok: false,
      reason: 'unsupported_type',
      issues: ['Event type "contact_preference_changed" is not handled by this prototype.'],
    });
  });

  it('does not mistake an inherited property name for a supported type', () => {
    const result = parseFeedEvent(balance(1, { type: 'toString' }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unsupported_type');
  });
});
