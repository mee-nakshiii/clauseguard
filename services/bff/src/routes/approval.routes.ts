import { Router } from 'express';
import { z } from 'zod';
import { ApprovalDecisionSchema, type ApprovalRequest } from '@clauseguard/domain';
import { pool } from '../db/postgres/pool.js';
import { publishEvent } from '../db/rabbitmq/client.js';
import { invalidateOrganizationCache } from '../db/redis/client.js';
import { AppError } from '../errors.js';
import { requireAuth, requireEnterpriseMember } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditEvent } from '../services/audit.js';

export const approvalRouter = Router();
approvalRouter.use(requireAuth, requireEnterpriseMember);

const ParamSchema = z.object({ approvalId: z.string().uuid() });

function mapApproval(r: Record<string, unknown>): ApprovalRequest {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    contractId: String(r.contract_id),
    contractTitle: r.contract_title ? String(r.contract_title) : undefined,
    department: String(r.department),
    requiredRole: r.required_role as ApprovalRequest['requiredRole'],
    status: r.status as ApprovalRequest['status'],
    requestedBy: String(r.requested_by),
    decidedBy: r.decided_by ? String(r.decided_by) : null,
    decisionNotes: r.decision_notes ? String(r.decision_notes) : null,
    decidedAt: r.decided_at ? new Date(String(r.decided_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

approvalRouter.get('/pending', async (req, res) => {
  const orgId = req.enterprise!.organizationId;
  const result = await pool.query(
    `SELECT a.*, c.title AS contract_title
     FROM approval_requests a
     JOIN contracts c ON c.id = a.contract_id
     WHERE a.organization_id = $1 AND a.status = 'PENDING'
     ORDER BY a.created_at ASC`,
    [orgId]
  );
  res.json({ approvals: result.rows.map(mapApproval) });
});

approvalRouter.post(
  '/:approvalId/decision',
  validateBody(ApprovalDecisionSchema),
  async (req, res) => {
    const { approvalId } = ParamSchema.parse(req.params);
    const orgId = req.enterprise!.organizationId;
    const userId = req.authUser!.id;
    const actorRole = req.enterprise!.role;
    const body = req.body as z.infer<typeof ApprovalDecisionSchema>;

    const client = await pool.connect();
    let updatedRow: Record<string, unknown>;
    let contractTitle: string;
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        `SELECT a.*, c.title AS contract_title
         FROM approval_requests a
         JOIN contracts c ON c.id = a.contract_id
         WHERE a.id = $1 AND a.organization_id = $2
         FOR UPDATE`,
        [approvalId, orgId]
      );
      const row = existing.rows[0] as Record<string, unknown> | undefined;
      if (!row) {
        throw new AppError(404, 'APPROVAL_NOT_FOUND', 'Approval request not found.');
      }

      if (row.status !== 'PENDING') {
        throw new AppError(
          409,
          'APPROVAL_ALREADY_DECIDED',
          `Approval request has already been decided (${String(row.status)}).`
        );
      }

      // Strict human reviewer role enforcement
      if (actorRole !== row.required_role) {
        throw new AppError(
          403,
          'ROLE_MISMATCH',
          `Only a human reviewer with role ${String(row.required_role)} can decide this approval request.`
        );
      }

      contractTitle = String(row.contract_title);
      const updated = await client.query(
        `UPDATE approval_requests
         SET status = $1,
             decided_by = $2,
             decision_notes = $3,
             decided_at = NOW(),
             updated_at = NOW()
         WHERE id = $4 AND organization_id = $5
         RETURNING *`,
        [body.decision, userId, body.decisionNotes, approvalId, orgId]
      );
      updatedRow = updated.rows[0]!;

      // Notify requester of human decision
      await client.query(
        `INSERT INTO notifications (organization_id, user_id, contract_id, type, title, message)
         VALUES ($1, $2, $3, 'APPROVAL_DECISION', $4, $5)`,
        [
          orgId,
          String(row.requested_by),
          String(row.contract_id),
          `Approval ${body.decision.toLowerCase()}: ${contractTitle}`,
          `${actorRole} marked "${contractTitle}" as ${body.decision}.`,
        ]
      );

      // If approved and no pending/rejected approvals remain on this contract, mark ACTIVE
      if (body.decision === 'APPROVED') {
        const remaining = await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM approval_requests
           WHERE contract_id = $1 AND status <> 'APPROVED'`,
          [String(row.contract_id)]
        );
        if (Number(remaining.rows[0]?.count ?? '1') === 0) {
          await client.query(
            `UPDATE contracts SET status = 'ACTIVE', updated_at = NOW()
             WHERE id = $1 AND status = 'IN_REVIEW'`,
            [String(row.contract_id)]
          );
        }
      }

      await recordAuditEvent(
        {
          organizationId: orgId,
          actorUserId: userId,
          actorRole,
          workspaceScope: 'ENTERPRISE',
          entityType: 'approval_request',
          entityId: approvalId,
          action: `APPROVAL_${body.decision}`,
          metadata: {
            contractId: String(row.contract_id),
            requiredRole: String(row.required_role),
          },
          requestId: req.requestId,
        },
        client
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    await invalidateOrganizationCache(orgId);
    publishEvent(
      'contract.approval.decided',
      {
        organizationId: orgId,
        approvalId,
        contractId: String(updatedRow.contract_id),
        decision: body.decision,
      },
      req.requestId
    );

    res.json({
      approval: mapApproval({
        ...updatedRow,
        contract_title: contractTitle,
      }),
    });
  }
);
