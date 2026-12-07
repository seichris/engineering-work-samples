import type { CaseStatus, FeedEventType, FeedSource } from './types';

/**
 * Formats integer cents as dollars using integer arithmetic only, so the
 * display can never drift from the stored amount.
 */
export function formatMinor(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new RangeError(`Amount must be a whole number of cents, received ${amountMinor}.`);
  }
  const sign = amountMinor < 0 ? '-' : '';
  const absolute = Math.abs(amountMinor);
  const dollars = Math.trunc(absolute / 100).toLocaleString('en-US');
  const cents = String(absolute % 100).padStart(2, '0');
  return `${sign}$${dollars}.${cents}`;
}

/** Shows the time part of a UTC timestamp without any local-time conversion. */
export function formatUtcTime(iso: string): string {
  return `${iso.slice(11, 19)} UTC`;
}

export const SOURCE_LABEL: Record<FeedSource, string> = {
  crm: 'CRM',
  bank_feed: 'Bank feed',
};

export const EVENT_TYPE_LABEL: Record<FeedEventType, string> = {
  balance_reported: 'balance',
  dispute_status_changed: 'dispute status',
};

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  open: 'Open',
  on_hold_dispute: 'On hold: dispute',
  pending_closure_review: 'Pending closure review',
};
