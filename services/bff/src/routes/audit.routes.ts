import { Router } from 'express';
import type { AuditEvent } from '@clauseguard/domain';
import { pool } from '../db/postgres/pool.js';
import { requireAuth, requireEnterpriseMember } from '../middleware/auth.js';

export const auditRouter = Router();
auditRouter.use(requireAuth, requireEnterpriseMember);

auditRouter.get('/', async (req, res) => {
  const orgId = req.enterprise!.organizationId;
  const result = await pool.query(
    `SELECT * FROM audit_events
     WHERE organization_id = $1
     ORDER BY created_at DESC
     LIMIT 100`,
    [orgId]
  );

  const events: AuditEvent[] = result.rows.map((r) => ({
    id: String(r.id),
    organizationId: r.organization_id ? String(r.organization_id) : null,
    actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
    actorRole: String(r.actor_role),
    workspaceScope: r.workspace_scope as AuditEvent['workspaceScope'],
    entityType: String(r.entity_type),
    entityId: String(r.entity_id),
    action: String(r.action),
    metadata: (r.metadata as Record<string, unknown>) ?? {},
    requestId: String(r.request_id),
    createdAt: new Date(String(r.created_at)).toISOString(),
  }));

  res.json({ events });
});
