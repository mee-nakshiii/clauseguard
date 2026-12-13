import crypto from 'node:crypto';
import type { Channel } from 'amqplib';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { Logger } from 'pino';

export const EVENTS_EXCHANGE = 'clauseguard.events';

function describeDeadlineType(deadlineType: string): string {
  switch (deadlineType) {
    case 'NOTICE_60D':
      return '60-day cancellation notice reminder';
    case 'NOTICE_30D':
      return '30-day cancellation notice reminder';
    case 'NOTICE_15D':
      return '15-day cancellation notice reminder';
    case 'CANCELLATION_DEADLINE':
      return 'Final cancellation notice deadline';
    case 'EXPIRY_DATE':
      return 'Contract expiry / renewal date';
    default:
      return deadlineType;
  }
}

export async function invalidateOrgCache(redis: Redis | null, organizationId: string): Promise<void> {
  if (!redis) return;
  try {
    const pattern = `cg:org:${organizationId}:*`;
    let cursor = '0';
    do {
      const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await redis.del(...keys);
      }
    } while (cursor !== '0');
  } catch {
    // Non-fatal cache invalidation
  }
}

export interface ReminderEvaluationSummary {
  evaluatedDueDeadlines: number;
  triggeredCount: number;
  notificationsCreated: number;
  overdueCount: number;
  triggeredItems: Array<{ deadlineType: string; isOverdue: boolean }>;
}

/**
 * Evaluates due/overdue 60/30/15-day cancellation notice and renewal deadlines.
 * Uses dedup_key + status transition inside a transaction to prevent duplicate reminders.
 */
export async function evaluateRenewalReminders(
  pool: pg.Pool,
  redis: Redis | null,
  rmqChannel: Channel | null,
  logger: Logger
): Promise<ReminderEvaluationSummary> {
  const startedAt = Date.now();
  const client = await pool.connect();
  let triggeredCount = 0;
  let notificationsCreated = 0;
  let overdueCount = 0;
  const triggeredItems: Array<{ deadlineType: string; isOverdue: boolean }> = [];
  const touchedOrgIds = new Set<string>();
  const eventsToPublish: Array<Record<string, unknown>> = [];

  try {
    await client.query('BEGIN');

    const dueRes = await client.query<{
      id: string;
      organization_id: string;
      contract_id: string;
      deadline_type: string;
      due_date: string;
      is_overdue: boolean;
      contract_title: string;
      department: string;
      cancellation_notice_deadline: string;
      expiry_date: string;
      vendor_name: string;
    }>(
      `SELECT d.id, d.organization_id, d.contract_id, d.deadline_type, d.due_date::text,
              (d.due_date < CURRENT_DATE) AS is_overdue,
              c.title AS contract_title, c.department,
              c.cancellation_notice_deadline::text, c.expiry_date::text,
              v.name AS vendor_name
       FROM renewal_deadlines d
       JOIN contracts c ON c.id = d.contract_id
       JOIN vendors v ON v.id = c.vendor_id
       WHERE d.status = 'UPCOMING'
         AND d.due_date <= CURRENT_DATE
         AND c.status IN ('ACTIVE', 'IN_REVIEW', 'DRAFT')
       ORDER BY d.due_date ASC
       FOR UPDATE OF d SKIP LOCKED`
    );

    for (const row of dueRes.rows) {
      if (row.is_overdue) overdueCount += 1;

      const recipientsRes = await client.query<{ user_id: string }>(
        `SELECT user_id
         FROM organization_memberships
         WHERE organization_id = $1
           AND (
             role IN ('ADMIN', 'LEGAL_REVIEWER', 'FINANCE_REVIEWER')
             OR (role = 'DEPARTMENT_OWNER' AND LOWER(COALESCE(department, '')) = LOWER($2))
           )`,
        [row.organization_id, row.department]
      );

      const label = describeDeadlineType(row.deadline_type);
      const overduePrefix = row.is_overdue ? '[Overdue / Missed Window] ' : '';
      const title = `${overduePrefix}${label}: ${row.contract_title}`;
      const message = `${row.vendor_name} — ${label} (due ${row.due_date}). Cancellation notice deadline: ${row.cancellation_notice_deadline}; Contract expiry/renewal date: ${row.expiry_date}.`;

      for (const rec of recipientsRes.rows) {
        const dedupKey = `reminder:${row.id}:${rec.user_id}`;
        const ins = await client.query(
          `INSERT INTO notifications (organization_id, user_id, contract_id, type, title, message, dedup_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
           RETURNING id`,
          [
            row.organization_id,
            rec.user_id,
            row.contract_id,
            `DEADLINE_${row.deadline_type}`,
            title,
            message,
            dedupKey,
          ]
        );
        if (ins.rowCount && ins.rowCount > 0) {
          notificationsCreated += 1;
        }
      }

      await client.query(
        `UPDATE renewal_deadlines
         SET status = 'TRIGGERED', triggered_at = NOW()
         WHERE id = $1`,
        [row.id]
      );

      await client.query(
        `INSERT INTO audit_events (
           organization_id, actor_user_id, actor_role, workspace_scope,
           entity_type, entity_id, action, metadata, request_id
         ) VALUES ($1, NULL, 'SYSTEM_WORKER', 'ENTERPRISE', 'renewal_deadline', $2, 'DEADLINE_REMINDER_TRIGGERED', $3::jsonb, $4)`,
        [
          row.organization_id,
          row.id,
          JSON.stringify({
            contractId: row.contract_id,
            deadlineType: row.deadline_type,
            dueDate: row.due_date,
            isOverdue: row.is_overdue,
          }),
          crypto.randomUUID(),
        ]
      );

      triggeredCount += 1;
      triggeredItems.push({ deadlineType: row.deadline_type, isOverdue: row.is_overdue });
      touchedOrgIds.add(row.organization_id);
      eventsToPublish.push({
        eventId: `rem-${row.id}`,
        correlationId: row.contract_id,
        organizationId: row.organization_id,
        contractId: row.contract_id,
        deadlineId: row.id,
        deadlineType: row.deadline_type,
        isOverdue: row.is_overdue,
        occurredAt: new Date().toISOString(),
      });
    }

    await client.query('COMMIT');

    for (const orgId of touchedOrgIds) {
      await invalidateOrgCache(redis, orgId);
    }

    if (rmqChannel) {
      for (const evt of eventsToPublish) {
        rmqChannel.publish(
          EVENTS_EXCHANGE,
          'deadline.reminder.triggered',
          Buffer.from(JSON.stringify(evt)),
          {
            persistent: true,
            contentType: 'application/json',
            messageId: String(evt.eventId),
            correlationId: String(evt.correlationId),
          }
        );
      }
    }

    logger.info(
      {
        eventType: 'deadline.reminders.evaluated',
        durationMs: Date.now() - startedAt,
        status: 'success',
        evaluatedDueDeadlines: dueRes.rows.length,
        triggeredCount,
        notificationsCreated,
        overdueCount,
      },
      'Completed renewal reminder evaluation'
    );

    return {
      evaluatedDueDeadlines: dueRes.rows.length,
      triggeredCount,
      notificationsCreated,
      overdueCount,
      triggeredItems,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
