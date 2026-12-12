import { Router } from 'express';
import { z } from 'zod';
import { CreateVendorSchema, UpdateVendorSchema, type Vendor } from '@clauseguard/domain';
import { pool } from '../db/postgres/pool.js';
import { invalidateOrganizationCache } from '../db/redis/client.js';
import { AppError } from '../errors.js';
import { requireAuth, requireEnterpriseMember } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditEvent } from '../services/audit.js';

export const vendorRouter = Router();
vendorRouter.use(requireAuth, requireEnterpriseMember);

const UuidParamSchema = z.object({ id: z.string().uuid() });

function mapVendor(row: Record<string, unknown>): Vendor {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    category: String(row.category),
    contactEmail: row.contact_email ? String(row.contact_email) : null,
    status: row.status as Vendor['status'],
    notes: row.notes ? String(row.notes) : null,
    createdBy: String(row.created_by),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

vendorRouter.post('/', validateBody(CreateVendorSchema), async (req, res) => {
  const orgId = req.enterprise!.organizationId;
  const userId = req.authUser!.id;
  const body = req.body as z.infer<typeof CreateVendorSchema>;

  const duplicate = await pool.query(
    'SELECT id FROM vendors WHERE organization_id = $1 AND LOWER(name) = LOWER($2)',
    [orgId, body.name]
  );
  if (duplicate.rowCount && duplicate.rowCount > 0) {
    throw new AppError(409, 'VENDOR_EXISTS', 'A vendor with this name already exists.');
  }

  const result = await pool.query(
    `INSERT INTO vendors (organization_id, name, category, contact_email, status, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      orgId,
      body.name,
      body.category,
      body.contactEmail ?? null,
      body.status,
      body.notes ?? null,
      userId,
    ]
  );

  const vendor = mapVendor(result.rows[0]!);
  await recordAuditEvent({
    organizationId: orgId,
    actorUserId: userId,
    actorRole: req.enterprise!.role,
    workspaceScope: 'ENTERPRISE',
    entityType: 'vendor',
    entityId: vendor.id,
    action: 'VENDOR_CREATED',
    metadata: { name: vendor.name, category: vendor.category },
    requestId: req.requestId,
  });
  await invalidateOrganizationCache(orgId);

  res.status(201).json({ vendor });
});

vendorRouter.get('/', async (req, res) => {
  const orgId = req.enterprise!.organizationId;
  const result = await pool.query(
    'SELECT * FROM vendors WHERE organization_id = $1 ORDER BY name ASC',
    [orgId]
  );
  res.json({ vendors: result.rows.map(mapVendor) });
});

vendorRouter.get('/:id', async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;
  const result = await pool.query(
    'SELECT * FROM vendors WHERE id = $1 AND organization_id = $2',
    [id, orgId]
  );
  if (!result.rows[0]) {
    throw new AppError(404, 'VENDOR_NOT_FOUND', 'Vendor not found in this organization.');
  }
  res.json({ vendor: mapVendor(result.rows[0]) });
});

vendorRouter.patch('/:id', validateBody(UpdateVendorSchema), async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;
  const body = req.body as z.infer<typeof UpdateVendorSchema>;

  const existing = await pool.query(
    'SELECT * FROM vendors WHERE id = $1 AND organization_id = $2',
    [id, orgId]
  );
  if (!existing.rows[0]) {
    throw new AppError(404, 'VENDOR_NOT_FOUND', 'Vendor not found in this organization.');
  }

  const cur = existing.rows[0] as Record<string, unknown>;
  const updated = await pool.query(
    `UPDATE vendors
     SET name = $1,
         category = $2,
         contact_email = $3,
         status = $4,
         notes = $5,
         updated_at = NOW()
     WHERE id = $6 AND organization_id = $7
     RETURNING *`,
    [
      body.name ?? cur.name,
      body.category ?? cur.category,
      body.contactEmail !== undefined ? body.contactEmail : cur.contact_email,
      body.status ?? cur.status,
      body.notes !== undefined ? body.notes : cur.notes,
      id,
      orgId,
    ]
  );

  const vendor = mapVendor(updated.rows[0]!);
  await recordAuditEvent({
    organizationId: orgId,
    actorUserId: req.authUser!.id,
    actorRole: req.enterprise!.role,
    workspaceScope: 'ENTERPRISE',
    entityType: 'vendor',
    entityId: vendor.id,
    action: 'VENDOR_UPDATED',
    metadata: { updatedFields: Object.keys(body) },
    requestId: req.requestId,
  });
  await invalidateOrganizationCache(orgId);

  res.json({ vendor });
});
