import { Router } from 'express';
import { withClient } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { writeRateLimiter } from '../middleware/security.ts';
import { AppError } from '../utils/errors.ts';
import { todayIsoDate, toNum } from '../utils/security.ts';
import {
  createExpenseSchema,
  dateRangeQuerySchema,
  expenseListQuerySchema,
  idParamSchema,
  updateExpenseSchema,
} from '../utils/validation.ts';

export const expensesRouter = Router();

// Enforced both in Express middleware and via the role_admin PostgreSQL pool
expensesRouter.use(authenticate, requireRole('ADMIN'));

expensesRouter.get(
  '/',
  validate({ query: expenseListQuerySchema }),
  asyncHandler(async (req, res) => {
    const { limit, offset, category, paymentMode, fromDate, toDate } = req.query as unknown as {
      limit: number;
      offset: number;
      category?: string;
      paymentMode?: string;
      fromDate?: string;
      toDate?: string;
    };

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (category) {
      params.push(category);
      conditions.push(`expense_category = $${params.length}`);
    }
    if (paymentMode) {
      params.push(paymentMode);
      conditions.push(`payment_mode = $${params.length}`);
    }
    if (fromDate) {
      params.push(fromDate);
      conditions.push(`expense_date >= $${params.length}`);
    }
    if (toDate) {
      params.push(toDate);
      conditions.push(`expense_date <= $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await withClient('ADMIN', async (client) => {
      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT expense_id, expense_category, amount, payment_mode, description,
                  expense_date, created_by_user_id, created_at
             FROM daily_shop_expenses
             ${whereClause}
            ORDER BY expense_date DESC, expense_id DESC
            LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM daily_shop_expenses ${whereClause}`,
          params
        ),
      ]);
      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map((e) => ({
        expenseId: Number(e.expense_id),
        expenseCategory: e.expense_category,
        amount: toNum(e.amount),
        paymentMode: e.payment_mode,
        description: e.description,
        expenseDate: e.expense_date,
        createdByUserId: Number(e.created_by_user_id),
        createdAt: e.created_at,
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

expensesRouter.get(
  '/summary',
  validate({ query: dateRangeQuerySchema }),
  asyncHandler(async (req, res) => {
    const { fromDate, toDate } = req.query as unknown as { fromDate?: string; toDate?: string };
    const start = fromDate ?? todayIsoDate();
    const end = toDate ?? start;

    const data = await withClient('ADMIN', async (client) => {
      const [byCategory, byPaymentMode] = await Promise.all([
        client.query(
          `SELECT expense_category, COUNT(*) AS entry_count, SUM(amount) AS total_amount
             FROM daily_shop_expenses
            WHERE expense_date BETWEEN $1 AND $2
            GROUP BY expense_category
            ORDER BY total_amount DESC`,
          [start, end]
        ),
        client.query(
          `SELECT payment_mode, COUNT(*) AS entry_count, SUM(amount) AS total_amount
             FROM daily_shop_expenses
            WHERE expense_date BETWEEN $1 AND $2
            GROUP BY payment_mode
            ORDER BY total_amount DESC`,
          [start, end]
        ),
      ]);
      return { byCategory: byCategory.rows, byPaymentMode: byPaymentMode.rows };
    });

    const total = data.byCategory.reduce((sum, r) => sum + toNum(r.total_amount), 0);

    res.json({
      data: {
        fromDate: start,
        toDate: end,
        totalExpenses: Math.round(total * 100) / 100,
        byCategory: data.byCategory.map((r) => ({
          expenseCategory: r.expense_category,
          entryCount: Number(r.entry_count),
          totalAmount: toNum(r.total_amount),
        })),
        byPaymentMode: data.byPaymentMode.map((r) => ({
          paymentMode: r.payment_mode,
          entryCount: Number(r.entry_count),
          totalAmount: toNum(r.total_amount),
        })),
      },
    });
  })
);

expensesRouter.post(
  '/',
  writeRateLimiter,
  validate({ body: createExpenseSchema }),
  asyncHandler(async (req, res) => {
    const { expenseCategory, amount, paymentMode, description, expenseDate } = req.body as {
      expenseCategory: string;
      amount: number;
      paymentMode: string;
      description?: string | null;
      expenseDate?: string;
    };

    const row = await withClient('ADMIN', async (client) => {
      const inserted = await client.query(
        `INSERT INTO daily_shop_expenses
           (expense_category, amount, payment_mode, description, expense_date, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING expense_id, expense_category, amount, payment_mode, description,
                   expense_date, created_by_user_id, created_at`,
        [
          expenseCategory,
          amount,
          paymentMode,
          description ?? null,
          expenseDate ?? todayIsoDate(),
          req.user!.userId,
        ]
      );
      return inserted.rows[0]!;
    });

    res.status(201).json({
      data: {
        expenseId: Number(row.expense_id),
        expenseCategory: row.expense_category,
        amount: toNum(row.amount),
        paymentMode: row.payment_mode,
        description: row.description,
        expenseDate: row.expense_date,
        createdByUserId: Number(row.created_by_user_id),
        createdAt: row.created_at,
      },
    });
  })
);

expensesRouter.patch(
  '/:id',
  writeRateLimiter,
  validate({ params: idParamSchema, body: updateExpenseSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const body = req.body as {
      expenseCategory?: string;
      amount?: number;
      paymentMode?: string;
      description?: string | null;
      expenseDate?: string;
    };

    const sets: string[] = [];
    const values: unknown[] = [];

    if (body.expenseCategory !== undefined) {
      values.push(body.expenseCategory);
      sets.push(`expense_category = $${values.length}`);
    }
    if (body.amount !== undefined) {
      values.push(body.amount);
      sets.push(`amount = $${values.length}`);
    }
    if (body.paymentMode !== undefined) {
      values.push(body.paymentMode);
      sets.push(`payment_mode = $${values.length}`);
    }
    if (body.description !== undefined) {
      values.push(body.description);
      sets.push(`description = $${values.length}`);
    }
    if (body.expenseDate !== undefined) {
      values.push(body.expenseDate);
      sets.push(`expense_date = $${values.length}`);
    }

    values.push(id);

    const updated = await withClient('ADMIN', async (client) => {
      const result = await client.query(
        `UPDATE daily_shop_expenses
            SET ${sets.join(', ')}
          WHERE expense_id = $${values.length}
          RETURNING expense_id, expense_category, amount, payment_mode, description,
                    expense_date, created_by_user_id, created_at`,
        values
      );
      return result.rows[0] ?? null;
    });

    if (!updated) {
      throw new AppError(404, 'EXPENSE_NOT_FOUND', 'Expense record not found.');
    }

    res.json({
      data: {
        expenseId: Number(updated.expense_id),
        expenseCategory: updated.expense_category,
        amount: toNum(updated.amount),
        paymentMode: updated.payment_mode,
        description: updated.description,
        expenseDate: updated.expense_date,
        createdByUserId: Number(updated.created_by_user_id),
        createdAt: updated.created_at,
      },
    });
  })
);

expensesRouter.delete(
  '/:id',
  writeRateLimiter,
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };

    const rowCount = await withClient('ADMIN', async (client) => {
      const result = await client.query('DELETE FROM daily_shop_expenses WHERE expense_id = $1', [
        id,
      ]);
      return result.rowCount ?? 0;
    });

    if (rowCount === 0) {
      throw new AppError(404, 'EXPENSE_NOT_FOUND', 'Expense record not found.');
    }

    res.json({
      data: {
        message: 'Expense deleted successfully.',
        expenseId: id,
      },
    });
  })
);
