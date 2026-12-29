import { Router } from 'express';
import { withClient, withTransaction } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { writeRateLimiter } from '../middleware/security.ts';
import { AppError } from '../utils/errors.ts';
import { roundMoney, toNum } from '../utils/security.ts';
import {
  adjustmentListQuerySchema,
  batchListQuerySchema,
  createStockAdjustmentSchema,
  idParamSchema,
  updateBatchSchema,
} from '../utils/validation.ts';

export const inventoryRouter = Router();

// Enforced both in Express middleware and via the role_admin PostgreSQL pool
inventoryRouter.use(authenticate, requireRole('ADMIN'));

inventoryRouter.get(
  '/batches',
  validate({ query: batchListQuerySchema }),
  asyncHandler(async (req, res) => {
    const { limit, offset, productId, invoiceId, activeOnly, inStockOnly, expiringBefore } =
      req.query as unknown as {
        limit: number;
        offset: number;
        productId?: number;
        invoiceId?: number;
        activeOnly?: boolean;
        inStockOnly?: boolean;
        expiringBefore?: string;
      };

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (productId) {
      params.push(productId);
      conditions.push(`b.product_id = $${params.length}`);
    }
    if (invoiceId) {
      params.push(invoiceId);
      conditions.push(`b.invoice_id = $${params.length}`);
    }
    if (activeOnly === true) {
      conditions.push('b.is_active = TRUE');
    } else if (activeOnly === false) {
      conditions.push('b.is_active = FALSE');
    }
    if (inStockOnly) {
      conditions.push('b.current_quantity > 0');
    }
    if (expiringBefore) {
      params.push(expiringBefore);
      conditions.push(`(b.expiry_date IS NOT NULL AND b.expiry_date <= $${params.length})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await withClient('ADMIN', async (client) => {
      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT
             b.batch_id,
             b.invoice_id,
             i.invoice_number,
             b.product_id,
             p.product_name,
             p.barcode,
             p.unit_of_measure,
             b.batch_number,
             b.purchase_price,
             b.selling_price,
             b.initial_quantity,
             b.current_quantity,
             b.manufacture_date,
             b.expiry_date,
             b.is_active,
             b.created_at
           FROM product_batches b
           JOIN products p ON p.product_id = b.product_id
           JOIN purchase_invoices i ON i.invoice_id = b.invoice_id
           ${whereClause}
           ORDER BY b.expiry_date ASC NULLS LAST, b.batch_id DESC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM product_batches b ${whereClause}`,
          params
        ),
      ]);
      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map((b) => ({
        batchId: Number(b.batch_id),
        invoiceId: Number(b.invoice_id),
        invoiceNumber: b.invoice_number,
        productId: Number(b.product_id),
        productName: b.product_name,
        barcode: b.barcode,
        unitOfMeasure: b.unit_of_measure,
        batchNumber: b.batch_number,
        purchasePrice: toNum(b.purchase_price),
        sellingPrice: toNum(b.selling_price),
        initialQuantity: toNum(b.initial_quantity),
        currentQuantity: toNum(b.current_quantity),
        manufactureDate: b.manufacture_date,
        expiryDate: b.expiry_date,
        isActive: b.is_active,
        createdAt: b.created_at,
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
 * Updates batch selling price, active flag, or dates.
 * Stock quantity cannot be edited here — use POST /api/inventory/adjustments for auditability.
 */
inventoryRouter.patch(
  '/batches/:id',
  writeRateLimiter,
  validate({ params: idParamSchema, body: updateBatchSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const body = req.body as {
      sellingPrice?: number;
      isActive?: boolean;
      manufactureDate?: string | null;
      expiryDate?: string | null;
    };

    const sets: string[] = [];
    const values: unknown[] = [];

    if (body.sellingPrice !== undefined) {
      values.push(body.sellingPrice);
      sets.push(`selling_price = $${values.length}`);
    }
    if (body.isActive !== undefined) {
      values.push(body.isActive);
      sets.push(`is_active = $${values.length}`);
    }
    if (body.manufactureDate !== undefined) {
      values.push(body.manufactureDate);
      sets.push(`manufacture_date = $${values.length}`);
    }
    if (body.expiryDate !== undefined) {
      values.push(body.expiryDate);
      sets.push(`expiry_date = $${values.length}`);
    }

    values.push(id);

    const updated = await withClient('ADMIN', async (client) => {
      const result = await client.query(
        `UPDATE product_batches
            SET ${sets.join(', ')}
          WHERE batch_id = $${values.length}
          RETURNING batch_id, invoice_id, product_id, batch_number, purchase_price,
                    selling_price, initial_quantity, current_quantity, manufacture_date,
                    expiry_date, is_active, created_at`,
        values
      );
      return result.rows[0] ?? null;
    });

    if (!updated) {
      throw new AppError(404, 'BATCH_NOT_FOUND', 'Product batch not found.');
    }

    res.json({
      data: {
        batchId: Number(updated.batch_id),
        invoiceId: Number(updated.invoice_id),
        productId: Number(updated.product_id),
        batchNumber: updated.batch_number,
        purchasePrice: toNum(updated.purchase_price),
        sellingPrice: toNum(updated.selling_price),
        initialQuantity: toNum(updated.initial_quantity),
        currentQuantity: toNum(updated.current_quantity),
        manufactureDate: updated.manufacture_date,
        expiryDate: updated.expiry_date,
        isActive: updated.is_active,
        createdAt: updated.created_at,
      },
    });
  })
);

inventoryRouter.get(
  '/adjustments',
  validate({ query: adjustmentListQuerySchema }),
  asyncHandler(async (req, res) => {
    const { limit, offset, productId, batchId, adjustmentType } = req.query as unknown as {
      limit: number;
      offset: number;
      productId?: number;
      batchId?: number;
      adjustmentType?: string;
    };

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (productId) {
      params.push(productId);
      conditions.push(`a.product_id = $${params.length}`);
    }
    if (batchId) {
      params.push(batchId);
      conditions.push(`a.batch_id = $${params.length}`);
    }
    if (adjustmentType) {
      params.push(adjustmentType);
      conditions.push(`a.adjustment_type = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await withClient('ADMIN', async (client) => {
      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT
             a.adjustment_id,
             a.batch_id,
             b.batch_number,
             a.product_id,
             p.product_name,
             a.adjustment_type,
             a.quantity_change,
             a.quantity_before,
             a.quantity_after,
             a.reason,
             a.supplier_ledger_id,
             a.created_by_user_id,
             a.created_at
           FROM stock_adjustments a
           JOIN product_batches b ON b.batch_id = a.batch_id
           JOIN products p ON p.product_id = a.product_id
           ${whereClause}
           ORDER BY a.created_at DESC, a.adjustment_id DESC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM stock_adjustments a ${whereClause}`,
          params
        ),
      ]);
      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map((a) => ({
        adjustmentId: Number(a.adjustment_id),
        batchId: Number(a.batch_id),
        batchNumber: a.batch_number,
        productId: Number(a.product_id),
        productName: a.product_name,
        adjustmentType: a.adjustment_type,
        quantityChange: toNum(a.quantity_change),
        quantityBefore: toNum(a.quantity_before),
        quantityAfter: toNum(a.quantity_after),
        reason: a.reason,
        supplierLedgerId: a.supplier_ledger_id !== null ? Number(a.supplier_ledger_id) : null,
        createdByUserId: Number(a.created_by_user_id),
        createdAt: a.created_at,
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
 * Records an append-only stock_adjustments entry (damage, expiry, shrinkage, count fix, return).
 * Database trigger trg_stock_adjustments_before_insert atomically updates product_batches.current_quantity
 * and stamps quantity_before and quantity_after.
 */
inventoryRouter.post(
  '/adjustments',
  writeRateLimiter,
  validate({ body: createStockAdjustmentSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      batchId: number;
      productId: number;
      adjustmentType:
        | 'DAMAGE'
        | 'EXPIRED'
        | 'SHRINKAGE'
        | 'COUNT_INCREASE'
        | 'COUNT_DECREASE'
        | 'PURCHASE_RETURN';
      quantityChange: number;
      reason: string;
      createSupplierReturnEntry: boolean;
      returnAmount?: number;
      invoiceRefNumber?: string | null;
    };

    const result = await withTransaction('ADMIN', async (client) => {
      let supplierLedgerId: number | null = null;

      if (body.createSupplierReturnEntry && body.adjustmentType === 'PURCHASE_RETURN') {
        const batchInfoRes = await client.query<{
          supplier_id: string;
          invoice_number: string;
          purchase_price: string;
        }>(
          `SELECT i.supplier_id, i.invoice_number, b.purchase_price
             FROM product_batches b
             JOIN purchase_invoices i ON i.invoice_id = b.invoice_id
            WHERE b.batch_id = $1 AND b.product_id = $2`,
          [body.batchId, body.productId]
        );
        const batchInfo = batchInfoRes.rows[0];
        if (!batchInfo) {
          throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch not found for the specified product.');
        }

        const ledgerAmount =
          body.returnAmount ??
          roundMoney(Math.abs(body.quantityChange) * toNum(batchInfo.purchase_price));
        const invoiceRef = body.invoiceRefNumber ?? batchInfo.invoice_number;

        const ledgerRes = await client.query<{ ledger_id: string }>(
          `INSERT INTO supplier_khata_ledger
             (supplier_id, txn_type, amount, running_balance, invoice_ref_number,
              notes, created_by_user_id)
           VALUES ($1, 'PURCHASE_RETURN', $2, 0, $3, $4, $5)
           RETURNING ledger_id`,
          [
            batchInfo.supplier_id,
            ledgerAmount,
            invoiceRef,
            `Purchase return: ${body.reason}`,
            req.user!.userId,
          ]
        );
        supplierLedgerId = Number(ledgerRes.rows[0]!.ledger_id);
      }

      const adjRes = await client.query(
        `INSERT INTO stock_adjustments
           (batch_id, product_id, adjustment_type, quantity_change, quantity_before,
            quantity_after, reason, supplier_ledger_id, created_by_user_id)
         VALUES ($1, $2, $3, $4, 0, 0, $5, $6, $7)
         RETURNING adjustment_id, batch_id, product_id, adjustment_type, quantity_change,
                   quantity_before, quantity_after, reason, supplier_ledger_id,
                   created_by_user_id, created_at`,
        [
          body.batchId,
          body.productId,
          body.adjustmentType,
          body.quantityChange,
          body.reason,
          supplierLedgerId,
          req.user!.userId,
        ]
      );

      return adjRes.rows[0]!;
    });

    res.status(201).json({
      data: {
        adjustmentId: Number(result.adjustment_id),
        batchId: Number(result.batch_id),
        productId: Number(result.product_id),
        adjustmentType: result.adjustment_type,
        quantityChange: toNum(result.quantity_change),
        quantityBefore: toNum(result.quantity_before),
        quantityAfter: toNum(result.quantity_after),
        reason: result.reason,
        supplierLedgerId:
          result.supplier_ledger_id !== null ? Number(result.supplier_ledger_id) : null,
        createdByUserId: Number(result.created_by_user_id),
        createdAt: result.created_at,
      },
    });
  })
);
