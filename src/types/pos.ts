export type AppRole = 'ADMIN' | 'CASHIER';
export type UnitType = 'unit' | 'kg' | 'liter' | 'gram' | 'ml';
export type PaymentMode = 'CASH' | 'KHATA' | 'SPLIT';
export type ExpensePaymentMode = 'CASH' | 'BANK' | 'ONLINE';
export type SupplierTxnType =
  | 'STOCK_PURCHASE_CREDIT'
  | 'CASH_PAYMENT'
  | 'PURCHASE_RETURN'
  | 'OPENING_BALANCE';
export type CustomerTxnType =
  | 'SALE_CREDIT'
  | 'CASH_PAYMENT'
  | 'SALE_RETURN'
  | 'OPENING_BALANCE';
export type StockAdjustmentType =
  | 'DAMAGE'
  | 'EXPIRED'
  | 'SHRINKAGE'
  | 'COUNT_INCREASE'
  | 'COUNT_DECREASE'
  | 'PURCHASE_RETURN';

export interface PaginationMeta {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: PaginationMeta;
}

export interface AuthUser {
  userId: number;
  username: string;
  fullName: string;
  role: AppRole;
  isActive?: boolean;
  createdAt?: string;
  capabilities: string[];
}

export interface AppUserRow {
  userId: number;
  username: string;
  fullName: string;
  role: AppRole;
  isActive: boolean;
  createdAt: string;
}

export interface ProductRow {
  productId: number;
  barcode: string | null;
  productName: string;
  categoryName: string;
  unitOfMeasure: UnitType;
  minStockThreshold: number;
  isActive: boolean;
  totalStock: number;
  activeBatchCount: number;
  isLowStock: boolean;
  nearestExpiry: string | null;
  sellingPrice: number | null;
}

export interface ProductBatchSummary {
  batchId: number;
  invoiceId: number;
  invoiceNumber?: string;
  productId?: number;
  productName?: string;
  barcode?: string | null;
  unitOfMeasure?: UnitType;
  batchNumber: string;
  purchasePrice?: number;
  sellingPrice: number;
  initialQuantity?: number;
  currentQuantity: number;
  manufactureDate?: string | null;
  expiryDate: string | null;
  isActive?: boolean;
  createdAt?: string;
  daysUntilExpiry?: number;
}

export interface ProductDetail {
  productId: number;
  barcode: string | null;
  productName: string;
  categoryName: string;
  unitOfMeasure: UnitType;
  minStockThreshold: number;
  isActive: boolean;
  totalStock?: number;
  totalAvailableStock?: number;
  batches: ProductBatchSummary[];
}

export interface LowStockProduct {
  productId: number;
  barcode: string | null;
  productName: string;
  categoryName: string;
  unitOfMeasure: UnitType;
  minStockThreshold: number;
  totalStock: number;
  shortfall: number;
}

export interface CustomerRow {
  customerId: number;
  fullName: string;
  phoneNumber: string;
  address: string | null;
  maxCreditLimit: number;
  currentBalance: number;
  availableCredit?: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerLedgerEntry {
  ledgerId: number;
  customerId?: number;
  txnType: CustomerTxnType;
  amount: number;
  runningBalance: number;
  saleInvoiceId: number | null;
  notes: string | null;
  createdByUserId: number;
  createdAt: string;
}

export interface CustomerDetail extends CustomerRow {
  recentLedger: CustomerLedgerEntry[];
  recentSales: Array<{
    transactionId: number;
    invoiceNumber: string;
    netAmount: number;
    cashPaid: number;
    khataAmount: number;
    paymentMode: PaymentMode;
    createdAt: string;
  }>;
}

export interface SupplierRow {
  supplierId: number;
  companyName: string;
  contactPerson: string | null;
  phoneNumber: string;
  address: string | null;
  currentPayable: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierLedgerEntry {
  ledgerId: number;
  supplierId?: number;
  txnType: SupplierTxnType;
  amount: number;
  runningBalance: number;
  invoiceRefNumber: string | null;
  notes: string | null;
  createdByUserId: number;
  createdAt: string;
}

export interface SupplierInvoiceSummary {
  invoiceId: number;
  invoiceNumber: string;
  totalInvoiceAmount: number;
  paidAmount: number;
  balanceDue: number;
  paymentStatus: 'CREDIT' | 'PARTIAL' | 'PAID';
  purchaseDate: string;
  createdAt: string;
}

export interface SupplierDetail extends SupplierRow {
  recentInvoices: SupplierInvoiceSummary[];
  recentLedger: SupplierLedgerEntry[];
}

export interface PurchaseInvoiceRow {
  invoiceId: number;
  supplierId: number;
  supplierName?: string;
  invoiceNumber: string;
  totalInvoiceAmount: number;
  paidAmount: number;
  balanceDue?: number;
  paymentStatus: 'CREDIT' | 'PARTIAL' | 'PAID';
  purchaseDate: string;
  notes: string | null;
  batchCount?: number;
  createdByUserId?: number;
  createdAt: string;
}

export interface PurchaseInvoiceDetail extends PurchaseInvoiceRow {
  items: Array<{
    batchId: number;
    productId: number;
    productName: string;
    barcode: string | null;
    unitOfMeasure: UnitType;
    batchNumber: string;
    purchasePrice: number;
    sellingPrice: number;
    initialQuantity: number;
    currentQuantity: number;
    lineTotalCost: number;
    manufactureDate: string | null;
    expiryDate: string | null;
    isActive: boolean;
  }>;
}

export interface StockAdjustmentRow {
  adjustmentId: number;
  batchId: number;
  batchNumber?: string;
  productId: number;
  productName?: string;
  adjustmentType: StockAdjustmentType;
  quantityChange: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string;
  supplierLedgerId: number | null;
  createdByUserId: number;
  createdAt: string;
}

export interface SaleRow {
  transactionId: number;
  invoiceNumber: string;
  customerId: number | null;
  customerName: string;
  cashierUserId: number;
  subtotalAmount: number;
  discountAmount: number;
  netAmount: number;
  cashPaid: number;
  khataAmount: number;
  paymentMode: PaymentMode;
  itemCount: number;
  createdAt: string;
}

export interface SaleDetailItem {
  saleItemId: number;
  productId: number;
  productName?: string;
  barcode?: string | null;
  unitOfMeasure?: UnitType;
  batchId: number;
  batchNumber: string;
  quantitySold: number;
  unitSellingPrice: number;
  unitPurchasePrice?: number;
  lineProfit?: number;
  totalPrice: number;
}

export interface SaleDetail {
  transactionId: number;
  invoiceNumber: string;
  customerId: number | null;
  customerName?: string;
  customerPhone?: string | null;
  cashierUserId: number;
  subtotalAmount: number;
  discountAmount: number;
  netAmount: number;
  cashPaid: number;
  khataAmount: number;
  paymentMode: PaymentMode;
  totalCost?: number;
  grossProfit?: number;
  customerRunningBalance?: number | null;
  createdAt: string;
  items: SaleDetailItem[];
}

export interface ExpenseRow {
  expenseId: number;
  expenseCategory: string;
  amount: number;
  paymentMode: ExpensePaymentMode;
  description: string | null;
  expenseDate: string;
  createdByUserId: number;
  createdAt: string;
}

export interface ExpenseSummary {
  fromDate: string;
  toDate: string;
  totalExpenses: number;
  byCategory: Array<{ expenseCategory: string; entryCount: number; totalAmount: number }>;
  byPaymentMode: Array<{ paymentMode: string; entryCount: number; totalAmount: number }>;
}

export interface RegisterRow {
  registerId: number;
  registerDate: string;
  openingBalance: number;
  totalCashSales: number;
  totalCustomerRecovery: number;
  totalSupplierPayments: number;
  totalExpenses: number;
  pettyCashIn: number;
  pettyCashOut: number;
  expectedClosingBalance: number;
  actualCashCounted: number | null;
  shortageOverageAmount: number | null;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
  closedAt: string | null;
  openedByUserId: number;
  closedByUserId: number | null;
}

export interface CurrentRegisterData {
  registerDate: string;
  isOpen: boolean;
  register: RegisterRow | null;
  suggestedOpeningBalance: number;
  liveTotals: {
    totalCashSales: number;
    totalCustomerRecovery: number;
    totalSupplierPayments: number;
    totalExpenses: number;
    pettyCashIn?: number;
    pettyCashOut?: number;
    expectedClosingBalance?: number;
  };
}

export interface DashboardData {
  date: string;
  sales: {
    count: number;
    totalRevenue: number;
    cashSales: number;
    khataSales: number;
    discounts: number;
  };
  profitability: {
    cogs: number;
    grossProfit: number;
    totalExpenses: number;
    netProfit: number;
  };
  balances: {
    totalCustomerReceivable: number;
    totalSupplierPayable: number;
    netKhataPosition: number;
  };
  alerts: {
    lowStockProductCount: number;
    expiringWithin30DaysBatchCount: number;
  };
  register: {
    status: 'OPEN' | 'CLOSED' | 'NOT_OPENED';
    openingBalance: number;
    expectedClosingBalance: number;
  };
}

export interface DailyLedgerData {
  fromDate: string;
  toDate: string;
  summary: {
    totalCashIn: number;
    totalCashOut: number;
    netCashFlow: number;
    totalCreditSales: number;
    entryCount: number;
  };
  entries: Array<{
    entryTime: string;
    entryType: string;
    reference: string;
    party: string;
    paymentMode: string;
    cashIn: number;
    cashOut: number;
    creditAmount: number;
    description: string;
  }>;
}

export interface ProfitLossData {
  fromDate: string;
  toDate: string;
  invoiceCount: number;
  grossSales: number;
  totalDiscounts: number;
  netRevenue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  grossMarginPercent: number;
  totalExpenses: number;
  expensesByCategory: Array<{ expenseCategory: string; totalAmount: number }>;
  netProfit: number;
  netMarginPercent: number;
}

export interface InventoryValuationData {
  stockedProducts: number;
  activeBatches: number;
  totalUnits: number;
  wholesaleValue: number;
  retailValue: number;
  potentialGrossProfit: number;
  byCategory: Array<{
    categoryName: string;
    productCount: number;
    totalUnits: number;
    wholesaleValue: number;
    retailValue: number;
  }>;
}

export interface TopProductsData {
  fromDate: string;
  toDate: string;
  items: Array<{
    productId: number;
    productName: string;
    categoryName: string;
    unitOfMeasure: UnitType;
    quantitySold: number;
    revenue: number;
    grossProfit: number;
  }>;
}

export interface CreditAgingData {
  customers: Array<{
    customerId: number;
    fullName: string;
    phoneNumber: string;
    maxCreditLimit: number;
    currentBalance: number;
    utilizationPercent: number;
  }>;
  suppliers: Array<{
    supplierId: number;
    companyName: string;
    phoneNumber: string;
    currentPayable: number;
  }>;
}

export type ViewId =
  | 'dashboard'
  | 'pos'
  | 'products'
  | 'customers'
  | 'sales'
  | 'suppliers'
  | 'purchases'
  | 'inventory'
  | 'expenses'
  | 'register'
  | 'reports'
  | 'users'
  | 'account';
