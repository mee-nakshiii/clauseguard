import { Router } from 'express';
import { z } from 'zod';
import type { NotificationItem } from '@clauseguard/domain';
import { pool } from '../db/postgres/pool.js';
import { AppError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';

export const notificationRouter = Router();
notificationRouter.use(requireAuth);

const ParamSchema = z.object({ id: z.string().uuid() });

function mapNotification(r: Record<string, unknown>): NotificationItem {
  return {
    id: String(r.id),
    organizationId: r.organization_id ? String(r.organization_id) : null,
    userId: String(r.user_id),
    contractId: r.contract_id ? String(r.contract_id) : null,
    type: String(r.type),
    title: String(r.title),
    message: String(r.message),
    isRead: Boolean(r.is_read),
    readAt: r.read_at ? new Date(String(r.read_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}

notificationRouter.get('/', async (req, res) => {
  const userId = req.authUser!.id;
  const result = await pool.query(
    'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [userId]
  );
  res.json({ notifications: result.rows.map(mapNotification) });
});

notificationRouter.patch('/:id/read', async (req, res) => {
  const { id } = ParamSchema.parse(req.params);
  const userId = req.authUser!.id;

  const updated = await pool.query(
    `UPDATE notifications
     SET is_read = TRUE, read_at = COALESCE(read_at, NOW())
     WHERE id = $1 AND user_id = $2
     RETURNING *`,
    [id, userId]
  );

  if (!updated.rows[0]) {
    throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
  }

  res.json({ notification: mapNotification(updated.rows[0]) });
});
