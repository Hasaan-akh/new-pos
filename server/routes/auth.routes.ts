import { Router } from 'express';
import { env } from '../config/env.ts';
import { withClient, withTransaction } from '../db/pool.ts';
import { authenticate } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { authRateLimiter } from '../middleware/security.ts';
import type { AppRole } from '../types.ts';
import { AppError } from '../utils/errors.ts';
import {
  hashPassword,
  revokeToken,
  safeEqualString,
  signAccessToken,
  verifyPassword,
} from '../utils/security.ts';
import {
  bootstrapAdminSchema,
  changePasswordSchema,
  loginSchema,
} from '../utils/validation.ts';

export const authRouter = Router();

const ROLE_CAPABILITIES: Record<AppRole, string[]> = {
  ADMIN: [
    'products:read',
    'products:write',
    'inventory:read',
    'inventory:adjust',
    'suppliers:read',
    'suppliers:write',
    'purchases:read',
    'purchases:write',
    'customers:read',
    'customers:write',
    'customer_khata:read',
    'customer_khata:write',
    'sales:read',
    'sales:create',
    'sales:delete',
    'expenses:read',
    'expenses:write',
    'register:read',
    'register:write',
    'reports:read',
    'users:manage',
  ],
  CASHIER: [
    'products:read',
    'customers:read',
    'customers:create',
    'customer_khata:read',
    'customer_khata:payment',
    'sales:read',
    'sales:create',
  ],
};

/** Checks whether first-run admin bootstrap is still available. */
authRouter.get(
  '/bootstrap-status',
  asyncHandler(async (_req, res) => {
    const count = await withClient('ADMIN', async (client) => {
      const result = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM app_users');
      return Number(result.rows[0]?.cnt ?? '0');
    });

    res.json({
      data: {
        needsBootstrap: count === 0,
        passcodeRequired: env.adminBootstrapPasscode.length > 0,
      },
    });
  })
);

/**
 * One-time bootstrap endpoint to create the initial ADMIN account when app_users is empty.
 * Serialized with a PostgreSQL advisory transaction lock so concurrent requests cannot race.
 */
authRouter.post(
  '/bootstrap',
  authRateLimiter,
  validate({ body: bootstrapAdminSchema }),
  asyncHandler(async (req, res) => {
    const { username, password, fullName, bootstrapPasscode } = req.body as {
      username: string;
      password: string;
      fullName: string;
      bootstrapPasscode?: string;
    };

    if (env.adminBootstrapPasscode.length > 0) {
      if (
        !bootstrapPasscode ||
        !safeEqualString(bootstrapPasscode, env.adminBootstrapPasscode)
      ) {
        throw new AppError(403, 'INVALID_BOOTSTRAP_PASSCODE', 'A valid bootstrap passcode is required.');
      }
    }

    const passwordHash = await hashPassword(password);

    const created = await withTransaction('ADMIN', async (client) => {
      // Fixed advisory lock key to serialize first-run admin creation
      await client.query('SELECT pg_advisory_xact_lock(782341092)');

      const existing = await client.query<{ cnt: string }>(
        'SELECT COUNT(*)::text AS cnt FROM app_users'
      );
      if (Number(existing.rows[0]?.cnt ?? '0') > 0) {
        throw new AppError(
          409,
          'BOOTSTRAP_LOCKED',
          'Initial admin setup has already been completed. Please sign in instead.'
        );
      }

      const inserted = await client.query<{
        user_id: string;
        username: string;
        full_name: string;
        role: AppRole;
        is_active: boolean;
        created_at: string;
      }>(
        `INSERT INTO app_users (username, password_hash, full_name, role, is_active)
         VALUES ($1, $2, $3, 'ADMIN', TRUE)
         RETURNING user_id, username, full_name, role, is_active, created_at`,
        [username, passwordHash, fullName]
      );

      return inserted.rows[0]!;
    });

    const user = {
      userId: Number(created.user_id),
      username: created.username,
      fullName: created.full_name,
      role: created.role,
    };
    const tokenBundle = signAccessToken(user);

    res.status(201).json({
      data: {
        user: {
          ...user,
          isActive: created.is_active,
          createdAt: created.created_at,
          capabilities: ROLE_CAPABILITIES[user.role],
        },
        auth: {
          tokenType: 'Bearer',
          accessToken: tokenBundle.token,
          expiresIn: tokenBundle.expiresIn,
          expiresAt: tokenBundle.expiresAt,
        },
      },
    });
  })
);

/** Authenticates an app_users account with bcrypt and returns a Bearer JWT. */
authRouter.post(
  '/login',
  authRateLimiter,
  validate({ body: loginSchema }),
  asyncHandler(async (req, res) => {
    const { username, password } = req.body as { username: string; password: string };

    const row = await withClient('ADMIN', async (client) => {
      const result = await client.query<{
        user_id: string;
        username: string;
        password_hash: string;
        full_name: string;
        role: AppRole;
        is_active: boolean;
      }>(
        `SELECT user_id, username, password_hash, full_name, role, is_active
           FROM app_users
          WHERE LOWER(username) = LOWER($1)`,
        [username]
      );
      return result.rows[0] ?? null;
    });

    const passwordMatches = await verifyPassword(password, row?.password_hash);
    if (!row || !passwordMatches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password.');
    }

    if (!row.is_active) {
      throw new AppError(403, 'ACCOUNT_INACTIVE', 'This account has been deactivated. Contact the store owner.');
    }

    const user = {
      userId: Number(row.user_id),
      username: row.username,
      fullName: row.full_name,
      role: row.role,
    };
    const tokenBundle = signAccessToken(user);

    res.json({
      data: {
        user: {
          ...user,
          capabilities: ROLE_CAPABILITIES[user.role],
        },
        auth: {
          tokenType: 'Bearer',
          accessToken: tokenBundle.token,
          expiresIn: tokenBundle.expiresIn,
          expiresAt: tokenBundle.expiresAt,
        },
      },
    });
  })
);

/** Revokes the current Bearer token. */
authRouter.post('/logout', authenticate, (req, res) => {
  if (req.user) {
    revokeToken(req.user.tokenId, req.user.tokenExp);
  }
  res.json({
    data: {
      message: 'Signed out successfully.',
    },
  });
});

/** Returns the authenticated user's profile and role permissions. */
authRouter.get('/me', authenticate, (req, res) => {
  const user = req.user!;
  res.json({
    data: {
      userId: user.userId,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      capabilities: ROLE_CAPABILITIES[user.role],
    },
  });
});

/** Self-service password change requiring verification of the current password. */
authRouter.post(
  '/change-password',
  authenticate,
  authRateLimiter,
  validate({ body: changePasswordSchema }),
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body as {
      currentPassword: string;
      newPassword: string;
    };
    const userId = req.user!.userId;

    const currentRow = await withClient('ADMIN', async (client) => {
      const result = await client.query<{ password_hash: string }>(
        'SELECT password_hash FROM app_users WHERE user_id = $1',
        [userId]
      );
      return result.rows[0] ?? null;
    });

    if (!currentRow || !(await verifyPassword(currentPassword, currentRow.password_hash))) {
      throw new AppError(400, 'WRONG_CURRENT_PASSWORD', 'Current password is incorrect.', {
        field: 'currentPassword',
      });
    }

    const newHash = await hashPassword(newPassword);
    await withClient('ADMIN', async (client) => {
      await client.query('UPDATE app_users SET password_hash = $1 WHERE user_id = $2', [
        newHash,
        userId,
      ]);
    });

    res.json({
      data: {
        message: 'Password updated successfully.',
      },
    });
  })
);
