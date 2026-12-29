import { Router } from 'express';
import { z } from 'zod';
import { withClient } from '../db/pool.ts';
import { authenticate, requireRole } from '../middleware/auth.ts';
import { asyncHandler, validate } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';
import { csvCell, roundMoney, todayIsoDate, toNum } from '../utils/security.ts';
import { dateRangeQuerySchema, topProductsQuerySchema } from '../utils/validation.ts';

export const reportsRouter = Router();

// Enforced both in Express middleware and via the role_admin PostgreSQL pool
reportsRouter.use(authenticate, requireRole('ADMIN'));

const exportDatasetParamSchema = z.object({
  dataset: z.enum(['sales', 'products', 'customers', 'suppliers', 'expenses', 'daily-ledger']),
});

/** Executive KPI dashboard summary for the store owner. */
reportsRouter.get(
  '/dashboard',
  validate({ query: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }) }),
  asyncHandler(async (req, res) => {
    const { date } = req.query as unknown as { date?: string };
    const targetDate = date ?? todayIsoDate();

    const data = await withClient('ADMIN', async (client) => {
      const [
        salesRes,
        profitRes,
        expensesRes,
        receivablesRes,
        payablesRes,
        lowStockRes,
        expiringRes,
        registerRes,
      ] = await Promise.all([
        client.query(
          `SELECT
             COUNT(*)::int AS sale_count,
             COALESCE(SUM(net_amount), 0) AS total_revenue,
             COALESCE(SUM(cash_paid), 0) AS total_cash_sales,
             COALESCE(SUM(khata_amount), 0) AS total_khata_sales,
             COALESCE(SUM(discount_amount), 0) AS total_discounts
           FROM sales_transactions
          WHERE created_at::date = $1::date`,
          [targetDate]
        ),
        client.query(
          `SELECT COALESCE(SUM((si.unit_selling_price - si.unit_purchase_price) * si.quantity_sold), 0) AS gross_profit,
                  COALESCE(SUM(si.unit_purchase_price * si.quantity_sold), 0) AS cogs
             FROM sale_items si
             JOIN sales_transactions s ON s.transaction_id = si.transaction_id
            WHERE s.created_at::date = $1::date`,
          [targetDate]
        ),
        client.query(
          `SELECT COALESCE(SUM(amount), 0) AS total_expenses
             FROM daily_shop_expenses
            WHERE expense_date = $1::date`,
          [targetDate]
        ),
        client.query(
          `SELECT COUNT(*)::int AS customer_count,
                  COALESCE(SUM(CASE WHEN current_balance > 0 THEN current_balance ELSE 0 END), 0) AS total_receivable
             FROM customers
            WHERE is_active = TRUE`
        ),
        client.query(
          `SELECT COUNT(*)::int AS supplier_count,
                  COALESCE(SUM(CASE WHEN current_payable > 0 THEN current_payable ELSE 0 END), 0) AS total_payable
             FROM suppliers
            WHERE is_active = TRUE`
        ),
        client.query(
          `SELECT COUNT(*)::int AS low_stock_count FROM (
             SELECT p.product_id
               FROM products p
               LEFT JOIN product_batches b
                 ON b.product_id = p.product_id AND b.is_active = TRUE AND b.current_quantity > 0
              WHERE p.is_active = TRUE
              GROUP BY p.product_id, p.min_stock_threshold
             HAVING COALESCE(SUM(b.current_quantity), 0) <= p.min_stock_threshold
           ) sub`
        ),
        client.query(
          `SELECT COUNT(*)::int AS expiring_soon_count
             FROM product_batches
            WHERE is_active = TRUE
              AND current_quantity > 0
              AND expiry_date IS NOT NULL
              AND expiry_date <= CURRENT_DATE + 30`
        ),
        client.query(
          'SELECT status, opening_balance, expected_closing_balance FROM daily_cash_register WHERE register_date = $1::date',
          [targetDate]
        ),
      ]);

      return {
        sales: salesRes.rows[0]!,
        profit: profitRes.rows[0]!,
        expenses: expensesRes.rows[0]!,
        receivables: receivablesRes.rows[0]!,
        payables: payablesRes.rows[0]!,
        lowStock: lowStockRes.rows[0]!,
        expiring: expiringRes.rows[0]!,
        register: registerRes.rows[0] ?? null,
      };
    });

    const totalRevenue = toNum(data.sales.total_revenue);
    const totalDiscounts = toNum(data.sales.total_discounts);
    const cogs = toNum(data.profit.cogs);
    const grossProfit = roundMoney(totalRevenue - cogs);
    const totalExpenses = toNum(data.expenses.total_expenses);

    res.json({
      data: {
        date: targetDate,
        sales: {
          count: Number(data.sales.sale_count),
          totalRevenue,
          cashSales: toNum(data.sales.total_cash_sales),
          khataSales: toNum(data.sales.total_khata_sales),
          discounts: totalDiscounts,
        },
        profitability: {
          cogs: roundMoney(cogs),
          grossProfit,
          totalExpenses,
          netProfit: roundMoney(grossProfit - totalExpenses),
        },
        balances: {
          totalCustomerReceivable: toNum(data.receivables.total_receivable),
          totalSupplierPayable: toNum(data.payables.total_payable),
          netKhataPosition: roundMoney(
            toNum(data.receivables.total_receivable) - toNum(data.payables.total_payable)
          ),
        },
        alerts: {
          lowStockProductCount: Number(data.lowStock.low_stock_count),
          expiringWithin30DaysBatchCount: Number(data.expiring.expiring_soon_count),
        },
        register: data.register
          ? {
              status: data.register.status,
              openingBalance: toNum(data.register.opening_balance),
              expectedClosingBalance: toNum(data.register.expected_closing_balance),
            }
          : { status: 'NOT_OPENED', openingBalance: 0, expectedClosingBalance: 0 },
      },
    });
  })
);

/** Unified chronological daily ledger combining sales, customer recoveries, supplier payments, and expenses. */
reportsRouter.get(
  '/daily-ledger',
  validate({ query: dateRangeQuerySchema }),
  asyncHandler(async (req, res) => {
    const { fromDate, toDate } = req.query as unknown as { fromDate?: string; toDate?: string };
    const start = fromDate ?? todayIsoDate();
    const end = toDate ?? start;

    const rows = await withClient('ADMIN', async (client) => {
      const result = await client.query(
        `SELECT * FROM (
           SELECT
             s.created_at AS entry_time,
             'SALE' AS entry_type,
             s.invoice_number AS reference,
             COALESCE(c.full_name, 'Walk-in Customer') AS party,
             s.payment_mode::text AS payment_mode,
             s.cash_paid AS cash_in,
             0::numeric AS cash_out,
             s.khata_amount AS credit_amount,
             CONCAT('Sale total ', s.net_amount) AS description
           FROM sales_transactions s
           LEFT JOIN customers c ON c.customer_id = s.customer_id
           WHERE s.created_at::date BETWEEN $1::date AND $2::date

           UNION ALL

           SELECT
             cl.created_at AS entry_time,
             'CUSTOMER_RECOVERY' AS entry_type,
             CONCAT('CL-', cl.ledger_id) AS reference,
             c.full_name AS party,
             'CASH' AS payment_mode,
             cl.amount AS cash_in,
             0::numeric AS cash_out,
             0::numeric AS credit_amount,
             COALESCE(cl.notes, 'Customer khata recovery') AS description
           FROM customer_khata_ledger cl
           JOIN customers c ON c.customer_id = cl.customer_id
           WHERE cl.txn_type = 'CASH_PAYMENT'
             AND cl.created_at::date BETWEEN $1::date AND $2::date

           UNION ALL

           SELECT
             sl.created_at AS entry_time,
             'SUPPLIER_PAYMENT' AS entry_type,
             COALESCE(sl.invoice_ref_number, CONCAT('SL-', sl.ledger_id)) AS reference,
             sp.company_name AS party,
             'CASH' AS payment_mode,
             0::numeric AS cash_in,
             sl.amount AS cash_out,
             0::numeric AS credit_amount,
             COALESCE(sl.notes, 'Supplier cash payment') AS description
           FROM supplier_khata_ledger sl
           JOIN suppliers sp ON sp.supplier_id = sl.supplier_id
           WHERE sl.txn_type = 'CASH_PAYMENT'
             AND sl.created_at::date BETWEEN $1::date AND $2::date

           UNION ALL

           SELECT
             e.created_at AS entry_time,
             'EXPENSE' AS entry_type,
             CONCAT('EXP-', e.expense_id) AS reference,
             e.expense_category AS party,
             e.payment_mode AS payment_mode,
             0::numeric AS cash_in,
             CASE WHEN e.payment_mode = 'CASH' THEN e.amount ELSE 0::numeric END AS cash_out,
             0::numeric AS credit_amount,
             COALESCE(e.description, e.expense_category) AS description
           FROM daily_shop_expenses e
           WHERE e.expense_date BETWEEN $1::date AND $2::date
         ) ledger
         ORDER BY entry_time ASC`,
        [start, end]
      );
      return result.rows;
    });

    const totalCashIn = roundMoney(rows.reduce((sum, r) => sum + toNum(r.cash_in), 0));
    const totalCashOut = roundMoney(rows.reduce((sum, r) => sum + toNum(r.cash_out), 0));
    const totalCreditSales = roundMoney(rows.reduce((sum, r) => sum + toNum(r.credit_amount), 0));

    res.json({
      data: {
        fromDate: start,
        toDate: end,
        summary: {
          totalCashIn,
          totalCashOut,
          netCashFlow: roundMoney(totalCashIn - totalCashOut),
          totalCreditSales,
          entryCount: rows.length,
        },
        entries: rows.map((r) => ({
          entryTime: r.entry_time,
          entryType: r.entry_type,
          reference: r.reference,
          party: r.party,
          paymentMode: r.payment_mode,
          cashIn: toNum(r.cash_in),
          cashOut: toNum(r.cash_out),
          creditAmount: toNum(r.credit_amount),
          description: r.description,
        })),
      },
    });
  })
);

/** Profit & Loss report using server-stamped unit_purchase_price snapshots. */
reportsRouter.get(
  '/profit-loss',
  validate({ query: dateRangeQuerySchema }),
  asyncHandler(async (req, res) => {
    const { fromDate, toDate } = req.query as unknown as { fromDate?: string; toDate?: string };
    const end = toDate ?? todayIsoDate();
    const start = fromDate ?? `${end.slice(0, 8)}01`;

    const data = await withClient('ADMIN', async (client) => {
      const [salesRes, cogsRes, expensesRes] = await Promise.all([
        client.query(
          `SELECT
             COUNT(*)::int AS invoice_count,
             COALESCE(SUM(subtotal_amount), 0) AS gross_sales,
             COALESCE(SUM(discount_amount), 0) AS total_discounts,
             COALESCE(SUM(net_amount), 0) AS net_revenue
           FROM sales_transactions
          WHERE created_at::date BETWEEN $1::date AND $2::date`,
          [start, end]
        ),
        client.query(
          `SELECT COALESCE(SUM(si.unit_purchase_price * si.quantity_sold), 0) AS total_cogs
             FROM sale_items si
             JOIN sales_transactions s ON s.transaction_id = si.transaction_id
            WHERE s.created_at::date BETWEEN $1::date AND $2::date`,
          [start, end]
        ),
        client.query(
          `SELECT expense_category, SUM(amount) AS total_amount
             FROM daily_shop_expenses
            WHERE expense_date BETWEEN $1::date AND $2::date
            GROUP BY expense_category
            ORDER BY total_amount DESC`,
          [start, end]
        ),
      ]);
      return {
        sales: salesRes.rows[0]!,
        cogs: cogsRes.rows[0]!,
        expenses: expensesRes.rows,
      };
    });

    const netRevenue = toNum(data.sales.net_revenue);
    const totalCogs = roundMoney(toNum(data.cogs.total_cogs));
    const grossProfit = roundMoney(netRevenue - totalCogs);
    const totalExpenses = roundMoney(
      data.expenses.reduce((sum, e) => sum + toNum(e.total_amount), 0)
    );
    const netProfit = roundMoney(grossProfit - totalExpenses);

    res.json({
      data: {
        fromDate: start,
        toDate: end,
        invoiceCount: Number(data.sales.invoice_count),
        grossSales: toNum(data.sales.gross_sales),
        totalDiscounts: toNum(data.sales.total_discounts),
        netRevenue,
        costOfGoodsSold: totalCogs,
        grossProfit,
        grossMarginPercent: netRevenue > 0 ? roundMoney((grossProfit / netRevenue) * 100) : 0,
        totalExpenses,
        expensesByCategory: data.expenses.map((e) => ({
          expenseCategory: e.expense_category,
          totalAmount: toNum(e.total_amount),
        })),
        netProfit,
        netMarginPercent: netRevenue > 0 ? roundMoney((netProfit / netRevenue) * 100) : 0,
      },
    });
  })
);

/** Inventory valuation at wholesale cost vs retail value. */
reportsRouter.get(
  '/inventory-valuation',
  asyncHandler(async (_req, res) => {
    const data = await withClient('ADMIN', async (client) => {
      const [summaryRes, byCategoryRes] = await Promise.all([
        client.query(
          `SELECT
             COUNT(DISTINCT b.product_id)::int AS stocked_products,
             COUNT(b.batch_id)::int AS active_batches,
             COALESCE(SUM(b.current_quantity), 0) AS total_units,
             COALESCE(SUM(b.current_quantity * b.purchase_price), 0) AS wholesale_value,
             COALESCE(SUM(b.current_quantity * b.selling_price), 0) AS retail_value
           FROM product_batches b
          WHERE b.is_active = TRUE AND b.current_quantity > 0`
        ),
        client.query(
          `SELECT
             p.category_name,
             COUNT(DISTINCT p.product_id)::int AS product_count,
             COALESCE(SUM(b.current_quantity), 0) AS total_units,
             COALESCE(SUM(b.current_quantity * b.purchase_price), 0) AS wholesale_value,
             COALESCE(SUM(b.current_quantity * b.selling_price), 0) AS retail_value
           FROM products p
           JOIN product_batches b ON b.product_id = p.product_id
          WHERE b.is_active = TRUE AND b.current_quantity > 0
          GROUP BY p.category_name
          ORDER BY wholesale_value DESC`
        ),
      ]);
      return { summary: summaryRes.rows[0]!, byCategory: byCategoryRes.rows };
    });

    const wholesaleValue = roundMoney(toNum(data.summary.wholesale_value));
    const retailValue = roundMoney(toNum(data.summary.retail_value));

    res.json({
      data: {
        stockedProducts: Number(data.summary.stocked_products),
        activeBatches: Number(data.summary.active_batches),
        totalUnits: toNum(data.summary.total_units),
        wholesaleValue,
        retailValue,
        potentialGrossProfit: roundMoney(retailValue - wholesaleValue),
        byCategory: data.byCategory.map((c) => ({
          categoryName: c.category_name,
          productCount: Number(c.product_count),
          totalUnits: toNum(c.total_units),
          wholesaleValue: roundMoney(toNum(c.wholesale_value)),
          retailValue: roundMoney(toNum(c.retail_value)),
        })),
      },
    });
  })
);

/** Top-selling products ranked by revenue. */
reportsRouter.get(
  '/top-products',
  validate({ query: topProductsQuerySchema }),
  asyncHandler(async (req, res) => {
    const { fromDate, toDate, limit } = req.query as unknown as {
      fromDate?: string;
      toDate?: string;
      limit: number;
    };
    const end = toDate ?? todayIsoDate();
    const start = fromDate ?? `${end.slice(0, 8)}01`;

    const rows = await withClient('ADMIN', async (client) => {
      const result = await client.query(
        `SELECT
           p.product_id,
           p.product_name,
           p.category_name,
           p.unit_of_measure,
           SUM(si.quantity_sold) AS qty_sold,
           SUM(si.total_price) AS revenue,
           SUM((si.unit_selling_price - si.unit_purchase_price) * si.quantity_sold) AS gross_profit
         FROM sale_items si
         JOIN sales_transactions s ON s.transaction_id = si.transaction_id
         JOIN products p ON p.product_id = si.product_id
        WHERE s.created_at::date BETWEEN $1::date AND $2::date
        GROUP BY p.product_id, p.product_name, p.category_name, p.unit_of_measure
        ORDER BY revenue DESC
        LIMIT $3`,
        [start, end, limit]
      );
      return result.rows;
    });

    res.json({
      data: {
        fromDate: start,
        toDate: end,
        items: rows.map((r) => ({
          productId: Number(r.product_id),
          productName: r.product_name,
          categoryName: r.category_name,
          unitOfMeasure: r.unit_of_measure,
          quantitySold: toNum(r.qty_sold),
          revenue: roundMoney(toNum(r.revenue)),
          grossProfit: roundMoney(toNum(r.gross_profit)),
        })),
      },
    });
  })
);

/** Customer receivables & credit utilization alongside supplier payables. */
reportsRouter.get(
  '/credit-aging',
  asyncHandler(async (_req, res) => {
    const data = await withClient('ADMIN', async (client) => {
      const [customersRes, suppliersRes] = await Promise.all([
        client.query(
          `SELECT customer_id, full_name, phone_number, max_credit_limit, current_balance
             FROM customers
            WHERE current_balance <> 0
            ORDER BY current_balance DESC`
        ),
        client.query(
          `SELECT supplier_id, company_name, phone_number, current_payable
             FROM suppliers
            WHERE current_payable <> 0
            ORDER BY current_payable DESC`
        ),
      ]);
      return { customers: customersRes.rows, suppliers: suppliersRes.rows };
    });

    res.json({
      data: {
        customers: data.customers.map((c) => {
          const bal = toNum(c.current_balance);
          const lim = toNum(c.max_credit_limit);
          return {
            customerId: Number(c.customer_id),
            fullName: c.full_name,
            phoneNumber: c.phone_number,
            maxCreditLimit: lim,
            currentBalance: bal,
            utilizationPercent: lim > 0 ? roundMoney((bal / lim) * 100) : 0,
          };
        }),
        suppliers: data.suppliers.map((s) => ({
          supplierId: Number(s.supplier_id),
          companyName: s.company_name,
          phoneNumber: s.phone_number,
          currentPayable: toNum(s.current_payable),
        })),
      },
    });
  })
);

/** Safe formula-escaped CSV export for accounting/backup workflows. */
reportsRouter.get(
  '/export/:dataset',
  validate({ params: exportDatasetParamSchema, query: dateRangeQuerySchema }),
  asyncHandler(async (req, res) => {
    const { dataset } = req.params as unknown as {
      dataset: 'sales' | 'products' | 'customers' | 'suppliers' | 'expenses' | 'daily-ledger';
    };
    const { fromDate, toDate } = req.query as unknown as { fromDate?: string; toDate?: string };
    const end = toDate ?? todayIsoDate();
    const start = fromDate ?? `${end.slice(0, 8)}01`;

    const csv = await withClient('ADMIN', async (client) => {
      let headers: string[] = [];
      let rows: unknown[][] = [];

      if (dataset === 'sales') {
        headers = [
          'transaction_id',
          'invoice_number',
          'customer_id',
          'subtotal_amount',
          'discount_amount',
          'net_amount',
          'cash_paid',
          'khata_amount',
          'payment_mode',
          'created_at',
        ];
        const r = await client.query(
          `SELECT transaction_id, invoice_number, customer_id, subtotal_amount, discount_amount,
                  net_amount, cash_paid, khata_amount, payment_mode, created_at
             FROM sales_transactions
            WHERE created_at::date BETWEEN $1::date AND $2::date
            ORDER BY created_at DESC`,
          [start, end]
        );
        rows = r.rows.map((x) => headers.map((h) => x[h]));
      } else if (dataset === 'products') {
        headers = [
          'product_id',
          'barcode',
          'product_name',
          'category_name',
          'unit_of_measure',
          'min_stock_threshold',
          'is_active',
        ];
        const r = await client.query(
          `SELECT product_id, barcode, product_name, category_name, unit_of_measure,
                  min_stock_threshold, is_active
             FROM products
            ORDER BY product_name ASC`
        );
        rows = r.rows.map((x) => headers.map((h) => x[h]));
      } else if (dataset === 'customers') {
        headers = [
          'customer_id',
          'full_name',
          'phone_number',
          'address',
          'max_credit_limit',
          'current_balance',
          'is_active',
        ];
        const r = await client.query(
          `SELECT customer_id, full_name, phone_number, address, max_credit_limit,
                  current_balance, is_active
             FROM customers
            ORDER BY full_name ASC`
        );
        rows = r.rows.map((x) => headers.map((h) => x[h]));
      } else if (dataset === 'suppliers') {
        headers = [
          'supplier_id',
          'company_name',
          'contact_person',
          'phone_number',
          'address',
          'current_payable',
          'is_active',
        ];
        const r = await client.query(
          `SELECT supplier_id, company_name, contact_person, phone_number, address,
                  current_payable, is_active
             FROM suppliers
            ORDER BY company_name ASC`
        );
        rows = r.rows.map((x) => headers.map((h) => x[h]));
      } else if (dataset === 'expenses') {
        headers = [
          'expense_id',
          'expense_date',
          'expense_category',
          'amount',
          'payment_mode',
          'description',
        ];
        const r = await client.query(
          `SELECT expense_id, expense_date, expense_category, amount, payment_mode, description
             FROM daily_shop_expenses
            WHERE expense_date BETWEEN $1::date AND $2::date
            ORDER BY expense_date DESC`,
          [start, end]
        );
        rows = r.rows.map((x) => headers.map((h) => x[h]));
      } else if (dataset === 'daily-ledger') {
        headers = [
          'entry_time',
          'entry_type',
          'reference',
          'party',
          'payment_mode',
          'cash_in',
          'cash_out',
          'credit_amount',
        ];
        const r = await client.query(
          `SELECT * FROM (
             SELECT s.created_at AS entry_time, 'SALE' AS entry_type, s.invoice_number AS reference,
                    COALESCE(c.full_name, 'Walk-in Customer') AS party, s.payment_mode::text AS payment_mode,
                    s.cash_paid AS cash_in, 0::numeric AS cash_out, s.khata_amount AS credit_amount
               FROM sales_transactions s
               LEFT JOIN customers c ON c.customer_id = s.customer_id
              WHERE s.created_at::date BETWEEN $1::date AND $2::date
             UNION ALL
             SELECT cl.created_at, 'CUSTOMER_RECOVERY', CONCAT('CL-', cl.ledger_id), c.full_name, 'CASH',
                    cl.amount, 0::numeric, 0::numeric
               FROM customer_khata_ledger cl JOIN customers c ON c.customer_id = cl.customer_id
              WHERE cl.txn_type = 'CASH_PAYMENT' AND cl.created_at::date BETWEEN $1::date AND $2::date
             UNION ALL
             SELECT sl.created_at, 'SUPPLIER_PAYMENT', COALESCE(sl.invoice_ref_number, CONCAT('SL-', sl.ledger_id)),
                    sp.company_name, 'CASH', 0::numeric, sl.amount, 0::numeric
               FROM supplier_khata_ledger sl JOIN suppliers sp ON sp.supplier_id = sl.supplier_id
              WHERE sl.txn_type = 'CASH_PAYMENT' AND sl.created_at::date BETWEEN $1::date AND $2::date
             UNION ALL
             SELECT e.created_at, 'EXPENSE', CONCAT('EXP-', e.expense_id), e.expense_category, e.payment_mode,
                    0::numeric, CASE WHEN e.payment_mode = 'CASH' THEN e.amount ELSE 0::numeric END, 0::numeric
               FROM daily_shop_expenses e
              WHERE e.expense_date BETWEEN $1::date AND $2::date
           ) t ORDER BY entry_time ASC`,
          [start, end]
        );
        rows = r.rows.map((x) => headers.map((h) => x[h]));
      } else {
        throw new AppError(400, 'INVALID_DATASET', 'Unsupported export dataset.');
      }

      const lines = [headers.map(csvCell).join(',')];
      for (const row of rows) {
        lines.push(row.map(csvCell).join(','));
      }
      return lines.join('\r\n');
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="kiryana-${dataset}-${start}-to-${end}.csv"`);
    res.send(csv);
  })
);
