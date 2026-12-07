import type { Delivery } from '../domain/types';

export interface Scenario {
  id: string;
  label: string;
  description: string;
  deliveries: readonly Delivery[];
}

/** Numbers deliveries in arrival order so fixtures stay easy to reorder. */
function deliveries(items: ReadonlyArray<{ receivedAt: string; raw: unknown }>): Delivery[] {
  return items.map((item, index) => ({ deliveryId: index + 1, ...item }));
}

const balance1845to1420 = {
  eventId: 'EVT-BNK-000481',
  source: 'bank_feed',
  accountId: 'ACC-20417',
  sourceVersion: 12,
  occurredAt: '2026-11-18T09:13:52Z',
  type: 'balance_reported',
  payload: { outstandingMinor: 142_000, currency: 'USD' },
};

const disputeOpened = {
  eventId: 'EVT-CRM-009913',
  source: 'crm',
  accountId: 'ACC-31880',
  sourceVersion: 7,
  occurredAt: '2026-11-18T09:14:20Z',
  type: 'dispute_status_changed',
  payload: { disputeStatus: 'opened', disputeReference: 'DSP-5521' },
};

const balancePaidOff = {
  eventId: 'EVT-BNK-000502',
  source: 'bank_feed',
  accountId: 'ACC-55302',
  sourceVersion: 4,
  occurredAt: '2026-11-18T09:16:01Z',
  type: 'balance_reported',
  payload: { outstandingMinor: 0, currency: 'USD' },
};

/**
 * Synthetic feed scenarios. The raw bodies are deliberately untyped: they
 * stand in for JSON arriving from another system and include bad input.
 */
export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'mixed',
    label: 'Mixed morning feed',
    description: 'Fresh, duplicate, stale and unreadable updates across four accounts.',
    deliveries: deliveries([
      { receivedAt: '2026-11-18T09:14:07Z', raw: balance1845to1420 },
      { receivedAt: '2026-11-18T09:14:31Z', raw: disputeOpened },
      // The bank feed redelivers the first event unchanged.
      { receivedAt: '2026-11-18T09:15:02Z', raw: balance1845to1420 },
      // An older balance snapshot arrives late.
      {
        receivedAt: '2026-11-18T09:15:40Z',
        raw: {
          eventId: 'EVT-BNK-000477',
          source: 'bank_feed',
          accountId: 'ACC-20417',
          sourceVersion: 11,
          occurredAt: '2026-11-18T08:58:10Z',
          type: 'balance_reported',
          payload: { outstandingMinor: 160_000, currency: 'USD' },
        },
      },
      { receivedAt: '2026-11-18T09:16:12Z', raw: balancePaidOff },
      // No internal case exists for this account.
      {
        receivedAt: '2026-11-18T09:16:55Z',
        raw: {
          eventId: 'EVT-CRM-009920',
          source: 'crm',
          accountId: 'ACC-70001',
          sourceVersion: 2,
          occurredAt: '2026-11-18T09:16:40Z',
          type: 'dispute_status_changed',
          payload: { disputeStatus: 'opened', disputeReference: 'DSP-5524' },
        },
      },
      // Same event ID as the paid-off balance above, but a different amount.
      // The earlier proposal must not be approvable while this is unreviewed.
      {
        receivedAt: '2026-11-18T09:17:20Z',
        raw: { ...balancePaidOff, payload: { outstandingMinor: 4_200, currency: 'USD' } },
      },
      // Version sent as text and an amount that is not whole cents.
      {
        receivedAt: '2026-11-18T09:18:03Z',
        raw: {
          eventId: 'EVT-BNK-000509',
          source: 'bank_feed',
          accountId: 'ACC-64090',
          sourceVersion: '5',
          occurredAt: '2026-11-18T09:17:48Z',
          type: 'balance_reported',
          payload: { outstandingMinor: 2875.5, currency: 'USD' },
        },
      },
      // Well formed, but a type this prototype deliberately does not handle.
      {
        receivedAt: '2026-11-18T09:18:47Z',
        raw: {
          eventId: 'EVT-CRM-009931',
          source: 'crm',
          accountId: 'ACC-64090',
          sourceVersion: 3,
          occurredAt: '2026-11-18T09:18:30Z',
          type: 'contact_preference_changed',
          payload: { channel: 'post' },
        },
      },
      // A newer balance for the first account. Supersedes delivery 1 if it is
      // still waiting for review.
      {
        receivedAt: '2026-11-18T09:19:30Z',
        raw: {
          eventId: 'EVT-BNK-000515',
          source: 'bank_feed',
          accountId: 'ACC-20417',
          sourceVersion: 13,
          occurredAt: '2026-11-18T09:19:12Z',
          type: 'balance_reported',
          payload: { outstandingMinor: 120_000, currency: 'USD' },
        },
      },
      // Balance goes up: accepted, but the proposal carries a caution.
      {
        receivedAt: '2026-11-18T09:20:11Z',
        raw: {
          eventId: 'EVT-BNK-000521',
          source: 'bank_feed',
          accountId: 'ACC-64090',
          sourceVersion: 6,
          occurredAt: '2026-11-18T09:19:55Z',
          type: 'balance_reported',
          payload: { outstandingMinor: 335_075, currency: 'USD' },
        },
      },
      {
        receivedAt: '2026-11-18T09:21:05Z',
        raw: {
          eventId: 'EVT-CRM-009940',
          source: 'crm',
          accountId: 'ACC-31880',
          sourceVersion: 9,
          occurredAt: '2026-11-18T09:20:48Z',
          type: 'dispute_status_changed',
          payload: { disputeStatus: 'withdrawn', disputeReference: 'DSP-5521' },
        },
      },
    ]),
  },
  {
    id: 'replay',
    label: 'Replay after reconnect',
    description: 'The feed reconnects and redelivers everything it already sent.',
    deliveries: deliveries([
      { receivedAt: '2026-11-18T13:02:11Z', raw: balance1845to1420 },
      { receivedAt: '2026-11-18T13:02:12Z', raw: disputeOpened },
      { receivedAt: '2026-11-18T13:02:14Z', raw: balancePaidOff },
      { receivedAt: '2026-11-18T13:07:40Z', raw: balance1845to1420 },
      { receivedAt: '2026-11-18T13:07:40Z', raw: disputeOpened },
      { receivedAt: '2026-11-18T13:07:41Z', raw: balancePaidOff },
    ]),
  },
  {
    id: 'quiet',
    label: 'Quiet feed',
    description: 'No updates have arrived. Shows the empty states.',
    deliveries: [],
  },
];
