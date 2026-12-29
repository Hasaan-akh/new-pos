import { Router } from 'express';
import { withClient, withTransaction } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { writeRateLimiter } from '../middleware/security.ts';
import type { AppRole } from '../types.ts';
import { AppError } from '../utils/errors.ts';
import { hashPassword } from '../utils/security.ts';
import {
  createUserSchema,
  idParamSchema,
  paginationQuerySchema,
  resetPasswordSchema,
  updateUserSchema,
} from '../utils/validation.ts';

export const usersRouter = Router();

usersRouter.use(authenticate, requireRole('ADMIN'));

/** Lists all application login accounts (never exposes password_hash). */
usersRouter.get(
  '/',
  validate({ query: paginationQuerySchema }),
  asyncHandler(async (req, res) => {
    const { limit, offset } = req.query as unknown as { limit: number; offset: number };

    const result = await withClient('ADMIN', async (client) => {
      const [rowsRes, countRes] = await Promise.all([
        client.query<{
          user_id: string;
          username: string;
          full_name: string;
          role: AppRole;
          is_active: boolean;
          created_at: string;
        }>(
          `SELECT user_id, username, full_name, role, is_active, created_at
             FROM app_users
            ORDER BY user_id ASC
            LIMIT $1 OFFSET $2`,
          [limit, offset]
        ),
        client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM app_users'),
      ]);

      return {
        rows: rowsRes.rows,
        total: Number(countRes.rows[0]?.cnt ?? '0'),
      };
    });

    res.json({
      data: result.rows.map((r) => ({
        userId: Number(r.user_id),
        username: r.username,
        fullName: r.full_name,
        role: r.role,
        isActive: r.is_active,
        createdAt: r.created_at,
      })),
      pagination: {
        limit,
        offset,
        total: result.total,
        hasMore: offset + result.rows.length < result.total,
      },
    });
  })
);

usersRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };

    const row = await withClient('ADMIN', async (client) => {
      const r = await client.query<{
        user_id: string;
        username: string;
        full_name: string;
        role: AppRole;
        is_active: boolean;
        created_at: string;
      }>(
        `SELECT user_id, username, full_name, role, is_active, created_at
           FROM app_users
          WHERE user_id = $1`,
        [id]
      );
      return r.rows[0] ?? null;
    });

    if (!row) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User account not found.');
    }

    res.json({
      data: {
        userId: Number(row.user_id),
        username: row.username,
        fullName: row.full_name,
        role: row.role,
        isActive: row.is_active,
        createdAt: row.created_at,
      },
    });
  })
);

usersRouter.post(
  '/',
  writeRateLimiter,
  validate({ body: createUserSchema }),
  asyncHandler(async (req, res) => {
    const { username, password, fullName, role } = req.body as {
      username: string;
      password: string;
      fullName: string;
      role: AppRole;
    };

    const passwordHash = await hashPassword(password);

    const row = await withClient('ADMIN', async (client) => {
      const inserted = await client.query<{
        user_id: string;
        username: string;
        full_name: string;
        role: AppRole;
        is_active: boolean;
        created_at: string;
      }>(
        `INSERT INTO app_users (username, password_hash, full_name, role, is_active)
         VALUES ($1, $2, $3, $4, TRUE)
         RETURNING user_id, username, full_name, role, is_active, created_at`,
        [username, passwordHash, fullName, role]
      );
      return inserted.rows[0]!;
    });

    res.status(201).json({
      data: {
        userId: Number(row.user_id),
        username: row.username,
        fullName: row.full_name,
        role: row.role,
        isActive: row.is_active,
        createdAt: row.created_at,
      },
    });
  })
);

usersRouter.patch(
  '/:id',
  writeRateLimiter,
  validate({ params: idParamSchema, body: updateUserSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const { fullName, role, isActive } = req.body as {
      fullName?: string;
      role?: AppRole;
      isActive?: boolean;
    };

    if (id === req.user!.userId && isActive === false) {
      throw new AppError(400, 'CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own active account.');
    }

    const updated = await withTransaction('ADMIN', async (client) => {
      const currentRes = await client.query<{
        user_id: string;
        role: AppRole;
        is_active: boolean;
      }>('SELECT user_id, role, is_active FROM app_users WHERE user_id = $1 FOR UPDATE', [id]);
      const current = currentRes.rows[0];
      if (!current) {
        throw new AppError(404, 'USER_NOT_FOUND', 'User account not found.');
      }

      const removingAdmin =
        current.role === 'ADMIN' &&
        current.is_active &&
        (role === 'CASHIER' || isActive === false);

      if (removingAdmin) {
        const adminsRes = await client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt
             FROM app_users
            WHERE role = 'ADMIN' AND is_active = TRUE AND user_id <> $1`,
          [id]
        );
        if (Number(adminsRes.rows[0]?.cnt ?? '0') === 0) {
          throw new AppError(
            409,
            'LAST_ADMIN_PROTECTED',
            'At least one active ADMIN account must remain enabled.'
          );
        }
      }

      const sets: string[] = [];
      const values: unknown[] = [];

      if (fullName !== undefined) {
        values.push(fullName);
        sets.push(`full_name = $${values.length}`);
      }
      if (role !== undefined) {
        values.push(role);
        sets.push(`role = $${values.length}`);
      }
      if (isActive !== undefined) {
        values.push(isActive);
        sets.push(`is_active = $${values.length}`);
      }

      values.push(id);
      const resUpdate = await client.query<{
        user_id: string;
        username: string;
        full_name: string;
        role: AppRole;
        is_active: boolean;
        created_at: string;
      }>(
        `UPDATE app_users
            SET ${sets.join(', ')}
          WHERE user_id = $${values.length}
          RETURNING user_id, username, full_name, role, is_active, created_at`,
        values
      );
      return resUpdate.rows[0]!;
    });

    res.json({
      data: {
        userId: Number(updated.user_id),
        username: updated.username,
        fullName: updated.full_name,
        role: updated.role,
        isActive: updated.is_active,
        createdAt: updated.created_at,
      },
    });
  })
);

usersRouter.post(
  '/:id/reset-password',
  writeRateLimiter,
  validate({ params: idParamSchema, body: resetPasswordSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const { newPassword } = req.body as { newPassword: string };
    const passwordHash = await hashPassword(newPassword);

    const rowCount = await withClient('ADMIN', async (client) => {
      const result = await client.query(
        'UPDATE app_users SET password_hash = $1 WHERE user_id = $2',
        [passwordHash, id]
      );
      return result.rowCount ?? 0;
    });

    if (rowCount === 0) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User account not found.');
    }

    res.json({
      data: {
        message: 'User password reset successfully.',
      },
    });
  })
);
