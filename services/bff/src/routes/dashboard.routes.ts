import { Router } from 'express';
import type { DashboardSummary } from '@clauseguard/domain';
import { pool } from '../db/postgres/pool.js';
import {
  dashboardCacheKey,
  getCachedJson,
  setCachedJson,
} from '../db/redis/client.js';
import { metrics } from '../metrics.js';
import { requireAuth, requireEnterpriseMember } from '../middleware/auth.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth, requireEnterpriseMember);

dashboardRouter.get('/summary', async (req, res) => {
  const orgId = req.enterprise!.organizationId;
  const cacheKey = dashboardCacheKey(orgId);

  const cached = await getCachedJson<Omit<DashboardSummary, 'cacheStatus'>>(cacheKey);
  if (cached) {
    metrics.recordCacheHit('dashboard_summary');
    res.setHeader('X-Cache', 'HIT');
    res.json({ ...cached, cacheStatus: 'HIT' } satisfies DashboardSummary);
    return;
  }

  metrics.recordCacheMiss('dashboard_summary');

  const [contractsAgg, deadlinesAgg, approvalsAgg, deptSpend] = await Promise.all([
    pool.query<{
      active_count: string;
      total_count: string;
      annualized_spend: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'ACTIVE')::text AS active_count,
         COUNT(*)::text AS total_count,
         COALESCE(SUM(annualized_value) FILTER (WHERE status IN ('ACTIVE', 'IN_REVIEW')), 0)::text AS annualized_spend
       FROM contracts
       WHERE organization_id = $1`,
      [orgId]
    ),
    pool.query<{
      notice_30d: string;
      notice_60d: string;
      renewals_90d: string;
    }>(
      `SELECT
         COUNT(*) FILTER (
           WHERE cancellation_notice_deadline >= CURRENT_DATE
             AND cancellation_notice_deadline <= CURRENT_DATE + INTERVAL '30 days'
         )::text AS notice_30d,
         COUNT(*) FILTER (
           WHERE cancellation_notice_deadline >= CURRENT_DATE
             AND cancellation_notice_deadline <= CURRENT_DATE + INTERVAL '60 days'
         )::text AS notice_60d,
         COUNT(*) FILTER (
           WHERE expiry_date >= CURRENT_DATE
             AND expiry_date <= CURRENT_DATE + INTERVAL '90 days'
         )::text AS renewals_90d
       FROM contracts
       WHERE organization_id = $1 AND status IN ('ACTIVE', 'IN_REVIEW', 'DRAFT')`,
      [orgId]
    ),
    pool.query<{ pending_count: string }>(
      `SELECT COUNT(*)::text AS pending_count
       FROM approval_requests
       WHERE organization_id = $1 AND status = 'PENDING'`,
      [orgId]
    ),
    pool.query<{
      department: string;
      annualized_spend: string;
      contract_count: string;
    }>(
      `SELECT
         department,
         COALESCE(SUM(annualized_value), 0)::text AS annualized_spend,
         COUNT(*)::text AS contract_count
       FROM contracts
       WHERE organization_id = $1 AND status IN ('ACTIVE', 'IN_REVIEW')
       GROUP BY department
       ORDER BY SUM(annualized_value) DESC`,
      [orgId]
    ),
  ]);

  const cRow = contractsAgg.rows[0]!;
  const dRow = deadlinesAgg.rows[0]!;
  const aRow = approvalsAgg.rows[0]!;

  const summaryBase: Omit<DashboardSummary, 'cacheStatus'> = {
    organizationId: orgId,
    activeContractsCount: Number(cRow.active_count),
    totalContractsCount: Number(cRow.total_count),
    annualizedVendorSpend: Number(cRow.annualized_spend),
    currency: 'USD',
    upcomingNoticeDeadlines30d: Number(dRow.notice_30d),
    upcomingNoticeDeadlines60d: Number(dRow.notice_60d),
    upcomingRenewals90d: Number(dRow.renewals_90d),
    pendingApprovalsCount: Number(aRow.pending_count),
    spendByDepartment: deptSpend.rows.map((r) => ({
      department: r.department,
      annualizedSpend: Number(r.annualized_spend),
      contractCount: Number(r.contract_count),
    })),
    generatedAt: new Date().toISOString(),
  };

  await setCachedJson(cacheKey, summaryBase, 60);
  res.setHeader('X-Cache', 'MISS');
  res.json({ ...summaryBase, cacheStatus: 'MISS' } satisfies DashboardSummary);
});
