import { FEED_SOURCES } from './types';
import type { FeedEvent, FeedEventType, FeedSource } from './types';

/** Each supported event type is only trusted from the system that owns it. */
export const EXPECTED_SOURCE: Record<FeedEventType, FeedSource> = {
  balance_reported: 'bank_feed',
  dispute_status_changed: 'crm',
};

export type ParseResult =
  | { ok: true; event: FeedEvent }
  | { ok: false; reason: 'malformed' | 'unsupported_type'; issues: string[] };

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isSupportedType(value: unknown): value is FeedEventType {
  return typeof value === 'string' && Object.hasOwn(EXPECTED_SOURCE, value);
}

function isUtcTimestamp(value: unknown): value is string {
  return typeof value === 'string' && ISO_UTC.test(value) && !Number.isNaN(Date.parse(value));
}

/**
 * Validates one raw delivery body and returns a normalised event.
 *
 * Nothing is coerced: "12" is not a version and 250.75 is not an amount. A
 * feed that sends the wrong shape is quarantined for a person to look at
 * rather than being guessed into something that fits.
 */
export function parseFeedEvent(raw: unknown): ParseResult {
  if (!isRecord(raw)) {
    return { ok: false, reason: 'malformed', issues: ['Event must be a JSON object.'] };
  }

  const issues: string[] = [];

  if (!isNonEmptyString(raw.eventId)) issues.push('eventId must be a non-empty string.');
  if (!isNonEmptyString(raw.accountId)) issues.push('accountId must be a non-empty string.');
  if (!FEED_SOURCES.includes(raw.source as FeedSource)) {
    issues.push(`source must be one of: ${FEED_SOURCES.join(', ')}.`);
  }
  if (!Number.isSafeInteger(raw.sourceVersion) || (raw.sourceVersion as number) < 1) {
    issues.push('sourceVersion must be a positive integer.');
  }
  if (!isUtcTimestamp(raw.occurredAt)) {
    issues.push('occurredAt must be an ISO-8601 UTC timestamp, for example 2026-11-18T09:14:07Z.');
  }

  if (!isNonEmptyString(raw.type)) {
    issues.push('type must be a non-empty string.');
    return { ok: false, reason: 'malformed', issues };
  }
  if (!isSupportedType(raw.type)) {
    // A well-formed envelope carrying a type this prototype does not handle is
    // reported separately from a broken one: the fix is different.
    if (issues.length === 0) {
      return {
        ok: false,
        reason: 'unsupported_type',
        issues: [`Event type "${raw.type}" is not handled by this prototype.`],
      };
    }
    issues.push(`type "${raw.type}" is not supported.`);
    return { ok: false, reason: 'malformed', issues };
  }

  const type = raw.type;
  if (FEED_SOURCES.includes(raw.source as FeedSource) && raw.source !== EXPECTED_SOURCE[type]) {
    issues.push(`${type} is only accepted from ${EXPECTED_SOURCE[type]}, not ${String(raw.source)}.`);
  }

  const payload = isRecord(raw.payload) ? raw.payload : null;
  if (!payload) issues.push('payload must be a JSON object.');

  if (payload && type === 'balance_reported') {
    if (!Number.isSafeInteger(payload.outstandingMinor) || (payload.outstandingMinor as number) < 0) {
      issues.push('payload.outstandingMinor must be a non-negative integer number of cents.');
    }
    if (payload.currency !== 'USD') issues.push('payload.currency must be USD.');
  }
  if (payload && type === 'dispute_status_changed') {
    if (payload.disputeStatus !== 'opened' && payload.disputeStatus !== 'withdrawn') {
      issues.push('payload.disputeStatus must be "opened" or "withdrawn".');
    }
    if (!isNonEmptyString(payload.disputeReference)) {
      issues.push('payload.disputeReference must be a non-empty string.');
    }
  }

  if (issues.length > 0 || !payload) return { ok: false, reason: 'malformed', issues };

  const envelope = {
    eventId: raw.eventId as string,
    source: raw.source as FeedSource,
    accountId: raw.accountId as string,
    sourceVersion: raw.sourceVersion as number,
    occurredAt: raw.occurredAt as string,
  };

  if (type === 'balance_reported') {
    return {
      ok: true,
      event: {
        ...envelope,
        type,
        payload: { outstandingMinor: payload.outstandingMinor as number, currency: 'USD' },
      },
    };
  }
  return {
    ok: true,
    event: {
      ...envelope,
      type,
      payload: {
        disputeStatus: payload.disputeStatus as 'opened' | 'withdrawn',
        disputeReference: payload.disputeReference as string,
      },
    },
  };
}
