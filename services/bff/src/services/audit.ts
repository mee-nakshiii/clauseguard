import type pg from 'pg';
import type { WorkspaceScope } from '@clauseguard/domain';
import { pool } from '../db/postgres/pool.js';

export interface AuditInput {
  organizationId: string | null;
  actorUserId: string | null;
  actorRole: string;
  workspaceScope: WorkspaceScope | 'AUTH';
  entityType: string;
  entityId: string;
  action: string;
  metadata?: Record<string, unknown>;
  requestId: string;
}

export async function recordAuditEvent(
  input: AuditInput,
  client: pg.Pool | pg.PoolClient = pool
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (
      organization_id,
      actor_user_id,
      actor_role,
      workspace_scope,
      entity_type,
      entity_id,
      action,
      metadata,
      request_id
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
    [
      input.organizationId,
      input.actorUserId,
      input.actorRole,
      input.workspaceScope,
      input.entityType,
      input.entityId,
      input.action,
      JSON.stringify(input.metadata ?? {}),
      input.requestId,
    ]
  );
}
