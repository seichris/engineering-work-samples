import type { CaseRecord } from '../domain/types';

/**
 * Synthetic internal cases. Every ID, name and amount is invented for this
 * work sample and does not describe a real person, account or company.
 */
export const SYNTHETIC_CASES: readonly CaseRecord[] = [
  {
    caseId: 'CASE-7F3K2',
    accountId: 'ACC-20417',
    accountLabel: 'Tamsin Vireo',
    status: 'open',
    outstandingMinor: 184_500,
    currency: 'USD',
    disputeReference: null,
    revision: 1,
  },
  {
    caseId: 'CASE-2M9QD',
    accountId: 'ACC-31880',
    accountLabel: 'Odalys Brandt',
    status: 'open',
    outstandingMinor: 96_020,
    currency: 'USD',
    disputeReference: null,
    revision: 1,
  },
  {
    caseId: 'CASE-5T1XB',
    accountId: 'ACC-55302',
    accountLabel: 'Ignatius Ferro',
    status: 'open',
    outstandingMinor: 42_000,
    currency: 'USD',
    disputeReference: null,
    revision: 1,
  },
  {
    caseId: 'CASE-8H4WN',
    accountId: 'ACC-64090',
    accountLabel: 'Kestrel Nakamura-Hale',
    status: 'open',
    outstandingMinor: 310_075,
    currency: 'USD',
    disputeReference: null,
    revision: 1,
  },
];
