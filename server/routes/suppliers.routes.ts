import { Router } from 'express';
import { withClient, withTransaction } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { writeRateLimiter } from '../middleware/security.ts';
import { AppError } from '../utils/errors.ts';
import { roundMoney, toNum } from '../utils/security.ts';
import {
  createSupplierLedgerSchema,
  createSupplierSchema,
  idParamSchema,
  paginationQuerySchema,
  supplierListQuerySchema,
  updateSupplierSchema,
} from '../utils/validation.ts';

export const suppliersRouter = Router();

// Enforced both in Express middleware and via the role_admin PostgreSQL pool
suppliersRouter.use(authenticate, requireRole('ADMIN'));

suppliersRouter.get(
  '/',
  validate({ query: supplierListQuerySchema }),
  asyncHandler(async (req, res) => {
    const { limit, offset, search, hasPayableOnly, activeOnly } = req.query as unknown as {
      limit: number;
      offset: number;
      search?: string;
      hasPayableOnly?: boolean;
      activeOnly?: boolean;
    };

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(
        `(company_name ILIKE $${params.length} OR phone_number ILIKE $${params.length} OR contact_person ILIKE $${params.length})`
      );
    }
    if (hasPayableOnly) {
      conditions.push('current_payable > 0');
    }
    if (activeOnly === true) {
      conditions.push('is_active = TRUE');
    } else if (activeOnly === false) {
      conditions.push('is_active = FALSE');
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await withClient('ADMIN', async (client) => {
      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT supplier_id, company_name, contact_person, phone_number, address,
                  current_payable, is_active, created_at, updated_at
             FROM suppliers
             ${whereClause}
            ORDER BY company_name ASC, supplier_id ASC
            LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM suppliers ${whereClause}`, params),
      ]);
      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map((r) => ({
        supplierId: Number(r.supplier_id),
        companyName: r.company_name,
        contactPerson: r.contact_person,
        phoneNumber: r.phone_number,
        address: r.address,
        currentPayable: toNum(r.current_payable),
        isActive: r.is_active,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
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

suppliersRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };

    const data = await withClient('ADMIN', async (client) => {
      const supplierRes = await client.query(
        `SELECT supplier_id, company_name, contact_person, phone_number, address,
                current_payable, is_active, created_at, updated_at
           FROM suppliers
          WHERE supplier_id = $1`,
        [id]
      );
      const supplier = supplierRes.rows[0];
      if (!supplier) {
        throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
      }

      const [invoicesRes, ledgerRes] = await Promise.all([
        client.query(
          `SELECT invoice_id, invoice_number, total_invoice_amount, paid_amount,
                  payment_status, purchase_date, created_at
             FROM purchase_invoices
            WHERE supplier_id = $1
            ORDER BY purchase_date DESC, invoice_id DESC
            LIMIT 10`,
          [id]
        ),
        client.query(
          `SELECT ledger_id, txn_type, amount, running_balance, invoice_ref_number,
                  notes, created_by_user_id, created_at
             FROM supplier_khata_ledger
            WHERE supplier_id = $1
            ORDER BY created_at DESC, ledger_id DESC
            LIMIT 15`,
          [id]
        ),
      ]);

      return { supplier, invoices: invoicesRes.rows, ledger: ledgerRes.rows };
    });

    res.json({
      data: {
        supplierId: Number(data.supplier.supplier_id),
        companyName: data.supplier.company_name,
        contactPerson: data.supplier.contact_person,
        phoneNumber: data.supplier.phone_number,
        address: data.supplier.address,
        currentPayable: toNum(data.supplier.current_payable),
        isActive: data.supplier.is_active,
        createdAt: data.supplier.created_at,
        updatedAt: data.supplier.updated_at,
        recentInvoices: data.invoices.map((i) => ({
          invoiceId: Number(i.invoice_id),
          invoiceNumber: i.invoice_number,
          totalInvoiceAmount: toNum(i.total_invoice_amount),
          paidAmount: toNum(i.paid_amount),
          balanceDue: roundMoney(toNum(i.total_invoice_amount) - toNum(i.paid_amount)),
          paymentStatus: i.payment_status,
          purchaseDate: i.purchase_date,
          createdAt: i.created_at,
        })),
        recentLedger: data.ledger.map((l) => ({
          ledgerId: Number(l.ledger_id),
          txnType: l.txn_type,
          amount: toNum(l.amount),
          runningBalance: toNum(l.running_balance),
          invoiceRefNumber: l.invoice_ref_number,
          notes: l.notes,
          createdByUserId: Number(l.created_by_user_id),
          createdAt: l.created_at,
        })),
      },
    });
  })
);

suppliersRouter.post(
  '/',
  writeRateLimiter,
  validate({ body: createSupplierSchema }),
  asyncHandler(async (req, res) => {
    const { companyName, contactPerson, phoneNumber, address, openingBalance, openingBalanceNotes } =
      req.body as {
        companyName: string;
        contactPerson?: string | null;
        phoneNumber: string;
        address?: string | null;
        openingBalance?: number;
        openingBalanceNotes?: string;
      };

    const supplier = await withTransaction('ADMIN', async (client) => {
      const inserted = await client.query(
        `INSERT INTO suppliers (company_name, contact_person, phone_number, address)
         VALUES ($1, $2, $3, $4)
         RETURNING supplier_id, company_name, contact_person, phone_number, address,
                   current_payable, is_active, created_at, updated_at`,
        [companyName, contactPerson ?? null, phoneNumber, address ?? null]
      );
      const created = inserted.rows[0]!;

      // Record opening balance through the append-only ledger so trg_supplier_ledger_before_insert
      // computes running_balance and updates suppliers.current_payable atomically.
      if (openingBalance && openingBalance > 0) {
        await client.query(
          `INSERT INTO supplier_khata_ledger
             (supplier_id, txn_type, amount, running_balance, notes, created_by_user_id)
           VALUES ($1, 'OPENING_BALANCE', $2, 0, $3, $4)`,
          [
            created.supplier_id,
            openingBalance,
            openingBalanceNotes ?? 'Opening payable balance',
            req.user!.userId,
          ]
        );

        const refreshed = await client.query(
          `SELECT current_payable, updated_at FROM suppliers WHERE supplier_id = $1`,
          [created.supplier_id]
        );
        created.current_payable = refreshed.rows[0]!.current_payable;
        created.updated_at = refreshed.rows[0]!.updated_at;
      }

      return created;
    });

    res.status(201).json({
      data: {
        supplierId: Number(supplier.supplier_id),
        companyName: supplier.company_name,
        contactPerson: supplier.contact_person,
        phoneNumber: supplier.phone_number,
        address: supplier.address,
        currentPayable: toNum(supplier.current_payable),
        isActive: supplier.is_active,
        createdAt: supplier.created_at,
        updatedAt: supplier.updated_at,
      },
    });
  })
);

suppliersRouter.patch(
  '/:id',
  writeRateLimiter,
  validate({ params: idParamSchema, body: updateSupplierSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const body = req.body as {
      companyName?: string;
      contactPerson?: string | null;
      phoneNumber?: string;
      address?: string | null;
      isActive?: boolean;
    };

    const sets: string[] = [];
    const values: unknown[] = [];

    if (body.companyName !== undefined) {
      values.push(body.companyName);
      sets.push(`company_name = $${values.length}`);
    }
    if (body.contactPerson !== undefined) {
      values.push(body.contactPerson);
      sets.push(`contact_person = $${values.length}`);
    }
    if (body.phoneNumber !== undefined) {
      values.push(body.phoneNumber);
      sets.push(`phone_number = $${values.length}`);
    }
    if (body.address !== undefined) {
      values.push(body.address);
      sets.push(`address = $${values.length}`);
    }
    if (body.isActive !== undefined) {
      values.push(body.isActive);
      sets.push(`is_active = $${values.length}`);
    }

    sets.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);

    const updated = await withClient('ADMIN', async (client) => {
      const result = await client.query(
        `UPDATE suppliers
            SET ${sets.join(', ')}
          WHERE supplier_id = $${values.length}
          RETURNING supplier_id, company_name, contact_person, phone_number, address,
                    current_payable, is_active, created_at, updated_at`,
        values
      );
      return result.rows[0] ?? null;
    });

    if (!updated) {
      throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
    }

    res.json({
      data: {
        supplierId: Number(updated.supplier_id),
        companyName: updated.company_name,
        contactPerson: updated.contact_person,
        phoneNumber: updated.phone_number,
        address: updated.address,
        currentPayable: toNum(updated.current_payable),
        isActive: updated.is_active,
        createdAt: updated.created_at,
        updatedAt: updated.updated_at,
      },
    });
  })
);

suppliersRouter.get(
  '/:id/ledger',
  validate({ params: idParamSchema, query: paginationQuerySchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const { limit, offset } = req.query as unknown as { limit: number; offset: number };

    const result = await withClient('ADMIN', async (client) => {
      const existsRes = await client.query('SELECT supplier_id FROM suppliers WHERE supplier_id = $1', [id]);
      if (existsRes.rowCount === 0) {
        throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
      }

      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT ledger_id, supplier_id, txn_type, amount, running_balance,
                  invoice_ref_number, notes, created_by_user_id, created_at
             FROM supplier_khata_ledger
            WHERE supplier_id = $1
            ORDER BY created_at DESC, ledger_id DESC
            LIMIT $2 OFFSET $3`,
          [id, limit, offset]
        ),
        client.query<{ cnt: string }>(
          'SELECT COUNT(*)::text AS cnt FROM supplier_khata_ledger WHERE supplier_id = $1',
          [id]
        ),
      ]);

      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map((l) => ({
        ledgerId: Number(l.ledger_id),
        supplierId: Number(l.supplier_id),
        txnType: l.txn_type,
        amount: toNum(l.amount),
        runningBalance: toNum(l.running_balance),
        invoiceRefNumber: l.invoice_ref_number,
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
 * Posts an append-only entry to supplier_khata_ledger.
 * If CASH_PAYMENT references an invoiceRefNumber, atomically updates purchase_invoices.paid_amount
 * and payment_status while respecting migration 007 CHECK constraints.
 */
suppliersRouter.post(
  '/:id/ledger',
  writeRateLimiter,
  validate({ params: idParamSchema, body: createSupplierLedgerSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const { txnType, amount, invoiceRefNumber, notes } = req.body as {
      txnType: 'STOCK_PURCHASE_CREDIT' | 'CASH_PAYMENT' | 'PURCHASE_RETURN' | 'OPENING_BALANCE';
      amount: number;
      invoiceRefNumber?: string | null;
      notes?: string | null;
    };

    const entry = await withTransaction('ADMIN', async (client) => {
      if (invoiceRefNumber && txnType === 'CASH_PAYMENT') {
        const invRes = await client.query<{
          invoice_id: string;
          total_invoice_amount: string;
          paid_amount: string;
        }>(
          `SELECT invoice_id, total_invoice_amount, paid_amount
             FROM purchase_invoices
            WHERE supplier_id = $1 AND invoice_number = $2
              FOR UPDATE`,
          [id, invoiceRefNumber]
        );
        const inv = invRes.rows[0];
        if (!inv) {
          throw new AppError(
            400,
            'INVALID_INVOICE_REF',
            `Purchase invoice "${invoiceRefNumber}" was not found for this supplier.`,
            { field: 'invoiceRefNumber' }
          );
        }

        const totalAmt = toNum(inv.total_invoice_amount);
        const paidAmt = toNum(inv.paid_amount);
        const newPaid = roundMoney(paidAmt + amount);
        if (newPaid > totalAmt) {
          throw new AppError(
            422,
            'INVOICE_OVERPAYMENT',
            `Payment of ${amount.toFixed(2)} exceeds remaining balance of ${roundMoney(totalAmt - paidAmt).toFixed(2)} on invoice ${invoiceRefNumber}.`
          );
        }

        const newStatus = newPaid === 0 ? 'CREDIT' : newPaid >= totalAmt ? 'PAID' : 'PARTIAL';
        await client.query(
          `UPDATE purchase_invoices
              SET paid_amount = $1, payment_status = $2
            WHERE invoice_id = $3`,
          [newPaid, newStatus, inv.invoice_id]
        );
      }

      const inserted = await client.query(
        `INSERT INTO supplier_khata_ledger
           (supplier_id, txn_type, amount, running_balance, invoice_ref_number, notes, created_by_user_id)
         VALUES ($1, $2, $3, 0, $4, $5, $6)
         RETURNING ledger_id, supplier_id, txn_type, amount, running_balance,
                   invoice_ref_number, notes, created_by_user_id, created_at`,
        [id, txnType, amount, invoiceRefNumber ?? null, notes ?? null, req.user!.userId]
      );
      return inserted.rows[0]!;
    });

    res.status(201).json({
      data: {
        ledgerId: Number(entry.ledger_id),
        supplierId: Number(entry.supplier_id),
        txnType: entry.txn_type,
        amount: toNum(entry.amount),
        runningBalance: toNum(entry.running_balance),
        invoiceRefNumber: entry.invoice_ref_number,
        notes: entry.notes,
        createdByUserId: Number(entry.created_by_user_id),
        createdAt: entry.created_at,
      },
    });
  })
);
