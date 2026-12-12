import { Router } from 'express';
import { z } from 'zod';
import { UpdateChecklistItemSchema } from '@clauseguard/domain';
import { pool } from '../db/postgres/pool.js';
import { AppError } from '../errors.js';
import { requireAuth, requireEnterpriseMember } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditEvent } from '../services/audit.js';

export const checklistRouter = Router();
checklistRouter.use(requireAuth, requireEnterpriseMember);

const ParamSchema = z.object({ checklistId: z.string().uuid() });

checklistRouter.patch('/:checklistId', validateBody(UpdateChecklistItemSchema), async (req, res) => {
  const { checklistId } = ParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;
  const userId = req.authUser!.id;
  const body = req.body as z.infer<typeof UpdateChecklistItemSchema>;

  const existing = await pool.query(
    'SELECT * FROM clause_review_checklists WHERE id = $1 AND organization_id = $2',
    [checklistId, orgId]
  );
  if (!existing.rows[0]) {
    throw new AppError(404, 'CHECKLIST_NOT_FOUND', 'Checklist item not found in this organization.');
  }

  const cur = existing.rows[0] as Record<string, unknown>;
  const nextStatus = body.status ?? String(cur.status);
  const updated = await pool.query(
    `UPDATE clause_review_checklists
     SET status = $1,
         notes = $2,
         reviewed_by = $3,
         reviewed_at = NOW(),
         updated_at = NOW()
     WHERE id = $4 AND organization_id = $5
     RETURNING *`,
    [
      nextStatus,
      body.notes !== undefined ? body.notes : cur.notes,
      userId,
      checklistId,
      orgId,
    ]
  );

  const r = updated.rows[0]!;
  await recordAuditEvent({
    organizationId: orgId,
    actorUserId: userId,
    actorRole: req.enterprise!.role,
    workspaceScope: 'ENTERPRISE',
    entityType: 'checklist_item',
    entityId: checklistId,
    action: 'CHECKLIST_ITEM_UPDATED',
    metadata: { contractId: String(r.contract_id), status: nextStatus },
    requestId: req.requestId,
  });

  res.json({
    checklist: {
      id: String(r.id),
      organizationId: String(r.organization_id),
      contractId: String(r.contract_id),
      clauseCategory: String(r.clause_category),
      title: String(r.title),
      status: r.status,
      notes: r.notes ? String(r.notes) : null,
      assignedRole: r.assigned_role,
      reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
      reviewedAt: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    },
  });
});
