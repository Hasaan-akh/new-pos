import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.ts';
import { withClient, withTransaction } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { writeRateLimiter } from '../middleware/security.ts';
import { AppError } from '../utils/errors.ts';
import { generateInvoiceNumber, roundMoney, roundQty, toNum } from '../utils/security.ts';
import {
  createSaleSchema,
  idParamSchema,
  salesListQuerySchema,
} from '../utils/validation.ts';

export const salesRouter = Router();

salesRouter.use(authenticate);

const invoiceParamSchema = z.object({
  invoiceNumber: z.string().trim().min(1).max(100),
});

interface AllocatedLine {
  productId: number;
  batchId: number;
  batchNumber: string;
  quantity: number;
  unitSellingPrice: number;
  totalPrice: number;
}

salesRouter.get(
  '/',
  validate({ query: salesListQuerySchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const { limit, offset, customerId, paymentMode, fromDate, toDate, invoiceNumber } =
      req.query as unknown as {
        limit: number;
        offset: number;
        customerId?: number;
        paymentMode?: string;
        fromDate?: string;
        toDate?: string;
        invoiceNumber?: string;
      };

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (customerId) {
      params.push(customerId);
      conditions.push(`s.customer_id = $${params.length}`);
    }
    if (paymentMode) {
      params.push(paymentMode);
      conditions.push(`s.payment_mode = $${params.length}`);
    }
    if (fromDate) {
      params.push(fromDate);
      conditions.push(`s.created_at::date >= $${params.length}::date`);
    }
    if (toDate) {
      params.push(toDate);
      conditions.push(`s.created_at::date <= $${params.length}::date`);
    }
    if (invoiceNumber) {
      params.push(`%${invoiceNumber}%`);
      conditions.push(`s.invoice_number ILIKE $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await withClient(role, async (client) => {
      const [rowsRes, countRes] = await Promise.all([
        client.query(
          `SELECT
             s.transaction_id,
             s.invoice_number,
             s.customer_id,
             c.full_name AS customer_name,
             s.cashier_user_id,
             s.subtotal_amount,
             s.discount_amount,
             s.net_amount,
             s.cash_paid,
             s.khata_amount,
             s.payment_mode,
             s.created_at,
             COUNT(si.sale_item_id) AS item_count
           FROM sales_transactions s
           LEFT JOIN customers c ON c.customer_id = s.customer_id
           LEFT JOIN sale_items si ON si.transaction_id = s.transaction_id
           ${whereClause}
           GROUP BY s.transaction_id, c.full_name
           ORDER BY s.created_at DESC, s.transaction_id DESC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM sales_transactions s ${whereClause}`,
          params
        ),
      ]);
      return { rows: rowsRes.rows, total: Number(countRes.rows[0]?.cnt ?? '0') };
    });

    res.json({
      data: result.rows.map((s) => ({
        transactionId: Number(s.transaction_id),
        invoiceNumber: s.invoice_number,
        customerId: s.customer_id !== null ? Number(s.customer_id) : null,
        customerName: s.customer_name ?? 'Walk-in Customer',
        cashierUserId: Number(s.cashier_user_id),
        subtotalAmount: toNum(s.subtotal_amount),
        discountAmount: toNum(s.discount_amount),
        netAmount: toNum(s.net_amount),
        cashPaid: toNum(s.cash_paid),
        khataAmount: toNum(s.khata_amount),
        paymentMode: s.payment_mode,
        itemCount: Number(s.item_count),
        createdAt: s.created_at,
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

async function fetchSaleDetail(role: 'ADMIN' | 'CASHIER', whereSql: string, value: unknown) {
  const isAdmin = role === 'ADMIN';
  return withClient(role, async (client) => {
    const saleRes = await client.query(
      `SELECT s.transaction_id, s.invoice_number, s.customer_id,
              c.full_name AS customer_name, c.phone_number AS customer_phone,
              s.cashier_user_id, s.subtotal_amount, s.discount_amount,
              s.net_amount, s.cash_paid, s.khata_amount, s.payment_mode, s.created_at
         FROM sales_transactions s
         LEFT JOIN customers c ON c.customer_id = s.customer_id
        WHERE ${whereSql}`,
      [value]
    );
    const sale = saleRes.rows[0];
    if (!sale) {
      throw new AppError(404, 'SALE_NOT_FOUND', 'Sales invoice not found.');
    }

    // Never select unit_purchase_price when connected as role_cashier
    const costCol = isAdmin ? 'si.unit_purchase_price,' : '';
    const itemsRes = await client.query(
      `SELECT si.sale_item_id, si.product_id, p.product_name, p.barcode, p.unit_of_measure,
              si.batch_id, b.batch_number, si.quantity_sold,
              si.unit_selling_price, ${costCol} si.total_price
         FROM sale_items si
         JOIN products p ON p.product_id = si.product_id
         JOIN product_batches b ON b.batch_id = si.batch_id
        WHERE si.transaction_id = $1
        ORDER BY si.sale_item_id ASC`,
      [sale.transaction_id]
    );

    const items = itemsRes.rows.map((i) => {
      const qty = toNum(i.quantity_sold);
      const sell = toNum(i.unit_selling_price);
      const cost = isAdmin ? toNum(i.unit_purchase_price) : 0;
      return {
        saleItemId: Number(i.sale_item_id),
        productId: Number(i.product_id),
        productName: i.product_name,
        barcode: i.barcode,
        unitOfMeasure: i.unit_of_measure,
        batchId: Number(i.batch_id),
        batchNumber: i.batch_number,
        quantitySold: qty,
        unitSellingPrice: sell,
        ...(isAdmin
          ? {
              unitPurchasePrice: cost,
              lineProfit: roundMoney((sell - cost) * qty),
            }
          : {}),
        totalPrice: toNum(i.total_price),
      };
    });

    const totalCost = isAdmin
      ? roundMoney(items.reduce((sum, i) => sum + (i.unitPurchasePrice ?? 0) * i.quantitySold, 0))
      : undefined;

    return {
      transactionId: Number(sale.transaction_id),
      invoiceNumber: sale.invoice_number,
      customerId: sale.customer_id !== null ? Number(sale.customer_id) : null,
      customerName: sale.customer_name ?? 'Walk-in Customer',
      customerPhone: sale.customer_phone ?? null,
      cashierUserId: Number(sale.cashier_user_id),
      subtotalAmount: toNum(sale.subtotal_amount),
      discountAmount: toNum(sale.discount_amount),
      netAmount: toNum(sale.net_amount),
      cashPaid: toNum(sale.cash_paid),
      khataAmount: toNum(sale.khata_amount),
      paymentMode: sale.payment_mode,
      ...(isAdmin
        ? {
            totalCost,
            grossProfit: roundMoney(toNum(sale.net_amount) - (totalCost ?? 0)),
          }
        : {}),
      createdAt: sale.created_at,
      items,
    };
  });
}

salesRouter.get(
  '/invoice/:invoiceNumber',
  validate({ params: invoiceParamSchema }),
  asyncHandler(async (req, res) => {
    const { invoiceNumber } = req.params as unknown as { invoiceNumber: string };
    const detail = await fetchSaleDetail(req.user!.role, 's.invoice_number = $1', invoiceNumber);
    res.json({ data: detail });
  })
);

salesRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const detail = await fetchSaleDetail(req.user!.role, 's.transaction_id = $1', id);
    res.json({ data: detail });
  })
);

/**
 * Atomic POS checkout:
 * - Allocates FIFO batches automatically if batchId is omitted.
 * - Uses authoritative product_batches.selling_price from the DB (ADMIN may override).
 * - Inserts sales_transactions + sale_items (DB trigger deducts stock & stamps wholesale cost).
 * - Inserts SALE_CREDIT into customer_khata_ledger if khataAmount > 0 (DB trigger enforces credit limit).
 */
salesRouter.post(
  '/',
  writeRateLimiter,
  validate({ body: createSaleSchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const isAdmin = role === 'ADMIN';
    const body = req.body as {
      customerId?: number | null;
      invoiceNumber?: string;
      items: Array<{
        productId: number;
        batchId?: number;
        quantity: number;
        unitSellingPrice?: number;
      }>;
      discountAmount: number;
      paymentMode: 'CASH' | 'KHATA' | 'SPLIT';
      cashPaid?: number;
      khataAmount?: number;
    };

    if (!isAdmin && body.items.some((i) => i.unitSellingPrice !== undefined)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only an ADMIN may override unit selling prices at checkout.'
      );
    }

    const invoiceNumber = body.invoiceNumber ?? generateInvoiceNumber('INV');

    const checkoutResult = await withTransaction(role, async (client) => {
      const allocatedLines: AllocatedLine[] = [];
      // Track already allocated quantities per batch within the same cart
      const reservedByBatch = new Map<number, number>();

      for (const reqItem of body.items) {
        if (reqItem.batchId !== undefined) {
          const bRes = await client.query<{
            batch_id: string;
            batch_number: string;
            selling_price: string;
            current_quantity: string;
            is_active: boolean;
          }>(
            `SELECT batch_id, batch_number, selling_price, current_quantity, is_active
               FROM product_batches
              WHERE batch_id = $1 AND product_id = $2`,
            [reqItem.batchId, reqItem.productId]
          );
          const batch = bRes.rows[0];
          if (!batch) {
            throw new AppError(
              400,
              'INVALID_BATCH',
              `Batch ${reqItem.batchId} does not belong to product ${reqItem.productId}.`
            );
          }
          if (!batch.is_active) {
            throw new AppError(422, 'BATCH_INACTIVE', `Batch ${batch.batch_number} is inactive.`);
          }
          const already = reservedByBatch.get(reqItem.batchId) ?? 0;
          const avail = roundQty(toNum(batch.current_quantity) - already);
          if (avail < reqItem.quantity) {
            throw new AppError(
              422,
              'INSUFFICIENT_STOCK',
              `Insufficient stock in batch ${batch.batch_number}: available ${avail}, requested ${reqItem.quantity}.`
            );
          }
          reservedByBatch.set(reqItem.batchId, roundQty(already + reqItem.quantity));
          const unitPrice =
            isAdmin && reqItem.unitSellingPrice !== undefined
              ? reqItem.unitSellingPrice
              : toNum(batch.selling_price);
          allocatedLines.push({
            productId: reqItem.productId,
            batchId: Number(batch.batch_id),
            batchNumber: batch.batch_number,
            quantity: reqItem.quantity,
            unitSellingPrice: unitPrice,
            totalPrice: roundMoney(unitPrice * reqItem.quantity),
          });
        } else {
          // Automatic FIFO batch allocation (earliest expiry date first)
          const bRes = await client.query<{
            batch_id: string;
            batch_number: string;
            selling_price: string;
            current_quantity: string;
          }>(
            `SELECT batch_id, batch_number, selling_price, current_quantity
               FROM product_batches
              WHERE product_id = $1
                AND is_active = TRUE
                AND current_quantity > 0
              ORDER BY expiry_date ASC NULLS LAST, batch_id ASC`,
            [reqItem.productId]
          );

          let remaining = reqItem.quantity;
          for (const batch of bRes.rows) {
            if (remaining <= 0) break;
            const bId = Number(batch.batch_id);
            const already = reservedByBatch.get(bId) ?? 0;
            const avail = roundQty(toNum(batch.current_quantity) - already);
            if (avail <= 0) continue;

            const take = roundQty(Math.min(remaining, avail));
            reservedByBatch.set(bId, roundQty(already + take));
            remaining = roundQty(remaining - take);

            const unitPrice =
              isAdmin && reqItem.unitSellingPrice !== undefined
                ? reqItem.unitSellingPrice
                : toNum(batch.selling_price);
            allocatedLines.push({
              productId: reqItem.productId,
              batchId: bId,
              batchNumber: batch.batch_number,
              quantity: take,
              unitSellingPrice: unitPrice,
              totalPrice: roundMoney(unitPrice * take),
            });
          }

          if (remaining > 0) {
            throw new AppError(
              422,
              'INSUFFICIENT_STOCK',
              `Insufficient available stock for product ${reqItem.productId}. Short by ${remaining}.`
            );
          }
        }
      }

      const subtotalAmount = roundMoney(
        allocatedLines.reduce((sum, line) => sum + line.totalPrice, 0)
      );
      const discountAmount = roundMoney(body.discountAmount);

      if (discountAmount > subtotalAmount) {
        throw new AppError(
          422,
          'INVALID_DISCOUNT',
          `Discount (${discountAmount.toFixed(2)}) cannot exceed subtotal (${subtotalAmount.toFixed(2)}).`,
          { field: 'discountAmount' }
        );
      }

      if (!isAdmin && subtotalAmount > 0) {
        const discountPct = (discountAmount / subtotalAmount) * 100;
        if (discountPct > env.maxCashierDiscountPercent) {
          throw new AppError(
            403,
            'DISCOUNT_LIMIT_EXCEEDED',
            `Cashier discounts are limited to ${env.maxCashierDiscountPercent}% of the subtotal.`,
            { field: 'discountAmount' }
          );
        }
      }

      const netAmount = roundMoney(subtotalAmount - discountAmount);

      let cashPaid: number;
      let khataAmount: number;
      if (body.paymentMode === 'CASH') {
        cashPaid = body.cashPaid ?? netAmount;
        khataAmount = body.khataAmount ?? 0;
      } else if (body.paymentMode === 'KHATA') {
        cashPaid = body.cashPaid ?? 0;
        khataAmount = body.khataAmount ?? netAmount;
      } else {
        cashPaid = body.cashPaid ?? 0;
        khataAmount = body.khataAmount ?? roundMoney(netAmount - cashPaid);
      }

      cashPaid = roundMoney(cashPaid);
      khataAmount = roundMoney(khataAmount);

      if (roundMoney(cashPaid + khataAmount) !== netAmount) {
        throw new AppError(
          422,
          'PAYMENT_MISMATCH',
          `cashPaid (${cashPaid.toFixed(2)}) + khataAmount (${khataAmount.toFixed(2)}) must equal netAmount (${netAmount.toFixed(2)}).`
        );
      }

      if (body.paymentMode === 'CASH' && khataAmount > 0) {
        throw new AppError(422, 'INVALID_PAYMENT_MODE', 'CASH sales cannot include a khataAmount.');
      }
      if (body.paymentMode === 'KHATA' && cashPaid > 0) {
        throw new AppError(422, 'INVALID_PAYMENT_MODE', 'KHATA sales cannot include cashPaid. Use SPLIT instead.');
      }
      if (khataAmount > 0 && !body.customerId) {
        throw new AppError(
          400,
          'CUSTOMER_REQUIRED',
          'A customerId is required when recording a KHATA or SPLIT credit sale.',
          { field: 'customerId' }
        );
      }

      // Insert sales header
      const saleRes = await client.query<{
        transaction_id: string;
        invoice_number: string;
        customer_id: string | null;
        cashier_user_id: string;
        subtotal_amount: string;
        discount_amount: string;
        net_amount: string;
        cash_paid: string;
        khata_amount: string;
        payment_mode: string;
        created_at: string;
      }>(
        `INSERT INTO sales_transactions
           (invoice_number, customer_id, cashier_user_id, subtotal_amount, discount_amount,
            net_amount, cash_paid, khata_amount, payment_mode)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING transaction_id, invoice_number, customer_id, cashier_user_id,
                   subtotal_amount, discount_amount, net_amount, cash_paid,
                   khata_amount, payment_mode, created_at`,
        [
          invoiceNumber,
          body.customerId ?? null,
          req.user!.userId,
          subtotalAmount,
          discountAmount,
          netAmount,
          cashPaid,
          khataAmount,
          body.paymentMode,
        ]
      );
      const sale = saleRes.rows[0]!;

      // Insert sale_items — DB trigger trg_sale_items_before_insert deducts batch stock
      // and stamps unit_purchase_price automatically. Never touch product_batches here.
      const insertedItems = [];
      for (const line of allocatedLines) {
        const itemRes = await client.query(
          `INSERT INTO sale_items
             (transaction_id, product_id, batch_id, quantity_sold, unit_selling_price, total_price)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING sale_item_id, product_id, batch_id, quantity_sold, unit_selling_price, total_price`,
          [
            sale.transaction_id,
            line.productId,
            line.batchId,
            line.quantity,
            line.unitSellingPrice,
            line.totalPrice,
          ]
        );
        insertedItems.push({
          ...itemRes.rows[0]!,
          batch_number: line.batchNumber,
        });
      }

      // Post customer khata debit — DB trigger enforces credit limit and updates balance.
      let newCustomerBalance: number | null = null;
      if (khataAmount > 0 && body.customerId) {
        const ledgerRes = await client.query<{ running_balance: string }>(
          `INSERT INTO customer_khata_ledger
             (customer_id, txn_type, amount, running_balance, sale_invoice_id,
              notes, created_by_user_id)
           VALUES ($1, 'SALE_CREDIT', $2, 0, $3, $4, $5)
           RETURNING running_balance`,
          [
            body.customerId,
            khataAmount,
            sale.transaction_id,
            `Credit sale invoice ${invoiceNumber}`,
            req.user!.userId,
          ]
        );
        newCustomerBalance = toNum(ledgerRes.rows[0]!.running_balance);
      }

      return { sale, insertedItems, newCustomerBalance };
    });

    res.status(201).json({
      data: {
        transactionId: Number(checkoutResult.sale.transaction_id),
        invoiceNumber: checkoutResult.sale.invoice_number,
        customerId:
          checkoutResult.sale.customer_id !== null
            ? Number(checkoutResult.sale.customer_id)
            : null,
        cashierUserId: Number(checkoutResult.sale.cashier_user_id),
        subtotalAmount: toNum(checkoutResult.sale.subtotal_amount),
        discountAmount: toNum(checkoutResult.sale.discount_amount),
        netAmount: toNum(checkoutResult.sale.net_amount),
        cashPaid: toNum(checkoutResult.sale.cash_paid),
        khataAmount: toNum(checkoutResult.sale.khata_amount),
        paymentMode: checkoutResult.sale.payment_mode,
        customerRunningBalance: checkoutResult.newCustomerBalance,
        createdAt: checkoutResult.sale.created_at,
        items: checkoutResult.insertedItems.map((i) => ({
          saleItemId: Number(i.sale_item_id),
          productId: Number(i.product_id),
          batchId: Number(i.batch_id),
          batchNumber: i.batch_number,
          quantitySold: toNum(i.quantity_sold),
          unitSellingPrice: toNum(i.unit_selling_price),
          totalPrice: toNum(i.total_price),
        })),
      },
    });
  })
);

/**
 * Deletes/voids a sale (ADMIN only).
 * Trigger trg_sale_items_after_delete automatically restores batch stock.
 * If the sale posted a SALE_CREDIT to customer_khata_ledger, we insert an offsetting
 * SALE_RETURN entry first so the customer's running balance stays accurate.
 */
salesRouter.delete(
  '/:id',
  requireRole('ADMIN'),
  writeRateLimiter,
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };

    const voided = await withTransaction('ADMIN', async (client) => {
      const saleRes = await client.query<{
        transaction_id: string;
        invoice_number: string;
        customer_id: string | null;
        khata_amount: string;
      }>(
        `SELECT transaction_id, invoice_number, customer_id, khata_amount
           FROM sales_transactions
          WHERE transaction_id = $1
            FOR UPDATE`,
        [id]
      );
      const sale = saleRes.rows[0];
      if (!sale) {
        throw new AppError(404, 'SALE_NOT_FOUND', 'Sales invoice not found.');
      }

      const khataCredit = toNum(sale.khata_amount);
      if (sale.customer_id && khataCredit > 0) {
        await client.query(
          `INSERT INTO customer_khata_ledger
             (customer_id, txn_type, amount, running_balance, sale_invoice_id,
              notes, created_by_user_id)
           VALUES ($1, 'SALE_RETURN', $2, 0, NULL, $3, $4)`,
          [
            sale.customer_id,
            khataCredit,
            `Offset for voided invoice ${sale.invoice_number}`,
            req.user!.userId,
          ]
        );
      }

      await client.query('DELETE FROM sales_transactions WHERE transaction_id = $1', [id]);
      return sale;
    });

    res.json({
      data: {
        message: `Invoice ${voided.invoice_number} voided and stock restored.`,
        transactionId: Number(voided.transaction_id),
        invoiceNumber: voided.invoice_number,
        khataReversalAmount: toNum(voided.khata_amount),
      },
    });
  })
);
