import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AuthUser, EnterpriseRole, OrganizationMembership, Role } from '@clauseguard/domain';
import { config } from '../config.js';
import { pool } from '../db/postgres/pool.js';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';
import { metrics } from '../metrics.js';

export interface JwtClaims {
  sub: string;
  email: string;
  defaultRole: Role;
}

export interface EnterpriseContext {
  organizationId: string;
  organizationName: string;
  role: EnterpriseRole;
  department: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      enterprise?: EnterpriseContext;
    }
  }
}

export function signAuthToken(user: { id: string; email: string; defaultRole: Role }): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      defaultRole: user.defaultRole,
    } satisfies JwtClaims,
    config.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: config.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    }
  );
}

export async function loadAuthUserById(userId: string): Promise<AuthUser | null> {
  const userRes = await pool.query<{
    id: string;
    email: string;
    full_name: string;
    default_role: Role;
  }>('SELECT id, email, full_name, default_role FROM users WHERE id = $1', [userId]);

  const row = userRes.rows[0];
  if (!row) return null;

  const membershipsRes = await pool.query<{
    organization_id: string;
    organization_name: string;
    organization_slug: string;
    role: EnterpriseRole;
    department: string | null;
  }>(
    `SELECT m.organization_id, o.name AS organization_name, o.slug AS organization_slug, m.role, m.department
     FROM organization_memberships m
     JOIN organizations o ON o.id = m.organization_id
     WHERE m.user_id = $1
     ORDER BY o.name ASC`,
    [userId]
  );

  const memberships: OrganizationMembership[] = membershipsRes.rows.map((m) => ({
    organizationId: m.organization_id,
    organizationName: m.organization_name,
    organizationSlug: m.organization_slug,
    role: m.role,
    department: m.department,
  }));

  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    defaultRole: row.default_role,
    memberships,
  };
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) {
    metrics.recordAuthFailure('missing_token');
    logger.warn({ eventType: 'auth.rejected', reason: 'missing_token', requestId: req.requestId });
    return next(new AppError(401, 'UNAUTHORIZED', 'Missing or invalid Bearer token'));
  }

  const token = header.slice('Bearer '.length).trim();
  let claims: JwtClaims;
  try {
    claims = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] }) as JwtClaims;
  } catch {
    metrics.recordAuthFailure('invalid_token');
    logger.warn({ eventType: 'auth.rejected', reason: 'invalid_token', requestId: req.requestId });
    return next(new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid or expired'));
  }

  const user = await loadAuthUserById(claims.sub);
  if (!user) {
    metrics.recordAuthFailure('user_not_found');
    logger.warn({ eventType: 'auth.rejected', reason: 'user_not_found', requestId: req.requestId });
    return next(new AppError(401, 'USER_NOT_FOUND', 'Authenticated user no longer exists'));
  }

  req.authUser = user;
  next();
}

export function requireEnterpriseMember(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const user = req.authUser;
  if (!user) {
    metrics.recordAuthFailure('missing_token');
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
  }

  if (user.memberships.length === 0) {
    metrics.recordAuthFailure('forbidden_role');
    logger.warn({ eventType: 'auth.rejected', reason: 'forbidden_role', requestId: req.requestId });
    return next(
      new AppError(
        403,
        'ENTERPRISE_ACCESS_REQUIRED',
        'Consumer accounts cannot access enterprise contract workspaces.'
      )
    );
  }

  const requestedOrgId = req.header('x-organization-id')?.trim();
  let membership: OrganizationMembership | undefined;

  if (requestedOrgId) {
    membership = user.memberships.find((m) => m.organizationId === requestedOrgId);
    if (!membership) {
      metrics.recordAuthFailure('forbidden_org');
      logger.warn({ eventType: 'auth.rejected', reason: 'forbidden_org', requestId: req.requestId });
      return next(
        new AppError(
          403,
          'ORGANIZATION_FORBIDDEN',
          'You do not belong to the requested organization.'
        )
      );
    }
  } else if (user.memberships.length === 1) {
    membership = user.memberships[0];
  } else {
    return next(
      new AppError(
        400,
        'ORGANIZATION_HEADER_REQUIRED',
        'x-organization-id header is required when belonging to multiple organizations.'
      )
    );
  }

  if (!membership) {
    metrics.recordAuthFailure('forbidden_org');
    return next(new AppError(403, 'ORGANIZATION_FORBIDDEN', 'Organization membership required'));
  }

  req.enterprise = {
    organizationId: membership.organizationId,
    organizationName: membership.organizationName,
    role: membership.role,
    department: membership.department,
  };
  next();
}

export function requireRoles(...allowedRoles: EnterpriseRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.enterprise) {
      metrics.recordAuthFailure('forbidden_org');
      return next(new AppError(403, 'ORGANIZATION_FORBIDDEN', 'Enterprise context required'));
    }
    if (!allowedRoles.includes(req.enterprise.role)) {
      metrics.recordAuthFailure('forbidden_role');
      logger.warn({ eventType: 'auth.rejected', reason: 'forbidden_role', requestId: req.requestId });
      return next(
        new AppError(
          403,
          'INSUFFICIENT_ROLE',
          `Role ${req.enterprise.role} is not authorized for this action.`
        )
      );
    }
    next();
  };
}
