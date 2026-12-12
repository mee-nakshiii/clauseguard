import type { BillingCycle, DeadlineType } from './enums.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parses a YYYY-MM-DD date string into a UTC Date at midnight.
 */
export function parseIsoDateUtc(dateStr: string): Date {
  if (!ISO_DATE_RE.test(dateStr)) {
    throw new Error(`Invalid ISO date format (expected YYYY-MM-DD): ${dateStr}`);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m! - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  return dt;
}

/**
 * Formats a UTC Date as YYYY-MM-DD.
 */
export function formatIsoDateUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Adds (or subtracts) whole days in UTC without local timezone drift.
 */
export function addDaysUtc(dateStr: string, deltaDays: number): string {
  const dt = parseIsoDateUtc(dateStr);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatIsoDateUtc(dt);
}

/**
 * Computes the cancellation notice deadline (`expiryDate - noticePeriodDays`).
 * Distinct from the contract expiry/renewal date itself.
 */
export function calculateCancellationNoticeDeadline(
  expiryDate: string,
  noticePeriodDays: number
): string {
  if (!Number.isInteger(noticePeriodDays) || noticePeriodDays < 0) {
    throw new Error('noticePeriodDays must be a non-negative integer');
  }
  return addDaysUtc(expiryDate, -noticePeriodDays);
}

export interface ComputedDeadlineMilestone {
  deadlineType: DeadlineType;
  dueDate: string;
}

/**
 * Builds the cancellation notice deadline, expiry/renewal date, and 60/30/15-day
 * reminder milestones anchored to the cancellation notice deadline.
 */
export function computeContractDeadlines(
  expiryDate: string,
  noticePeriodDays: number
): {
  cancellationNoticeDeadline: string;
  milestones: ComputedDeadlineMilestone[];
} {
  const cancellationNoticeDeadline = calculateCancellationNoticeDeadline(
    expiryDate,
    noticePeriodDays
  );

  const milestones: ComputedDeadlineMilestone[] = [
    { deadlineType: 'NOTICE_60D', dueDate: addDaysUtc(cancellationNoticeDeadline, -60) },
    { deadlineType: 'NOTICE_30D', dueDate: addDaysUtc(cancellationNoticeDeadline, -30) },
    { deadlineType: 'NOTICE_15D', dueDate: addDaysUtc(cancellationNoticeDeadline, -15) },
    { deadlineType: 'CANCELLATION_DEADLINE', dueDate: cancellationNoticeDeadline },
    { deadlineType: 'EXPIRY_DATE', dueDate: expiryDate },
  ];

  return { cancellationNoticeDeadline, milestones };
}

/**
 * Converts contract value and billing cycle to annualized spend.
 */
export function calculateAnnualizedValue(
  contractValue: number,
  billingCycle: BillingCycle
): number {
  if (!Number.isFinite(contractValue) || contractValue < 0) {
    throw new Error('contractValue must be a non-negative finite number');
  }
  switch (billingCycle) {
    case 'MONTHLY':
      return Math.round(contractValue * 12 * 100) / 100;
    case 'ANNUAL':
    case 'ONE_TIME':
      return Math.round(contractValue * 100) / 100;
  }
}
