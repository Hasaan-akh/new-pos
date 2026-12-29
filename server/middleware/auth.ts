import type { NextFunction, Request, Response } from 'express';
import { withClient } from '../db/pool.ts';
import type { AppRole } from '../types.ts';
import { AppError } from '../utils/errors.ts';
import { verifyAccessToken } from '../utils/security.ts';

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer') {
    return null;
  }
  return parts[1] || null;
}

/** Verifies Bearer JWT token and confirms the user account is still active. */
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError(
        401,
        'AUTH_REQUIRED',
        'Authentication required. Provide a valid Bearer token in the Authorization header.'
      );
    }

    const tokenUser = verifyAccessToken(token);

    // Re-check app_users via admin pool so deactivated users or role changes take
    // effect immediately instead of waiting for token expiry.
    const row = await withClient('ADMIN', async (client) => {
      const result = await client.query<{
        user_id: string;
        username: string;
        full_name: string;
        role: AppRole;
        is_active: boolean;
      }>(
        `SELECT user_id, username, full_name, role, is_active
           FROM app_users
          WHERE user_id = $1`,
        [tokenUser.userId]
      );
      return result.rows[0] ?? null;
    });

    if (!row || !row.is_active) {
      throw new AppError(401, 'ACCOUNT_INACTIVE', 'Your account is inactive or no longer exists.');
    }

    req.user = {
      userId: Number(row.user_id),
      username: row.username,
      fullName: row.full_name,
      role: row.role,
      tokenId: tokenUser.tokenId,
      tokenExp: tokenUser.tokenExp,
    };

    next();
  } catch (err) {
    next(err);
  }
}

/** Role-based authorization middleware applied after authenticate(). */
export function requireRole(...allowedRoles: AppRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'AUTH_REQUIRED', 'Authentication required.'));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          `This action requires one of the following roles: ${allowedRoles.join(', ')}.`
        )
      );
      return;
    }
    next();
  };
}
