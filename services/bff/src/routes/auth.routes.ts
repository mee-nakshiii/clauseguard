import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { LoginSchema, RegisterSchema } from '@clauseguard/domain';
import { pool } from '../db/postgres/pool.js';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';
import { metrics } from '../metrics.js';
import { loadAuthUserById, requireAuth, signAuthToken } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditEvent } from '../services/audit.js';
import { hashPassword, verifyPassword } from '../services/password.js';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

authRouter.post('/register', authLimiter, async (req, res) => {
  // Reject any attempt to supply privileged enterprise roles on public signup
  if (
    req.body &&
    typeof req.body === 'object' &&
    'role' in req.body &&
    req.body.role !== undefined &&
    req.body.role !== 'CONSUMER'
  ) {
    metrics.recordAuthFailure('forbidden_role');
    logger.warn({
      eventType: 'auth.rejected',
      reason: 'forbidden_role',
      requestId: req.requestId,
    });
    throw new AppError(
      403,
      'PRIVILEGED_ROLE_FORBIDDEN',
      'Public registration only creates Consumer accounts; enterprise roles require organization provisioning.'
    );
  }

  const input = RegisterSchema.parse(req.body);
  const normalizedEmail = input.email.toLowerCase();

  const existing = await pool.query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
  if (existing.rowCount && existing.rowCount > 0) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
  }

  const passwordHash = await hashPassword(input.password);
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, full_name, default_role)
     VALUES ($1, $2, $3, 'CONSUMER')
     RETURNING id`,
    [normalizedEmail, passwordHash, input.fullName]
  );

  const userId = inserted.rows[0]!.id;
  const user = (await loadAuthUserById(userId))!;
  const token = signAuthToken({
    id: user.id,
    email: user.email,
    defaultRole: user.defaultRole,
  });

  await recordAuditEvent({
    organizationId: null,
    actorUserId: user.id,
    actorRole: 'CONSUMER',
    workspaceScope: 'AUTH',
    entityType: 'user',
    entityId: user.id,
    action: 'USER_REGISTERED',
    metadata: { defaultRole: 'CONSUMER' },
    requestId: req.requestId,
  });

  res.status(201).json({ token, user });
});

authRouter.post('/login', authLimiter, validateBody(LoginSchema), async (req, res) => {
  const { email, password } = req.body as { email: string; password: string };
  const normalizedEmail = email.toLowerCase();

  const result = await pool.query<{
    id: string;
    password_hash: string;
  }>('SELECT id, password_hash FROM users WHERE email = $1', [normalizedEmail]);

  const row = result.rows[0];
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    metrics.recordAuthFailure('invalid_credentials');
    logger.warn({
      eventType: 'auth.rejected',
      reason: 'invalid_credentials',
      requestId: req.requestId,
    });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const user = (await loadAuthUserById(row.id))!;
  const token = signAuthToken({
    id: user.id,
    email: user.email,
    defaultRole: user.defaultRole,
  });

  await recordAuditEvent({
    organizationId: user.memberships[0]?.organizationId ?? null,
    actorUserId: user.id,
    actorRole: user.memberships[0]?.role ?? user.defaultRole,
    workspaceScope: 'AUTH',
    entityType: 'user',
    entityId: user.id,
    action: 'USER_LOGIN',
    metadata: { membershipCount: user.memberships.length },
    requestId: req.requestId,
  });

  res.json({ token, user });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.authUser });
});
