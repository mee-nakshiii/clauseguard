import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RegisterSchema,
  calculateAnnualizedValue,
  calculateCancellationNoticeDeadline,
  computeContractDeadlines,
} from '../dist/index.js';

test('calculateCancellationNoticeDeadline subtracts noticePeriodDays in UTC', () => {
  assert.equal(calculateCancellationNoticeDeadline('2026-12-31', 30), '2026-12-01');
  assert.equal(calculateCancellationNoticeDeadline('2026-03-01', 1), '2026-02-28');
  assert.equal(calculateCancellationNoticeDeadline('2024-03-01', 1), '2024-02-29');
});

test('computeContractDeadlines returns 60/30/15-day reminders and distinct expiry date', () => {
  const result = computeContractDeadlines('2026-12-31', 30);
  assert.equal(result.cancellationNoticeDeadline, '2026-12-01');
  assert.deepEqual(result.milestones, [
    { deadlineType: 'NOTICE_60D', dueDate: '2026-10-02' },
    { deadlineType: 'NOTICE_30D', dueDate: '2026-11-01' },
    { deadlineType: 'NOTICE_15D', dueDate: '2026-11-16' },
    { deadlineType: 'CANCELLATION_DEADLINE', dueDate: '2026-12-01' },
    { deadlineType: 'EXPIRY_DATE', dueDate: '2026-12-31' },
  ]);
});

test('calculateAnnualizedValue converts billing cycles accurately', () => {
  assert.equal(calculateAnnualizedValue(2500, 'MONTHLY'), 30000);
  assert.equal(calculateAnnualizedValue(48000, 'ANNUAL'), 48000);
  assert.equal(calculateAnnualizedValue(15000, 'ONE_TIME'), 15000);
});

test('RegisterSchema rejects privileged enterprise roles', () => {
  const parsed = RegisterSchema.safeParse({
    email: 'attacker@example.com',
    password: 'Password123!',
    fullName: 'Attacker',
    role: 'ADMIN',
  });
  assert.equal(parsed.success, false);
});
