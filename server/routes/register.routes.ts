import type pg from 'pg';
import { Router } from 'express';
import { z } from 'zod';
import { withClient, withTransaction } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { writeRateLimiter } from '../middleware/security.ts';
import { AppError } from '../utils/errors.ts';
import { roundMoney, todayIsoDate, toNum } from '../utils/security.ts';
import {
  closeRegisterSchema,
  dateParamSchema,
  isoDateSchema,
  openRegisterSchema,
  paginationQuerySchema,
  pettyCashSchema,
} from '../utils/validation.ts';

export const registerRouter = Router();

registerRouter.use(authenticate, requireRole('ADMIN'));

const currentQuerySchema = z.object({
  date: isoDateSchema.optional(),
});

interface CashDayTotals {
  totalCashSales: number;
  totalCustomerRecovery: number;
  totalSupplierPayments: number;
  totalExpenses: number;
}

async function computeCashDayTotals(client: pg.PoolClient, date: string): Promise<CashDayTotals> {
  const [cashSalesRes, recoveryRes, supplierPayRes, expensesRes] = await Promise.all([
    client.query<{ total: string }>(
      `SELECT COALESCE(SUM(cash_paid), 0)::text AS total
         FROM sales_transactions
        WHERE created_at::date = $1::date`,
      [date]
    ),
    client.query<{ total: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS total
         FROM customer_khata_ledger
        WHERE txn_type = 'CASH_PAYMENT'
          AND created_at::date = $1::date`,
      [date]
    ),
    client.query<{ total: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS total
         FROM supplier_khata_ledger
        WHERE txn_type = 'CASH_PAYMENT'
          AND created_at::date = $1::date`,
      [date]
    ),
    client.query<{ total: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS total
         FROM daily_shop_expenses
        WHERE payment_mode = 'CASH'
          AND expense_date = $1::date`,
      [date]
    ),
  ]);

  return {
    totalCashSales: roundMoney(toNum(cashSalesRes.rows[0]?.total)),
    totalCustomerRecovery: roundMoney(toNum(recoveryRes.rows[0]?.total)),
    totalSupplierPayments: roundMoney(toNum(supplierPayRes.rows[0]?.total)),
    totalExpenses: roundMoney(toNum(expensesRes.rows[0]?.total)),
  };
}

function formatRegisterRow(r: Record<string, unknown>) {
  return {
    registerId: Number(r.register_id),
    registerDate: r.register_date,
    openingBalance: toNum(r.opening_balance),
    totalCashSales: toNum(r.total_cash_sales),
    totalCustomerRecovery: toNum(r.total_customer_recovery),
    totalSupplierPayments: toNum(r.total_supplier_payments),
    totalExpenses: toNum(r.total_expenses),
    pettyCashIn: toNum(r.petty_cash_in),
    pettyCashOut: toNum(r.petty_cash_out),
    expectedClosingBalance: toNum(r.expected_closing_balance),
    actualCashCounted: r.actual_cash_counted !== null ? toNum(r.actual_cash_counted) : null,
    shortageOverageAmount:
      r.shortage_overage_amount !== null ? toNum(r.shortage_overage_amount) : null,
    status: r.status,
    openedAt: r.opened_at,
    closedAt: r.closed_at,
    openedByUserId: Number(r.opened_by_user_id),
    closedByUserId: r.closed_by_user_id !== null ? Number(r.closed_by_user_id) : null,
  };
}

registerRouter.get(
  '/',
  validate({ query: paginationQuerySchema }),
  asyncHandler(async (req, res) => {
    const { limit, offset } = req.query as unknown as { limit: number; offset: number };

    const result = await withClient('ADMIN', async (client) => {
      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT *
             FROM daily_cash_register
            ORDER BY register_date DESC
            LIMIT $1 OFFSET $2`,
          [limit, offset]
        ),
        client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM daily_cash_register'),
      ]);
      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map(formatRegisterRow),
      pagination: {
        limit,
        offset,
        total: result.total,
        hasMore: offset + result.rows.length < result.total,
      },
    });
  })
);

/** Returns register state for a date (defaults to today) plus live server-computed cash totals. */
registerRouter.get(
  '/current',
  validate({ query: currentQuerySchema }),
  asyncHandler(async (req, res) => {
    const { date } = req.query as unknown as { date?: string };
    const targetDate = date ?? todayIsoDate();

    const data = await withClient('ADMIN', async (client) => {
      const regRes = await client.query(
        'SELECT * FROM daily_cash_register WHERE register_date = $1::date',
        [targetDate]
      );
      const register = regRes.rows[0] ?? null;
      const liveTotals = await computeCashDayTotals(client, targetDate);

      const prevRes = await client.query<{ actual_cash_counted: string | null }>(
        `SELECT actual_cash_counted
           FROM daily_cash_register
          WHERE register_date < $1::date AND status = 'CLOSED'
          ORDER BY register_date DESC
          LIMIT 1`,
        [targetDate]
      );
      const suggestedOpeningBalance =
        prevRes.rows[0]?.actual_cash_counted !== null &&
        prevRes.rows[0]?.actual_cash_counted !== undefined
          ? toNum(prevRes.rows[0].actual_cash_counted)
          : 0;

      return { register, liveTotals, suggestedOpeningBalance };
    });

    if (!data.register) {
      res.json({
        data: {
          registerDate: targetDate,
          isOpen: false,
          register: null,
          suggestedOpeningBalance: data.suggestedOpeningBalance,
          liveTotals: data.liveTotals,
        },
      });
      return;
    }

    const opening = toNum(data.register.opening_balance);
    const pettyIn = toNum(data.register.petty_cash_in);
    const pettyOut = toNum(data.register.petty_cash_out);
    const liveExpected = roundMoney(
      opening +
        data.liveTotals.totalCashSales +
        data.liveTotals.totalCustomerRecovery +
        pettyIn -
        data.liveTotals.totalSupplierPayments -
        data.liveTotals.totalExpenses -
        pettyOut
    );

    res.json({
      data: {
        registerDate: targetDate,
        isOpen: data.register.status === 'OPEN',
        register: formatRegisterRow(data.register),
        suggestedOpeningBalance: data.suggestedOpeningBalance,
        liveTotals: {
          ...data.liveTotals,
          pettyCashIn: pettyIn,
          pettyCashOut: pettyOut,
          expectedClosingBalance: liveExpected,
        },
      },
    });
  })
);

registerRouter.post(
  '/open',
  writeRateLimiter,
  validate({ body: openRegisterSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as { registerDate?: string; openingBalance?: number };
    const registerDate = body.registerDate ?? todayIsoDate();

    const row = await withTransaction('ADMIN', async (client) => {
      let openingBalance = body.openingBalance;
      if (openingBalance === undefined) {
        const prevRes = await client.query<{ actual_cash_counted: string | null }>(
          `SELECT actual_cash_counted
             FROM daily_cash_register
            WHERE register_date < $1::date AND status = 'CLOSED'
            ORDER BY register_date DESC
            LIMIT 1`,
          [registerDate]
        );
        openingBalance =
          prevRes.rows[0]?.actual_cash_counted !== null &&
          prevRes.rows[0]?.actual_cash_counted !== undefined
            ? toNum(prevRes.rows[0].actual_cash_counted)
            : 0;
      }

      const inserted = await client.query(
        `INSERT INTO daily_cash_register
           (register_date, opening_balance, expected_closing_balance, status, opened_by_user_id)
         VALUES ($1::date, $2, $2, 'OPEN', $3)
         RETURNING *`,
        [registerDate, openingBalance, req.user!.userId]
      );
      return inserted.rows[0]!;
    });

    res.status(201).json({ data: formatRegisterRow(row) });
  })
);

registerRouter.patch(
  '/:date/petty-cash',
  writeRateLimiter,
  validate({ params: dateParamSchema, body: pettyCashSchema }),
  asyncHandler(async (req, res) => {
    const { date } = req.params as unknown as { date: string };
    const { direction, amount } = req.body as { direction: 'IN' | 'OUT'; amount: number };

    const updated = await withTransaction('ADMIN', async (client) => {
      const regRes = await client.query(
        'SELECT * FROM daily_cash_register WHERE register_date = $1::date FOR UPDATE',
        [date]
      );
      const reg = regRes.rows[0];
      if (!reg) {
        throw new AppError(404, 'REGISTER_NOT_FOUND', `No cash register found for ${date}.`);
      }

      const live = await computeCashDayTotals(client, date);
      const newPettyIn = roundMoney(
        toNum(reg.petty_cash_in) + (direction === 'IN' ? amount : 0)
      );
      const newPettyOut = roundMoney(
        toNum(reg.petty_cash_out) + (direction === 'OUT' ? amount : 0)
      );
      const expected = roundMoney(
        toNum(reg.opening_balance) +
          live.totalCashSales +
          live.totalCustomerRecovery +
          newPettyIn -
          live.totalSupplierPayments -
          live.totalExpenses -
          newPettyOut
      );

      const updRes = await client.query(
        `UPDATE daily_cash_register
            SET total_cash_sales = $1,
                total_customer_recovery = $2,
                total_supplier_payments = $3,
                total_expenses = $4,
                petty_cash_in = $5,
                petty_cash_out = $6,
                expected_closing_balance = $7
          WHERE register_date = $8::date
          RETURNING *`,
        [
          live.totalCashSales,
          live.totalCustomerRecovery,
          live.totalSupplierPayments,
          live.totalExpenses,
          newPettyIn,
          newPettyOut,
          expected,
          date,
        ]
      );
      return updRes.rows[0]!;
    });

    res.json({ data: formatRegisterRow(updated) });
  })
);

/**
 * Closes a day's register permanently (enforced by trg_daily_cash_register_guard).
 * Recomputes all cash inflows/outflows and shortage/overage on the server.
 */
registerRouter.post(
  '/:date/close',
  writeRateLimiter,
  validate({ params: dateParamSchema, body: closeRegisterSchema }),
  asyncHandler(async (req, res) => {
    const { date } = req.params as unknown as { date: string };
    const { actualCashCounted } = req.body as { actualCashCounted: number };

    const closed = await withTransaction('ADMIN', async (client) => {
      const regRes = await client.query(
        'SELECT * FROM daily_cash_register WHERE register_date = $1::date FOR UPDATE',
        [date]
      );
      const reg = regRes.rows[0];
      if (!reg) {
        throw new AppError(404, 'REGISTER_NOT_FOUND', `No cash register found for ${date}.`);
      }

      const live = await computeCashDayTotals(client, date);
      const pettyIn = toNum(reg.petty_cash_in);
      const pettyOut = toNum(reg.petty_cash_out);
      const expectedClosing = roundMoney(
        toNum(reg.opening_balance) +
          live.totalCashSales +
          live.totalCustomerRecovery +
          pettyIn -
          live.totalSupplierPayments -
          live.totalExpenses -
          pettyOut
      );
      const shortageOverage = roundMoney(actualCashCounted - expectedClosing);

      const updRes = await client.query(
        `UPDATE daily_cash_register
            SET total_cash_sales = $1,
                total_customer_recovery = $2,
                total_supplier_payments = $3,
                total_expenses = $4,
                expected_closing_balance = $5,
                actual_cash_counted = $6,
                shortage_overage_amount = $7,
                status = 'CLOSED',
                closed_at = CURRENT_TIMESTAMP,
                closed_by_user_id = $8
          WHERE register_date = $9::date
          RETURNING *`,
        [
          live.totalCashSales,
          live.totalCustomerRecovery,
          live.totalSupplierPayments,
          live.totalExpenses,
          expectedClosing,
          actualCashCounted,
          shortageOverage,
          req.user!.userId,
          date,
        ]
      );
      return updRes.rows[0]!;
    });

    res.json({ data: formatRegisterRow(closed) });
  })
);
