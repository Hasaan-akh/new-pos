import { Router } from 'express';
import { withClient, withTransaction } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { writeRateLimiter } from '../middleware/security.ts';
import { AppError } from '../utils/errors.ts';
import { roundMoney, toNum } from '../utils/security.ts';
import {
  createCustomerLedgerSchema,
  createCustomerSchema,
  customerListQuerySchema,
  idParamSchema,
  paginationQuerySchema,
  updateCustomerSchema,
} from '../utils/validation.ts';

export const customersRouter = Router();

customersRouter.use(authenticate);

customersRouter.get(
  '/',
  validate({ query: customerListQuerySchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const { limit, offset, search, hasBalanceOnly, activeOnly } = req.query as unknown as {
      limit: number;
      offset: number;
      search?: string;
      hasBalanceOnly?: boolean;
      activeOnly?: boolean;
    };

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(full_name ILIKE $${params.length} OR phone_number ILIKE $${params.length})`);
    }
    if (hasBalanceOnly) {
      conditions.push('current_balance > 0');
    }
    if (activeOnly === true) {
      conditions.push('is_active = TRUE');
    } else if (activeOnly === false) {
      conditions.push('is_active = FALSE');
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await withClient(role, async (client) => {
      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT customer_id, full_name, phone_number, address, max_credit_limit,
                  current_balance, is_active, created_at, updated_at
             FROM customers
             ${whereClause}
            ORDER BY full_name ASC, customer_id ASC
            LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM customers ${whereClause}`, params),
      ]);
      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map((c) => {
        const balance = toNum(c.current_balance);
        const limitAmt = toNum(c.max_credit_limit);
        return {
          customerId: Number(c.customer_id),
          fullName: c.full_name,
          phoneNumber: c.phone_number,
          address: c.address,
          maxCreditLimit: limitAmt,
          currentBalance: balance,
          availableCredit: roundMoney(Math.max(0, limitAmt - balance)),
          isActive: c.is_active,
          createdAt: c.created_at,
          updatedAt: c.updated_at,
        };
      }),
      pagination: {
        limit,
        offset,
        total: result.total,
        hasMore: offset + result.rows.length < result.total,
      },
    });
  })
);

customersRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const { id } = req.params as unknown as { id: number };

    const data = await withClient(role, async (client) => {
      const custRes = await client.query(
        `SELECT customer_id, full_name, phone_number, address, max_credit_limit,
                current_balance, is_active, created_at, updated_at
           FROM customers
          WHERE customer_id = $1`,
        [id]
      );
      const customer = custRes.rows[0];
      if (!customer) {
        throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
      }

      const [ledgerRes, salesRes] = await Promise.all([
        client.query(
          `SELECT ledger_id, txn_type, amount, running_balance, sale_invoice_id,
                  notes, created_by_user_id, created_at
             FROM customer_khata_ledger
            WHERE customer_id = $1
            ORDER BY created_at DESC, ledger_id DESC
            LIMIT 15`,
          [id]
        ),
        client.query(
          `SELECT transaction_id, invoice_number, net_amount, cash_paid,
                  khata_amount, payment_mode, created_at
             FROM sales_transactions
            WHERE customer_id = $1
            ORDER BY created_at DESC, transaction_id DESC
            LIMIT 10`,
          [id]
        ),
      ]);

      return { customer, ledger: ledgerRes.rows, sales: salesRes.rows };
    });

    const balance = toNum(data.customer.current_balance);
    const limitAmt = toNum(data.customer.max_credit_limit);

    res.json({
      data: {
        customerId: Number(data.customer.customer_id),
        fullName: data.customer.full_name,
        phoneNumber: data.customer.phone_number,
        address: data.customer.address,
        maxCreditLimit: limitAmt,
        currentBalance: balance,
        availableCredit: roundMoney(Math.max(0, limitAmt - balance)),
        isActive: data.customer.is_active,
        createdAt: data.customer.created_at,
        updatedAt: data.customer.updated_at,
        recentLedger: data.ledger.map((l) => ({
          ledgerId: Number(l.ledger_id),
          txnType: l.txn_type,
          amount: toNum(l.amount),
          runningBalance: toNum(l.running_balance),
          saleInvoiceId: l.sale_invoice_id !== null ? Number(l.sale_invoice_id) : null,
          notes: l.notes,
          createdByUserId: Number(l.created_by_user_id),
          createdAt: l.created_at,
        })),
        recentSales: data.sales.map((s) => ({
          transactionId: Number(s.transaction_id),
          invoiceNumber: s.invoice_number,
          netAmount: toNum(s.net_amount),
          cashPaid: toNum(s.cash_paid),
          khataAmount: toNum(s.khata_amount),
          paymentMode: s.payment_mode,
          createdAt: s.created_at,
        })),
      },
    });
  })
);

/**
 * Create a customer profile.
 * CASHIER may only insert full_name, phone_number, address (matching PostgreSQL column grants).
 * ADMIN may also specify maxCreditLimit and an openingBalance via customer_khata_ledger.
 */
customersRouter.post(
  '/',
  writeRateLimiter,
  validate({ body: createCustomerSchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const isAdmin = role === 'ADMIN';
    const body = req.body as {
      fullName: string;
      phoneNumber: string;
      address?: string | null;
      maxCreditLimit?: number;
      openingBalance?: number;
      openingBalanceNotes?: string;
    };

    if (!isAdmin && (body.maxCreditLimit !== undefined || (body.openingBalance ?? 0) > 0)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only an ADMIN may set a custom credit limit or opening balance.'
      );
    }

    const customer = await withTransaction(role, async (client) => {
      const inserted = isAdmin && body.maxCreditLimit !== undefined
        ? await client.query(
            `INSERT INTO customers (full_name, phone_number, address, max_credit_limit)
             VALUES ($1, $2, $3, $4)
             RETURNING customer_id, full_name, phone_number, address, max_credit_limit,
                       current_balance, is_active, created_at, updated_at`,
            [body.fullName, body.phoneNumber, body.address ?? null, body.maxCreditLimit]
          )
        : await client.query(
            `INSERT INTO customers (full_name, phone_number, address)
             VALUES ($1, $2, $3)
             RETURNING customer_id, full_name, phone_number, address, max_credit_limit,
                       current_balance, is_active, created_at, updated_at`,
            [body.fullName, body.phoneNumber, body.address ?? null]
          );

      const created = inserted.rows[0]!;

      if (isAdmin && body.openingBalance && body.openingBalance > 0) {
        await client.query(
          `INSERT INTO customer_khata_ledger
             (customer_id, txn_type, amount, running_balance, notes, created_by_user_id)
           VALUES ($1, 'OPENING_BALANCE', $2, 0, $3, $4)`,
          [
            created.customer_id,
            body.openingBalance,
            body.openingBalanceNotes ?? 'Opening khata balance',
            req.user!.userId,
          ]
        );
        const refreshed = await client.query(
          'SELECT current_balance, updated_at FROM customers WHERE customer_id = $1',
          [created.customer_id]
        );
        created.current_balance = refreshed.rows[0]!.current_balance;
        created.updated_at = refreshed.rows[0]!.updated_at;
      }

      return created;
    });

    res.status(201).json({
      data: {
        customerId: Number(customer.customer_id),
        fullName: customer.full_name,
        phoneNumber: customer.phone_number,
        address: customer.address,
        maxCreditLimit: toNum(customer.max_credit_limit),
        currentBalance: toNum(customer.current_balance),
        isActive: customer.is_active,
        createdAt: customer.created_at,
        updatedAt: customer.updated_at,
      },
    });
  })
);

/** Update customer details or credit limit (ADMIN only). Cannot directly edit current_balance. */
customersRouter.patch(
  '/:id',
  requireRole('ADMIN'),
  writeRateLimiter,
  validate({ params: idParamSchema, body: updateCustomerSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const body = req.body as {
      fullName?: string;
      phoneNumber?: string;
      address?: string | null;
      maxCreditLimit?: number;
      isActive?: boolean;
    };

    const sets: string[] = [];
    const values: unknown[] = [];

    if (body.fullName !== undefined) {
      values.push(body.fullName);
      sets.push(`full_name = $${values.length}`);
    }
    if (body.phoneNumber !== undefined) {
      values.push(body.phoneNumber);
      sets.push(`phone_number = $${values.length}`);
    }
    if (body.address !== undefined) {
      values.push(body.address);
      sets.push(`address = $${values.length}`);
    }
    if (body.maxCreditLimit !== undefined) {
      values.push(body.maxCreditLimit);
      sets.push(`max_credit_limit = $${values.length}`);
    }
    if (body.isActive !== undefined) {
      values.push(body.isActive);
      sets.push(`is_active = $${values.length}`);
    }

    sets.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);

    const updated = await withClient('ADMIN', async (client) => {
      const result = await client.query(
        `UPDATE customers
            SET ${sets.join(', ')}
          WHERE customer_id = $${values.length}
          RETURNING customer_id, full_name, phone_number, address, max_credit_limit,
                    current_balance, is_active, created_at, updated_at`,
        values
      );
      return result.rows[0] ?? null;
    });

    if (!updated) {
      throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    }

    res.json({
      data: {
        customerId: Number(updated.customer_id),
        fullName: updated.full_name,
        phoneNumber: updated.phone_number,
        address: updated.address,
        maxCreditLimit: toNum(updated.max_credit_limit),
        currentBalance: toNum(updated.current_balance),
        isActive: updated.is_active,
        createdAt: updated.created_at,
        updatedAt: updated.updated_at,
      },
    });
  })
);

customersRouter.get(
  '/:id/ledger',
  validate({ params: idParamSchema, query: paginationQuerySchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const { id } = req.params as unknown as { id: number };
    const { limit, offset } = req.query as unknown as { limit: number; offset: number };

    const result = await withClient(role, async (client) => {
      const existsRes = await client.query(
        'SELECT customer_id FROM customers WHERE customer_id = $1',
        [id]
      );
      if (existsRes.rowCount === 0) {
        throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
      }

      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT ledger_id, customer_id, txn_type, amount, running_balance,
                  sale_invoice_id, notes, created_by_user_id, created_at
             FROM customer_khata_ledger
            WHERE customer_id = $1
            ORDER BY created_at DESC, ledger_id DESC
            LIMIT $2 OFFSET $3`,
          [id, limit, offset]
        ),
        client.query<{ cnt: string }>(
          'SELECT COUNT(*)::text AS cnt FROM customer_khata_ledger WHERE customer_id = $1',
          [id]
        ),
      ]);

      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map((l) => ({
        ledgerId: Number(l.ledger_id),
        customerId: Number(l.customer_id),
        txnType: l.txn_type,
        amount: toNum(l.amount),
        runningBalance: toNum(l.running_balance),
        saleInvoiceId: l.sale_invoice_id !== null ? Number(l.sale_invoice_id) : null,
        notes: l.notes,
        createdByUserId: Number(l.created_by_user_id),
        createdAt: l.created_at,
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

/**
 * Posts an append-only entry to customer_khata_ledger.
 * Trigger trg_customer_ledger_before_insert computes running_balance and updates current_balance.
 */
customersRouter.post(
  '/:id/ledger',
  writeRateLimiter,
  validate({ params: idParamSchema, body: createCustomerLedgerSchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const { id } = req.params as unknown as { id: number };
    const { txnType, amount, saleInvoiceId, notes } = req.body as {
      txnType: 'CASH_PAYMENT' | 'SALE_RETURN' | 'OPENING_BALANCE';
      amount: number;
      saleInvoiceId?: number | null;
      notes?: string | null;
    };

    if (txnType === 'OPENING_BALANCE' && role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only an ADMIN may record an opening balance.');
    }

    const entry = await withClient(role, async (client) => {
      const inserted = await client.query(
        `INSERT INTO customer_khata_ledger
           (customer_id, txn_type, amount, running_balance, sale_invoice_id, notes, created_by_user_id)
         VALUES ($1, $2, $3, 0, $4, $5, $6)
         RETURNING ledger_id, customer_id, txn_type, amount, running_balance,
                   sale_invoice_id, notes, created_by_user_id, created_at`,
        [id, txnType, amount, saleInvoiceId ?? null, notes ?? null, req.user!.userId]
      );
      return inserted.rows[0]!;
    });

    res.status(201).json({
      data: {
        ledgerId: Number(entry.ledger_id),
        customerId: Number(entry.customer_id),
        txnType: entry.txn_type,
        amount: toNum(entry.amount),
        runningBalance: toNum(entry.running_balance),
        saleInvoiceId: entry.sale_invoice_id !== null ? Number(entry.sale_invoice_id) : null,
        notes: entry.notes,
        createdByUserId: Number(entry.created_by_user_id),
        createdAt: entry.created_at,
      },
    });
  })
);
