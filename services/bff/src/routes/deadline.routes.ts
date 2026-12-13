import { Router } from 'express';
import { type RenewalDeadline, UpcomingDeadlinesQuerySchema } from '@clauseguard/domain';
import { pool } from '../db/postgres/pool.js';
import {
  deadlinesCacheKey,
  getCachedJson,
  setCachedJson,
} from '../db/redis/client.js';
import { metrics } from '../metrics.js';
import { requireAuth, requireEnterpriseMember } from '../middleware/auth.js';

export const deadlineRouter = Router();
deadlineRouter.use(requireAuth, requireEnterpriseMember);

deadlineRouter.get('/upcoming', async (req, res) => {
  const { days } = UpcomingDeadlinesQuerySchema.parse(req.query);
  const orgId = req.enterprise!.organizationId;
  const cacheKey = deadlinesCacheKey(orgId, days);

  const cached = await getCachedJson<{ deadlines: RenewalDeadline[] }>(cacheKey);
  if (cached) {
    metrics.recordCacheHit('upcoming_deadlines');
    res.setHeader('X-Cache', 'HIT');
    res.json({ ...cached, cacheStatus: 'HIT' });
    return;
  }

  metrics.recordCacheMiss('upcoming_deadlines');
  const result = await pool.query(
    `SELECT d.*, c.title AS contract_title, c.expiry_date, c.cancellation_notice_deadline,
            c.auto_renew, v.name AS vendor_name
     FROM renewal_deadlines d
     JOIN contracts c ON c.id = d.contract_id
     JOIN vendors v ON v.id = c.vendor_id
     WHERE d.organization_id = $1
       AND d.status IN ('UPCOMING', 'TRIGGERED')
       AND d.due_date >= CURRENT_DATE
       AND d.due_date <= (CURRENT_DATE + ($2::integer * INTERVAL '1 day'))
     ORDER BY d.due_date ASC`,
    [orgId, days]
  );

  const deadlines: RenewalDeadline[] = result.rows.map((r) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    contractId: String(r.contract_id),
    contractTitle: String(r.contract_title),
    vendorName: String(r.vendor_name),
    deadlineType: r.deadline_type as RenewalDeadline['deadlineType'],
    dueDate: String(r.due_date),
    expiryDate: String(r.expiry_date),
    cancellationNoticeDeadline: String(r.cancellation_notice_deadline),
    autoRenew: Boolean(r.auto_renew),
    status: r.status as RenewalDeadline['status'],
  }));

  const payload = { deadlines };
  await setCachedJson(cacheKey, payload, 60);
  res.setHeader('X-Cache', 'MISS');
  res.json({ ...payload, cacheStatus: 'MISS' });
});
