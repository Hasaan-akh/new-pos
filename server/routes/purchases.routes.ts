import { Router } from 'express';
import { withClient, withTransaction } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { writeRateLimiter } from '../middleware/security.ts';
import { AppError } from '../utils/errors.ts';
import { roundMoney, todayIsoDate, toNum } from '../utils/security.ts';
import {
  createPurchaseInvoiceSchema,
  idParamSchema,
  purchaseListQuerySchema,
} from '../utils/validation.ts';

export const purchasesRouter = Router();

purchasesRouter.use(authenticate, requireRole('ADMIN'));

purchasesRouter.get(
  '/',
  validate({ query: purchaseListQuerySchema }),
  asyncHandler(async (req, res) => {
    const { limit, offset, supplierId, paymentStatus, fromDate, toDate } = req.query as unknown as {
      limit: number;
      offset: number;
      supplierId?: number;
      paymentStatus?: string;
      fromDate?: string;
      toDate?: string;
    };

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (supplierId) {
      params.push(supplierId);
      conditions.push(`i.supplier_id = $${params.length}`);
    }
    if (paymentStatus) {
      params.push(paymentStatus);
      conditions.push(`i.payment_status = $${params.length}`);
    }
    if (fromDate) {
      params.push(fromDate);
      conditions.push(`i.purchase_date >= $${params.length}`);
    }
    if (toDate) {
      params.push(toDate);
      conditions.push(`i.purchase_date <= $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await withClient('ADMIN', async (client) => {
      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT
             i.invoice_id,
             i.supplier_id,
             s.company_name AS supplier_name,
             i.invoice_number,
             i.total_invoice_amount,
             i.paid_amount,
             i.payment_status,
             i.purchase_date,
             i.notes,
             i.created_by_user_id,
             i.created_at,
             COUNT(b.batch_id) AS batch_count
           FROM purchase_invoices i
           JOIN suppliers s ON s.supplier_id = i.supplier_id
           LEFT JOIN product_batches b ON b.invoice_id = i.invoice_id
           ${whereClause}
           GROUP BY i.invoice_id, s.company_name
           ORDER BY i.purchase_date DESC, i.invoice_id DESC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM purchase_invoices i ${whereClause}`,
          params
        ),
      ]);
      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map((r) => ({
        invoiceId: Number(r.invoice_id),
        supplierId: Number(r.supplier_id),
        supplierName: r.supplier_name,
        invoiceNumber: r.invoice_number,
        totalInvoiceAmount: toNum(r.total_invoice_amount),
        paidAmount: toNum(r.paid_amount),
        balanceDue: roundMoney(toNum(r.total_invoice_amount) - toNum(r.paid_amount)),
        paymentStatus: r.payment_status,
        purchaseDate: r.purchase_date,
        notes: r.notes,
        batchCount: Number(r.batch_count),
        createdByUserId: Number(r.created_by_user_id),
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

purchasesRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };

    const data = await withClient('ADMIN', async (client) => {
      const invRes = await client.query(
        `SELECT i.invoice_id, i.supplier_id, s.company_name AS supplier_name,
                i.invoice_number, i.total_invoice_amount, i.paid_amount,
                i.payment_status, i.purchase_date, i.notes, i.created_by_user_id, i.created_at
           FROM purchase_invoices i
           JOIN suppliers s ON s.supplier_id = i.supplier_id
          WHERE i.invoice_id = $1`,
        [id]
      );
      const invoice = invRes.rows[0];
      if (!invoice) {
        throw new AppError(404, 'PURCHASE_INVOICE_NOT_FOUND', 'Purchase invoice not found.');
      }

      const batchesRes = await client.query(
        `SELECT b.batch_id, b.product_id, p.product_name, p.barcode, p.unit_of_measure,
                b.batch_number, b.purchase_price, b.selling_price, b.initial_quantity,
                b.current_quantity, b.manufacture_date, b.expiry_date, b.is_active
           FROM product_batches b
           JOIN products p ON p.product_id = b.product_id
          WHERE b.invoice_id = $1
          ORDER BY b.batch_id ASC`,
        [id]
      );

      return { invoice, batches: batchesRes.rows };
    });

    res.json({
      data: {
        invoiceId: Number(data.invoice.invoice_id),
        supplierId: Number(data.invoice.supplier_id),
        supplierName: data.invoice.supplier_name,
        invoiceNumber: data.invoice.invoice_number,
        totalInvoiceAmount: toNum(data.invoice.total_invoice_amount),
        paidAmount: toNum(data.invoice.paid_amount),
        balanceDue: roundMoney(
          toNum(data.invoice.total_invoice_amount) - toNum(data.invoice.paid_amount)
        ),
        paymentStatus: data.invoice.payment_status,
        purchaseDate: data.invoice.purchase_date,
        notes: data.invoice.notes,
        createdByUserId: Number(data.invoice.created_by_user_id),
        createdAt: data.invoice.created_at,
        items: data.batches.map((b) => ({
          batchId: Number(b.batch_id),
          productId: Number(b.product_id),
          productName: b.product_name,
          barcode: b.barcode,
          unitOfMeasure: b.unit_of_measure,
          batchNumber: b.batch_number,
          purchasePrice: toNum(b.purchase_price),
          sellingPrice: toNum(b.selling_price),
          initialQuantity: toNum(b.initial_quantity),
          currentQuantity: toNum(b.current_quantity),
          lineTotalCost: roundMoney(toNum(b.purchase_price) * toNum(b.initial_quantity)),
          manufactureDate: b.manufacture_date,
          expiryDate: b.expiry_date,
          isActive: b.is_active,
        })),
      },
    });
  })
);

/**
 * Atomically records a supplier purchase invoice, inserts all product_batches,
 * and posts any unpaid credit balance to supplier_khata_ledger (trigger updates payable).
 */
purchasesRouter.post(
  '/',
  writeRateLimiter,
  validate({ body: createPurchaseInvoiceSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      supplierId: number;
      invoiceNumber: string;
      purchaseDate?: string;
      paidAmount: number;
      notes?: string | null;
      items: Array<{
        productId: number;
        batchNumber: string;
        purchasePrice: number;
        sellingPrice: number;
        quantity: number;
        manufactureDate?: string | null;
        expiryDate?: string | null;
      }>;
    };

    const totalInvoiceAmount = roundMoney(
      body.items.reduce((sum, item) => sum + roundMoney(item.purchasePrice * item.quantity), 0)
    );
    const paidAmount = roundMoney(body.paidAmount);

    if (paidAmount > totalInvoiceAmount) {
      throw new AppError(
        422,
        'INVALID_PAID_AMOUNT',
        `Paid amount (${paidAmount.toFixed(2)}) cannot exceed the invoice total (${totalInvoiceAmount.toFixed(2)}).`,
        { field: 'paidAmount' }
      );
    }

    const paymentStatus: 'CREDIT' | 'PARTIAL' | 'PAID' =
      paidAmount === 0 ? 'CREDIT' : paidAmount === totalInvoiceAmount ? 'PAID' : 'PARTIAL';
    const creditAmount = roundMoney(totalInvoiceAmount - paidAmount);
    const purchaseDate = body.purchaseDate ?? todayIsoDate();

    const created = await withTransaction('ADMIN', async (client) => {
      const invRes = await client.query(
        `INSERT INTO purchase_invoices
           (supplier_id, invoice_number, total_invoice_amount, paid_amount,
            payment_status, purchase_date, notes, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING invoice_id, supplier_id, invoice_number, total_invoice_amount,
                   paid_amount, payment_status, purchase_date, notes, created_by_user_id, created_at`,
        [
          body.supplierId,
          body.invoiceNumber,
          totalInvoiceAmount,
          paidAmount,
          paymentStatus,
          purchaseDate,
          body.notes ?? null,
          req.user!.userId,
        ]
      );
      const invoice = invRes.rows[0]!;

      const batches = [];
      for (const item of body.items) {
        const batchRes = await client.query(
          `INSERT INTO product_batches
             (invoice_id, product_id, batch_number, purchase_price, selling_price,
              initial_quantity, current_quantity, manufacture_date, expiry_date)
           VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8)
           RETURNING batch_id, product_id, batch_number, purchase_price, selling_price,
                     initial_quantity, current_quantity, manufacture_date, expiry_date, is_active`,
          [
            invoice.invoice_id,
            item.productId,
            item.batchNumber,
            item.purchasePrice,
            item.sellingPrice,
            item.quantity,
            item.manufactureDate ?? null,
            item.expiryDate ?? null,
          ]
        );
        batches.push(batchRes.rows[0]!);
      }

      let ledgerEntry = null;
      if (creditAmount > 0) {
        const ledgerRes = await client.query(
          `INSERT INTO supplier_khata_ledger
             (supplier_id, txn_type, amount, running_balance, invoice_ref_number,
              notes, created_by_user_id)
           VALUES ($1, 'STOCK_PURCHASE_CREDIT', $2, 0, $3, $4, $5)
           RETURNING ledger_id, amount, running_balance, created_at`,
          [
            body.supplierId,
            creditAmount,
            body.invoiceNumber,
            body.notes ?? `Credit balance for purchase invoice ${body.invoiceNumber}`,
            req.user!.userId,
          ]
        );
        ledgerEntry = ledgerRes.rows[0]!;
      }

      return { invoice, batches, ledgerEntry };
    });

    res.status(201).json({
      data: {
        invoiceId: Number(created.invoice.invoice_id),
        supplierId: Number(created.invoice.supplier_id),
        invoiceNumber: created.invoice.invoice_number,
        totalInvoiceAmount: toNum(created.invoice.total_invoice_amount),
        paidAmount: toNum(created.invoice.paid_amount),
        creditAmount,
        paymentStatus: created.invoice.payment_status,
        purchaseDate: created.invoice.purchase_date,
        notes: created.invoice.notes,
        createdAt: created.invoice.created_at,
        items: created.batches.map((b) => ({
          batchId: Number(b.batch_id),
          productId: Number(b.product_id),
          batchNumber: b.batch_number,
          purchasePrice: toNum(b.purchase_price),
          sellingPrice: toNum(b.selling_price),
          initialQuantity: toNum(b.initial_quantity),
          currentQuantity: toNum(b.current_quantity),
          manufactureDate: b.manufacture_date,
          expiryDate: b.expiry_date,
        })),
        supplierLedgerEntry: created.ledgerEntry
          ? {
              ledgerId: Number(created.ledgerEntry.ledger_id),
              amount: toNum(created.ledgerEntry.amount),
              runningBalance: toNum(created.ledgerEntry.running_balance),
              createdAt: created.ledgerEntry.created_at,
            }
          : null,
      },
    });
  })
);
