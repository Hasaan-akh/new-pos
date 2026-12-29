import { z } from 'zod';

// PostgreSQL ENUM values copied exactly from database/001_kiryana_pos_schema.sql,
// 002_app_users.sql, and 005_stock_corrections.sql.
export const UNIT_TYPES = ['unit', 'kg', 'liter', 'gram', 'ml'] as const;
export const SUPPLIER_TXN_TYPES = [
  'STOCK_PURCHASE_CREDIT',
  'CASH_PAYMENT',
  'PURCHASE_RETURN',
  'OPENING_BALANCE',
] as const;
export const CUSTOMER_TXN_TYPES = [
  'SALE_CREDIT',
  'CASH_PAYMENT',
  'SALE_RETURN',
  'OPENING_BALANCE',
] as const;
export const PAYMENT_MODES = ['CASH', 'KHATA', 'SPLIT'] as const;
export const EXPENSE_PAYMENT_MODES = ['CASH', 'BANK', 'ONLINE'] as const;
export const REGISTER_STATUS_TYPES = ['OPEN', 'CLOSED'] as const;
export const STOCK_ADJUSTMENT_TYPES = [
  'DAMAGE',
  'EXPIRED',
  'SHRINKAGE',
  'COUNT_INCREASE',
  'COUNT_DECREASE',
  'PURCHASE_RETURN',
] as const;
export const APP_ROLES = ['ADMIN', 'CASHIER'] as const;

export const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
export const phoneRegex = /^[0-9+\-() ]{7,20}$/;
export const usernameRegex = /^[a-zA-Z0-9._-]{3,50}$/;

export const isoDateSchema = z
  .string()
  .trim()
  .regex(isoDateRegex, 'Date must be formatted as YYYY-MM-DD.')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, 'Date must be a valid calendar date.');

export const idParamSchema = z.object({
  id: z.coerce
    .number()
    .int('ID must be a whole number.')
    .positive('ID must be a positive number.')
    .max(Number.MAX_SAFE_INTEGER),
});

export const dateParamSchema = z.object({
  date: isoDateSchema,
});

export const booleanQuerySchema = z
  .enum(['true', 'false', '1', '0'])
  .transform((val) => val === 'true' || val === '1');

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

const moneyValue = z
  .number({ error: 'Amount must be a valid number.' })
  .finite('Amount must be finite.')
  .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, 'Amount can have at most 2 decimal places.');

export const nonNegativeMoneySchema = moneyValue
  .min(0, 'Amount cannot be negative.')
  .max(999_999_999.99, 'Amount exceeds the maximum allowed value.');

export const positiveMoneySchema = moneyValue
  .gt(0, 'Amount must be greater than zero.')
  .max(999_999_999.99, 'Amount exceeds the maximum allowed value.');

export const positiveQtySchema = z
  .number({ error: 'Quantity must be a valid number.' })
  .finite('Quantity must be finite.')
  .gt(0, 'Quantity must be greater than zero.')
  .max(9_999_999.999, 'Quantity exceeds the maximum allowed value.')
  .refine((v) => Math.abs(Math.round(v * 1000) - v * 1000) < 1e-6, 'Quantity can have at most 3 decimal places.');

export const nonZeroQtySchema = z
  .number({ error: 'Quantity change must be a valid number.' })
  .finite('Quantity change must be finite.')
  .refine((v) => v !== 0, 'Quantity change cannot be zero.')
  .refine((v) => Math.abs(v) <= 9_999_999.999, 'Quantity change exceeds the maximum allowed value.')
  .refine((v) => Math.abs(Math.round(v * 1000) - v * 1000) < 1e-6, 'Quantity change can have at most 3 decimal places.');

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long.')
  .max(128, 'Password must be 128 characters or fewer.')
  .refine((val) => /[a-zA-Z]/.test(val) && /[0-9]/.test(val), 'Password must include both letters and numbers.');

// -----------------------------------------------------------------------------
// Auth & Users
// -----------------------------------------------------------------------------
export const loginSchema = z
  .object({
    username: z.string().trim().min(1, 'Username is required.').max(50),
    password: z.string().min(1, 'Password is required.').max(128),
  })
  .strict();

export const bootstrapAdminSchema = z
  .object({
    username: z
      .string()
      .trim()
      .regex(usernameRegex, 'Username must be 3-50 characters (letters, numbers, dot, underscore, hyphen).'),
    password: passwordSchema,
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(150),
    bootstrapPasscode: z.string().max(256).optional(),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required.').max(128),
    newPassword: passwordSchema,
  })
  .strict();

export const createUserSchema = z
  .object({
    username: z
      .string()
      .trim()
      .regex(usernameRegex, 'Username must be 3-50 characters (letters, numbers, dot, underscore, hyphen).'),
    password: passwordSchema,
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(150),
    role: z.enum(APP_ROLES),
  })
  .strict();

export const updateUserSchema = z
  .object({
    fullName: z.string().trim().min(2).max(150).optional(),
    role: z.enum(APP_ROLES).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update.');

export const resetPasswordSchema = z
  .object({
    newPassword: passwordSchema,
  })
  .strict();

// -----------------------------------------------------------------------------
// Products
// -----------------------------------------------------------------------------
export const productListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(150).optional(),
  category: z.string().trim().max(100).optional(),
  activeOnly: booleanQuerySchema.optional(),
  lowStockOnly: booleanQuerySchema.optional(),
  sortBy: z.enum(['name', 'category', 'stock', 'createdAt']).default('name'),
  sortDir: z.enum(['asc', 'desc']).default('asc'),
});

export const createProductSchema = z
  .object({
    barcode: z.string().trim().min(1).max(50).nullable().optional(),
    productName: z.string().trim().min(1, 'Product name is required.').max(150),
    categoryName: z.string().trim().min(1, 'Category name is required.').max(100),
    unitOfMeasure: z.enum(UNIT_TYPES).default('unit'),
    minStockThreshold: z.number().finite().min(0).max(9_999_999.999).default(5),
  })
  .strict();

export const updateProductSchema = z
  .object({
    barcode: z.string().trim().min(1).max(50).nullable().optional(),
    productName: z.string().trim().min(1).max(150).optional(),
    categoryName: z.string().trim().min(1).max(100).optional(),
    unitOfMeasure: z.enum(UNIT_TYPES).optional(),
    minStockThreshold: z.number().finite().min(0).max(9_999_999.999).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update.');

export const expiringQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  includeExpired: booleanQuerySchema.optional(),
});

// -----------------------------------------------------------------------------
// Suppliers & Supplier Khata
// -----------------------------------------------------------------------------
export const supplierListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(150).optional(),
  hasPayableOnly: booleanQuerySchema.optional(),
  activeOnly: booleanQuerySchema.optional(),
});

export const createSupplierSchema = z
  .object({
    companyName: z.string().trim().min(1, 'Company name is required.').max(150),
    contactPerson: z.string().trim().max(100).nullable().optional(),
    phoneNumber: z.string().trim().regex(phoneRegex, 'Enter a valid phone number (7-20 characters).'),
    address: z.string().trim().max(500).nullable().optional(),
    openingBalance: nonNegativeMoneySchema.optional(),
    openingBalanceNotes: z.string().trim().max(500).optional(),
  })
  .strict();

export const updateSupplierSchema = z
  .object({
    companyName: z.string().trim().min(1).max(150).optional(),
    contactPerson: z.string().trim().max(100).nullable().optional(),
    phoneNumber: z.string().trim().regex(phoneRegex).optional(),
    address: z.string().trim().max(500).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update.');

export const createSupplierLedgerSchema = z
  .object({
    txnType: z.enum(SUPPLIER_TXN_TYPES),
    amount: positiveMoneySchema,
    invoiceRefNumber: z.string().trim().min(1).max(100).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

// -----------------------------------------------------------------------------
// Purchase Invoices & Batches
// -----------------------------------------------------------------------------
export const purchaseListQuerySchema = paginationQuerySchema.extend({
  supplierId: z.coerce.number().int().positive().optional(),
  paymentStatus: z.enum(['CREDIT', 'PARTIAL', 'PAID']).optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
});

export const purchaseBatchInputSchema = z
  .object({
    productId: z.number().int().positive(),
    batchNumber: z.string().trim().min(1, 'Batch number is required.').max(100),
    purchasePrice: positiveMoneySchema,
    sellingPrice: positiveMoneySchema,
    quantity: positiveQtySchema,
    manufactureDate: isoDateSchema.nullable().optional(),
    expiryDate: isoDateSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (b) => !b.manufactureDate || !b.expiryDate || b.manufactureDate <= b.expiryDate,
    { message: 'Manufacture date cannot be after expiry date.', path: ['expiryDate'] }
  );

export const createPurchaseInvoiceSchema = z
  .object({
    supplierId: z.number().int().positive(),
    invoiceNumber: z.string().trim().min(1, 'Invoice number is required.').max(100),
    purchaseDate: isoDateSchema.optional(),
    paidAmount: nonNegativeMoneySchema.default(0),
    notes: z.string().trim().max(1000).nullable().optional(),
    items: z.array(purchaseBatchInputSchema).min(1, 'Add at least one product batch.').max(200),
  })
  .strict();

// -----------------------------------------------------------------------------
// Inventory Batches & Stock Adjustments
// -----------------------------------------------------------------------------
export const batchListQuerySchema = paginationQuerySchema.extend({
  productId: z.coerce.number().int().positive().optional(),
  invoiceId: z.coerce.number().int().positive().optional(),
  activeOnly: booleanQuerySchema.optional(),
  inStockOnly: booleanQuerySchema.optional(),
  expiringBefore: isoDateSchema.optional(),
});

export const updateBatchSchema = z
  .object({
    sellingPrice: positiveMoneySchema.optional(),
    isActive: z.boolean().optional(),
    manufactureDate: isoDateSchema.nullable().optional(),
    expiryDate: isoDateSchema.nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update.')
  .refine(
    (b) => !b.manufactureDate || !b.expiryDate || b.manufactureDate <= b.expiryDate,
    { message: 'Manufacture date cannot be after expiry date.', path: ['expiryDate'] }
  );

export const adjustmentListQuerySchema = paginationQuerySchema.extend({
  productId: z.coerce.number().int().positive().optional(),
  batchId: z.coerce.number().int().positive().optional(),
  adjustmentType: z.enum(STOCK_ADJUSTMENT_TYPES).optional(),
});

export const createStockAdjustmentSchema = z
  .object({
    batchId: z.number().int().positive(),
    productId: z.number().int().positive(),
    adjustmentType: z.enum(STOCK_ADJUSTMENT_TYPES),
    quantityChange: nonZeroQtySchema,
    reason: z.string().trim().min(3, 'Provide a brief reason for this adjustment.').max(500),
    createSupplierReturnEntry: z.boolean().optional().default(false),
    returnAmount: positiveMoneySchema.optional(),
    invoiceRefNumber: z.string().trim().min(1).max(100).nullable().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.adjustmentType === 'COUNT_INCREASE' && val.quantityChange <= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantityChange'],
        message: 'COUNT_INCREASE must have a positive quantityChange.',
      });
    }
    if (val.adjustmentType !== 'COUNT_INCREASE' && val.quantityChange >= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantityChange'],
        message: `${val.adjustmentType} must have a negative quantityChange.`,
      });
    }
    if (val.createSupplierReturnEntry && val.adjustmentType !== 'PURCHASE_RETURN') {
      ctx.addIssue({
        code: 'custom',
        path: ['createSupplierReturnEntry'],
        message: 'Supplier return ledger entries are only allowed for PURCHASE_RETURN adjustments.',
      });
    }
  });

// -----------------------------------------------------------------------------
// Customers & Customer Khata
// -----------------------------------------------------------------------------
export const customerListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(150).optional(),
  hasBalanceOnly: booleanQuerySchema.optional(),
  activeOnly: booleanQuerySchema.optional(),
});

export const createCustomerSchema = z
  .object({
    fullName: z.string().trim().min(1, 'Customer name is required.').max(150),
    phoneNumber: z.string().trim().regex(phoneRegex, 'Enter a valid phone number (7-20 characters).'),
    address: z.string().trim().max(500).nullable().optional(),
    maxCreditLimit: nonNegativeMoneySchema.optional(),
    openingBalance: nonNegativeMoneySchema.optional(),
    openingBalanceNotes: z.string().trim().max(500).optional(),
  })
  .strict();

export const updateCustomerSchema = z
  .object({
    fullName: z.string().trim().min(1).max(150).optional(),
    phoneNumber: z.string().trim().regex(phoneRegex).optional(),
    address: z.string().trim().max(500).nullable().optional(),
    maxCreditLimit: nonNegativeMoneySchema.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update.');

export const createCustomerLedgerSchema = z
  .object({
    txnType: z.enum(['CASH_PAYMENT', 'SALE_RETURN', 'OPENING_BALANCE']),
    amount: positiveMoneySchema,
    saleInvoiceId: z.number().int().positive().nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

// -----------------------------------------------------------------------------
// Sales Checkout
// -----------------------------------------------------------------------------
export const salesListQuerySchema = paginationQuerySchema.extend({
  customerId: z.coerce.number().int().positive().optional(),
  paymentMode: z.enum(PAYMENT_MODES).optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  invoiceNumber: z.string().trim().max(100).optional(),
});

export const saleItemInputSchema = z
  .object({
    productId: z.number().int().positive(),
    batchId: z.number().int().positive().optional(),
    quantity: positiveQtySchema,
    // Optional unit price override is ADMIN-only; CASHIER always uses batch selling_price.
    unitSellingPrice: positiveMoneySchema.optional(),
  })
  .strict();

export const createSaleSchema = z
  .object({
    customerId: z.number().int().positive().nullable().optional(),
    invoiceNumber: z.string().trim().min(1).max(100).optional(),
    items: z.array(saleItemInputSchema).min(1, 'Cart must include at least one item.').max(200),
    discountAmount: nonNegativeMoneySchema.default(0),
    paymentMode: z.enum(PAYMENT_MODES).default('CASH'),
    cashPaid: nonNegativeMoneySchema.optional(),
    khataAmount: nonNegativeMoneySchema.optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

// -----------------------------------------------------------------------------
// Expenses
// -----------------------------------------------------------------------------
export const expenseListQuerySchema = paginationQuerySchema.extend({
  category: z.string().trim().max(100).optional(),
  paymentMode: z.enum(EXPENSE_PAYMENT_MODES).optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
});

export const createExpenseSchema = z
  .object({
    expenseCategory: z.string().trim().min(1, 'Expense category is required.').max(100),
    amount: positiveMoneySchema,
    paymentMode: z.enum(EXPENSE_PAYMENT_MODES).default('CASH'),
    description: z.string().trim().max(500).nullable().optional(),
    expenseDate: isoDateSchema.optional(),
  })
  .strict();

export const updateExpenseSchema = z
  .object({
    expenseCategory: z.string().trim().min(1).max(100).optional(),
    amount: positiveMoneySchema.optional(),
    paymentMode: z.enum(EXPENSE_PAYMENT_MODES).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    expenseDate: isoDateSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update.');

// -----------------------------------------------------------------------------
// Daily Cash Register
// -----------------------------------------------------------------------------
export const openRegisterSchema = z
  .object({
    registerDate: isoDateSchema.optional(),
    openingBalance: nonNegativeMoneySchema.optional(),
  })
  .strict();

export const pettyCashSchema = z
  .object({
    direction: z.enum(['IN', 'OUT']),
    amount: positiveMoneySchema,
  })
  .strict();

export const closeRegisterSchema = z
  .object({
    actualCashCounted: nonNegativeMoneySchema,
  })
  .strict();

// -----------------------------------------------------------------------------
// Reports
// -----------------------------------------------------------------------------
export const dateRangeQuerySchema = z.object({
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
});

export const topProductsQuerySchema = dateRangeQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
