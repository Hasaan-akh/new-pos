import { Router } from 'express';
import { z } from 'zod';
import { withClient } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { writeRateLimiter } from '../middleware/security.ts';
import { AppError } from '../utils/errors.ts';
import { toNum } from '../utils/security.ts';
import {
  createProductSchema,
  expiringQuerySchema,
  idParamSchema,
  productListQuerySchema,
  updateProductSchema,
} from '../utils/validation.ts';

export const productsRouter = Router();

productsRouter.use(authenticate);

const PRODUCT_SORT_EXPRESSIONS = new Map<string, string>([
  ['name', 'p.product_name'],
  ['category', 'p.category_name'],
  ['stock', 'total_stock'],
  ['createdAt', 'p.product_id'],
]);

const barcodeParamSchema = z.object({
  barcode: z.string().trim().min(1).max(50),
});

/** Lists products with aggregate active stock & FIFO retail price (never leaks wholesale cost to CASHIER). */
productsRouter.get(
  '/',
  validate({ query: productListQuerySchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const { limit, offset, search, category, activeOnly, lowStockOnly, sortBy, sortDir } =
      req.query as unknown as {
        limit: number;
        offset: number;
        search?: string;
        category?: string;
        activeOnly?: boolean;
        lowStockOnly?: boolean;
        sortBy: string;
        sortDir: 'asc' | 'desc';
      };

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(p.product_name ILIKE $${params.length} OR p.barcode ILIKE $${params.length})`);
    }
    if (category) {
      params.push(category);
      conditions.push(`p.category_name = $${params.length}`);
    }
    if (activeOnly === true) {
      conditions.push('p.is_active = TRUE');
    } else if (activeOnly === false) {
      conditions.push('p.is_active = FALSE');
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const havingClause = lowStockOnly
      ? 'HAVING COALESCE(SUM(CASE WHEN b.is_active THEN b.current_quantity ELSE 0 END), 0) <= p.min_stock_threshold'
      : '';

    const sortExpr = PRODUCT_SORT_EXPRESSIONS.get(sortBy) ?? 'p.product_name';
    const orderDirection = sortDir === 'desc' ? 'DESC' : 'ASC';

    const result = await withClient(role, async (client) => {
      const baseFrom = `
        FROM products p
        LEFT JOIN product_batches b
          ON b.product_id = p.product_id
         AND b.is_active = TRUE
         AND b.current_quantity > 0
        ${whereClause}
      `;

      const selectQuery = `
        SELECT
          p.product_id,
          p.barcode,
          p.product_name,
          p.category_name,
          p.unit_of_measure,
          p.min_stock_threshold,
          p.is_active,
          COALESCE(SUM(b.current_quantity), 0) AS total_stock,
          COUNT(b.batch_id) AS active_batch_count,
          MIN(b.expiry_date) AS nearest_expiry,
          (
            SELECT b2.selling_price
              FROM product_batches b2
             WHERE b2.product_id = p.product_id
               AND b2.is_active = TRUE
               AND b2.current_quantity > 0
             ORDER BY b2.expiry_date ASC NULLS LAST, b2.batch_id ASC
             LIMIT 1
          ) AS fifo_selling_price
        ${baseFrom}
        GROUP BY p.product_id, p.barcode, p.product_name, p.category_name,
                 p.unit_of_measure, p.min_stock_threshold, p.is_active
        ${havingClause}
        ORDER BY ${sortExpr} ${orderDirection}, p.product_id ASC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `;

      const countQuery = `
        SELECT COUNT(*)::text AS cnt FROM (
          SELECT p.product_id
          ${baseFrom}
          GROUP BY p.product_id, p.min_stock_threshold
          ${havingClause}
        ) sub
      `;

      const [rowsRes, countRes] = await Promise.all([
        client.query(selectQuery, [...params, limit, offset]),
        client.query<{ cnt: string }>(countQuery, params),
      ]);

      return {
        rows: rowsRes.rows,
        total: Number(countRes.rows[0]?.cnt ?? '0'),
      };
    });

    res.json({
      data: result.rows.map((r) => {
        const totalStock = toNum(r.total_stock);
        const minStock = toNum(r.min_stock_threshold);
        return {
          productId: Number(r.product_id),
          barcode: r.barcode,
          productName: r.product_name,
          categoryName: r.category_name,
          unitOfMeasure: r.unit_of_measure,
          minStockThreshold: minStock,
          isActive: r.is_active,
          totalStock,
          activeBatchCount: Number(r.active_batch_count),
          isLowStock: totalStock <= minStock,
          nearestExpiry: r.nearest_expiry,
          sellingPrice: r.fifo_selling_price !== null ? toNum(r.fifo_selling_price) : null,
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

/** Distinct product categories for filter dropdowns. */
productsRouter.get(
  '/categories',
  asyncHandler(async (req, res) => {
    const categories = await withClient(req.user!.role, async (client) => {
      const result = await client.query<{ category_name: string }>(
        `SELECT DISTINCT category_name
           FROM products
          WHERE is_active = TRUE
          ORDER BY category_name ASC`
      );
      return result.rows.map((r) => r.category_name);
    });
    res.json({ data: categories });
  })
);

/** Low-stock alert list (active products at or below min_stock_threshold). */
productsRouter.get(
  '/low-stock',
  asyncHandler(async (req, res) => {
    const rows = await withClient(req.user!.role, async (client) => {
      const result = await client.query(
        `SELECT
           p.product_id,
           p.barcode,
           p.product_name,
           p.category_name,
           p.unit_of_measure,
           p.min_stock_threshold,
           COALESCE(SUM(b.current_quantity), 0) AS total_stock
         FROM products p
         LEFT JOIN product_batches b
           ON b.product_id = p.product_id
          AND b.is_active = TRUE
          AND b.current_quantity > 0
        WHERE p.is_active = TRUE
        GROUP BY p.product_id, p.barcode, p.product_name, p.category_name,
                 p.unit_of_measure, p.min_stock_threshold
       HAVING COALESCE(SUM(b.current_quantity), 0) <= p.min_stock_threshold
        ORDER BY (COALESCE(SUM(b.current_quantity), 0) - p.min_stock_threshold) ASC, p.product_name ASC`
      );
      return result.rows;
    });

    res.json({
      data: rows.map((r) => ({
        productId: Number(r.product_id),
        barcode: r.barcode,
        productName: r.product_name,
        categoryName: r.category_name,
        unitOfMeasure: r.unit_of_measure,
        minStockThreshold: toNum(r.min_stock_threshold),
        totalStock: toNum(r.total_stock),
        shortfall: toNum(r.min_stock_threshold) - toNum(r.total_stock),
      })),
    });
  })
);

/** Batches expiring soon (default next 30 days). Role-scoped columns hide purchase_price from CASHIER. */
productsRouter.get(
  '/expiring',
  validate({ query: expiringQuerySchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const isAdmin = role === 'ADMIN';
    const { days, includeExpired } = req.query as unknown as {
      days: number;
      includeExpired?: boolean;
    };

    const rows = await withClient(role, async (client) => {
      const expiryCondition = includeExpired
        ? 'b.expiry_date <= CURRENT_DATE + ($1::int)'
        : 'b.expiry_date >= CURRENT_DATE AND b.expiry_date <= CURRENT_DATE + ($1::int)';

      const selectCost = isAdmin ? 'b.purchase_price,' : '';
      const result = await client.query(
        `SELECT
           b.batch_id,
           b.product_id,
           p.product_name,
           p.barcode,
           p.unit_of_measure,
           b.batch_number,
           ${selectCost}
           b.selling_price,
           b.current_quantity,
           b.expiry_date,
           (b.expiry_date - CURRENT_DATE) AS days_until_expiry
         FROM product_batches b
         JOIN products p ON p.product_id = b.product_id
        WHERE b.is_active = TRUE
          AND b.current_quantity > 0
          AND b.expiry_date IS NOT NULL
          AND ${expiryCondition}
        ORDER BY b.expiry_date ASC, b.batch_id ASC`,
        [days]
      );
      return result.rows;
    });

    res.json({
      data: rows.map((r) => ({
        batchId: Number(r.batch_id),
        productId: Number(r.product_id),
        productName: r.product_name,
        barcode: r.barcode,
        unitOfMeasure: r.unit_of_measure,
        batchNumber: r.batch_number,
        ...(isAdmin ? { purchasePrice: toNum(r.purchase_price) } : {}),
        sellingPrice: toNum(r.selling_price),
        currentQuantity: toNum(r.current_quantity),
        expiryDate: r.expiry_date,
        daysUntilExpiry: Number(r.days_until_expiry),
      })),
    });
  })
);

/** Fast POS barcode lookup returning active FIFO-ordered batches (never leaks cost to CASHIER). */
productsRouter.get(
  '/barcode/:barcode',
  validate({ params: barcodeParamSchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const isAdmin = role === 'ADMIN';
    const { barcode } = req.params as unknown as { barcode: string };

    const data = await withClient(role, async (client) => {
      const productRes = await client.query(
        `SELECT product_id, barcode, product_name, category_name, unit_of_measure,
                min_stock_threshold, is_active
           FROM products
          WHERE barcode = $1`,
        [barcode]
      );
      const product = productRes.rows[0];
      if (!product) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', `No product found for barcode "${barcode}".`);
      }

      const costCol = isAdmin ? 'purchase_price,' : '';
      const batchesRes = await client.query(
        `SELECT batch_id, invoice_id, batch_number, ${costCol} selling_price,
                current_quantity, expiry_date, is_active
           FROM product_batches
          WHERE product_id = $1
            AND is_active = TRUE
            AND current_quantity > 0
          ORDER BY expiry_date ASC NULLS LAST, batch_id ASC`,
        [product.product_id]
      );

      return { product, batches: batchesRes.rows };
    });

    res.json({
      data: {
        productId: Number(data.product.product_id),
        barcode: data.product.barcode,
        productName: data.product.product_name,
        categoryName: data.product.category_name,
        unitOfMeasure: data.product.unit_of_measure,
        minStockThreshold: toNum(data.product.min_stock_threshold),
        isActive: data.product.is_active,
        totalAvailableStock: data.batches.reduce((sum, b) => sum + toNum(b.current_quantity), 0),
        batches: data.batches.map((b) => ({
          batchId: Number(b.batch_id),
          invoiceId: Number(b.invoice_id),
          batchNumber: b.batch_number,
          ...(isAdmin ? { purchasePrice: toNum(b.purchase_price) } : {}),
          sellingPrice: toNum(b.selling_price),
          currentQuantity: toNum(b.current_quantity),
          expiryDate: b.expiry_date,
        })),
      },
    });
  })
);

/** Product details + FIFO batches. CASHIER pool excludes purchase_price. */
productsRouter.get(
  '/:id',
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const isAdmin = role === 'ADMIN';
    const { id } = req.params as unknown as { id: number };

    const data = await withClient(role, async (client) => {
      const productRes = await client.query(
        `SELECT product_id, barcode, product_name, category_name, unit_of_measure,
                min_stock_threshold, is_active
           FROM products
          WHERE product_id = $1`,
        [id]
      );
      const product = productRes.rows[0];
      if (!product) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
      }

      const costCols = isAdmin ? 'purchase_price, initial_quantity, manufacture_date,' : '';
      const batchesRes = await client.query(
        `SELECT batch_id, invoice_id, batch_number, ${costCols} selling_price,
                current_quantity, expiry_date, is_active
           FROM product_batches
          WHERE product_id = $1
          ORDER BY expiry_date ASC NULLS LAST, batch_id ASC`,
        [id]
      );

      return { product, batches: batchesRes.rows };
    });

    const totalStock = data.batches
      .filter((b) => b.is_active)
      .reduce((sum, b) => sum + toNum(b.current_quantity), 0);

    res.json({
      data: {
        productId: Number(data.product.product_id),
        barcode: data.product.barcode,
        productName: data.product.product_name,
        categoryName: data.product.category_name,
        unitOfMeasure: data.product.unit_of_measure,
        minStockThreshold: toNum(data.product.min_stock_threshold),
        isActive: data.product.is_active,
        totalStock,
        batches: data.batches.map((b) => ({
          batchId: Number(b.batch_id),
          invoiceId: Number(b.invoice_id),
          batchNumber: b.batch_number,
          ...(isAdmin
            ? {
                purchasePrice: toNum(b.purchase_price),
                initialQuantity: toNum(b.initial_quantity),
                manufactureDate: b.manufacture_date,
              }
            : {}),
          sellingPrice: toNum(b.selling_price),
          currentQuantity: toNum(b.current_quantity),
          expiryDate: b.expiry_date,
          isActive: b.is_active,
        })),
      },
    });
  })
);

/** Create a product (ADMIN only). */
productsRouter.post(
  '/',
  requireRole('ADMIN'),
  writeRateLimiter,
  validate({ body: createProductSchema }),
  asyncHandler(async (req, res) => {
    const { barcode, productName, categoryName, unitOfMeasure, minStockThreshold } = req.body as {
      barcode?: string | null;
      productName: string;
      categoryName: string;
      unitOfMeasure: string;
      minStockThreshold: number;
    };

    const row = await withClient('ADMIN', async (client) => {
      const inserted = await client.query(
        `INSERT INTO products (barcode, product_name, category_name, unit_of_measure, min_stock_threshold)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING product_id, barcode, product_name, category_name, unit_of_measure,
                   min_stock_threshold, is_active, created_at, updated_at`,
        [barcode ?? null, productName, categoryName, unitOfMeasure, minStockThreshold]
      );
      return inserted.rows[0]!;
    });

    res.status(201).json({
      data: {
        productId: Number(row.product_id),
        barcode: row.barcode,
        productName: row.product_name,
        categoryName: row.category_name,
        unitOfMeasure: row.unit_of_measure,
        minStockThreshold: toNum(row.min_stock_threshold),
        isActive: row.is_active,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    });
  })
);

/** Update a product profile or deactivate it (ADMIN only). */
productsRouter.patch(
  '/:id',
  requireRole('ADMIN'),
  writeRateLimiter,
  validate({ params: idParamSchema, body: updateProductSchema }),
  asyncHandler(async (req, res) => {
    const { id } = req.params as unknown as { id: number };
    const body = req.body as {
      barcode?: string | null;
      productName?: string;
      categoryName?: string;
      unitOfMeasure?: string;
      minStockThreshold?: number;
      isActive?: boolean;
    };

    const sets: string[] = [];
    const values: unknown[] = [];

    if (body.barcode !== undefined) {
      values.push(body.barcode);
      sets.push(`barcode = $${values.length}`);
    }
    if (body.productName !== undefined) {
      values.push(body.productName);
      sets.push(`product_name = $${values.length}`);
    }
    if (body.categoryName !== undefined) {
      values.push(body.categoryName);
      sets.push(`category_name = $${values.length}`);
    }
    if (body.unitOfMeasure !== undefined) {
      values.push(body.unitOfMeasure);
      sets.push(`unit_of_measure = $${values.length}`);
    }
    if (body.minStockThreshold !== undefined) {
      values.push(body.minStockThreshold);
      sets.push(`min_stock_threshold = $${values.length}`);
    }
    if (body.isActive !== undefined) {
      values.push(body.isActive);
      sets.push(`is_active = $${values.length}`);
    }

    sets.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);

    const updated = await withClient('ADMIN', async (client) => {
      const result = await client.query(
        `UPDATE products
            SET ${sets.join(', ')}
          WHERE product_id = $${values.length}
          RETURNING product_id, barcode, product_name, category_name, unit_of_measure,
                    min_stock_threshold, is_active, created_at, updated_at`,
        values
      );
      return result.rows[0] ?? null;
    });

    if (!updated) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }

    res.json({
      data: {
        productId: Number(updated.product_id),
        barcode: updated.barcode,
        productName: updated.product_name,
        categoryName: updated.category_name,
        unitOfMeasure: updated.unit_of_measure,
        minStockThreshold: toNum(updated.min_stock_threshold),
        isActive: updated.is_active,
        createdAt: updated.created_at,
        updatedAt: updated.updated_at,
      },
    });
  })
);
