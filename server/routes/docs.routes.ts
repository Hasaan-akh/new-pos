import { Router } from 'express';
import { env } from '../config/env.ts';

export const docsRouter = Router();

const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: `${env.storeName} — Kiryana POS API`,
    version: '1.0.0',
    description:
      'Role-based Point of Sale backend backed by PostgreSQL with dual-role connection pools (role_admin / role_cashier), bcrypt authentication, HS256 Bearer JWT sessions, atomic FIFO checkout, append-only customer & supplier khata ledgers, immutable closed cash registers, and formula-safe CSV exports.',
  },
  servers: [{ url: '/api', description: 'Current host API base path' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      ApiError: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              field: { type: 'string' },
              details: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    field: { type: 'string' },
                    message: { type: 'string' },
                  },
                },
              },
              requestId: { type: 'string' },
            },
          },
        },
      },
    },
  },
  paths: {
    '/health': { get: { tags: ['Health'], summary: 'Liveness probe (no DB connection)' } },
    '/health/ready': {
      get: { tags: ['Health'], summary: 'Readiness probe checking admin & cashier DB pools' },
    },
    '/auth/bootstrap-status': {
      get: { tags: ['Auth'], summary: 'Check if first-run admin bootstrap is available' },
    },
    '/auth/bootstrap': {
      post: { tags: ['Auth'], summary: 'One-time creation of initial ADMIN account' },
    },
    '/auth/login': { post: { tags: ['Auth'], summary: 'Sign in with username/password (bcrypt)' } },
    '/auth/logout': {
      post: { tags: ['Auth'], security: [{ bearerAuth: [] }], summary: 'Revoke active session token' },
    },
    '/auth/me': {
      get: { tags: ['Auth'], security: [{ bearerAuth: [] }], summary: 'Current user & role capabilities' },
    },
    '/auth/change-password': {
      post: { tags: ['Auth'], security: [{ bearerAuth: [] }], summary: 'Change own password' },
    },
    '/users': {
      get: { tags: ['Users (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'List app users' },
      post: { tags: ['Users (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Create user account' },
    },
    '/users/{id}': {
      get: { tags: ['Users (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Get user account' },
      patch: { tags: ['Users (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Update role/name/status' },
    },
    '/users/{id}/reset-password': {
      post: { tags: ['Users (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Reset user password' },
    },
    '/products': {
      get: { tags: ['Products'], security: [{ bearerAuth: [] }], summary: 'List products with stock & FIFO price' },
      post: { tags: ['Products (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Create product' },
    },
    '/products/categories': {
      get: { tags: ['Products'], security: [{ bearerAuth: [] }], summary: 'List distinct product categories' },
    },
    '/products/low-stock': {
      get: { tags: ['Products'], security: [{ bearerAuth: [] }], summary: 'Products at or below threshold' },
    },
    '/products/expiring': {
      get: { tags: ['Products'], security: [{ bearerAuth: [] }], summary: 'Batches expiring soon (cost hidden from CASHIER)' },
    },
    '/products/barcode/{barcode}': {
      get: { tags: ['Products'], security: [{ bearerAuth: [] }], summary: 'Barcode scanner lookup with FIFO batches' },
    },
    '/products/{id}': {
      get: { tags: ['Products'], security: [{ bearerAuth: [] }], summary: 'Product detail & batches' },
      patch: { tags: ['Products (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Update or deactivate product' },
    },
    '/suppliers': {
      get: { tags: ['Suppliers (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'List suppliers' },
      post: { tags: ['Suppliers (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Create supplier' },
    },
    '/suppliers/{id}': {
      get: { tags: ['Suppliers (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Supplier detail + recent activity' },
      patch: { tags: ['Suppliers (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Update supplier profile' },
    },
    '/suppliers/{id}/ledger': {
      get: { tags: ['Suppliers (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Supplier khata ledger history' },
      post: { tags: ['Suppliers (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Post supplier payment/return/credit' },
    },
    '/purchases': {
      get: { tags: ['Purchases (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'List purchase invoices' },
      post: { tags: ['Purchases (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Record invoice + batches + supplier credit' },
    },
    '/purchases/{id}': {
      get: { tags: ['Purchases (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Purchase invoice detail with batches' },
    },
    '/inventory/batches': {
      get: { tags: ['Inventory (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'List product batches' },
    },
    '/inventory/batches/{id}': {
      patch: { tags: ['Inventory (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Update batch price/dates/status' },
    },
    '/inventory/adjustments': {
      get: { tags: ['Inventory (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Audit log of stock corrections' },
      post: { tags: ['Inventory (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Post stock correction (damage/expiry/count/return)' },
    },
    '/customers': {
      get: { tags: ['Customers'], security: [{ bearerAuth: [] }], summary: 'List customers & credit availability' },
      post: { tags: ['Customers'], security: [{ bearerAuth: [] }], summary: 'Create customer profile' },
    },
    '/customers/{id}': {
      get: { tags: ['Customers'], security: [{ bearerAuth: [] }], summary: 'Customer detail + recent ledger & sales' },
      patch: { tags: ['Customers (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Update customer profile/credit limit' },
    },
    '/customers/{id}/ledger': {
      get: { tags: ['Customers'], security: [{ bearerAuth: [] }], summary: 'Customer khata ledger history' },
      post: { tags: ['Customers'], security: [{ bearerAuth: [] }], summary: 'Post customer recovery/return/opening balance' },
    },
    '/sales': {
      get: { tags: ['Sales'], security: [{ bearerAuth: [] }], summary: 'List sales invoices' },
      post: { tags: ['Sales'], security: [{ bearerAuth: [] }], summary: 'Atomic POS checkout (FIFO or explicit batch)' },
    },
    '/sales/{id}': {
      get: { tags: ['Sales'], security: [{ bearerAuth: [] }], summary: 'Invoice receipt detail (cost/profit ADMIN-only)' },
      delete: { tags: ['Sales (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Void invoice, restore stock & offset khata' },
    },
    '/sales/invoice/{invoiceNumber}': {
      get: { tags: ['Sales'], security: [{ bearerAuth: [] }], summary: 'Lookup receipt by invoice number' },
    },
    '/expenses': {
      get: { tags: ['Expenses (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'List daily shop expenses' },
      post: { tags: ['Expenses (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Record shop expense' },
    },
    '/expenses/summary': {
      get: { tags: ['Expenses (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Expense totals by category & mode' },
    },
    '/expenses/{id}': {
      patch: { tags: ['Expenses (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Update open-day expense' },
      delete: { tags: ['Expenses (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Delete open-day expense' },
    },
    '/register': {
      get: { tags: ['Cash Register (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Cash register history' },
    },
    '/register/current': {
      get: { tags: ['Cash Register (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Current register + live cash totals' },
    },
    '/register/open': {
      post: { tags: ['Cash Register (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Open daily cash register' },
    },
    '/register/{date}/petty-cash': {
      patch: { tags: ['Cash Register (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Record petty cash in/out' },
    },
    '/register/{date}/close': {
      post: { tags: ['Cash Register (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Close register permanently' },
    },
    '/reports/dashboard': {
      get: { tags: ['Reports (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Daily store KPI dashboard' },
    },
    '/reports/daily-ledger': {
      get: { tags: ['Reports (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Unified chronological daily ledger' },
    },
    '/reports/profit-loss': {
      get: { tags: ['Reports (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Profit & loss statement' },
    },
    '/reports/inventory-valuation': {
      get: { tags: ['Reports (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Wholesale vs retail inventory valuation' },
    },
    '/reports/top-products': {
      get: { tags: ['Reports (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Best-selling products & margins' },
    },
    '/reports/credit-aging': {
      get: { tags: ['Reports (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Customer receivables & supplier payables' },
    },
    '/reports/export/{dataset}': {
      get: { tags: ['Reports (ADMIN)'], security: [{ bearerAuth: [] }], summary: 'Formula-safe CSV export' },
    },
  },
};

docsRouter.get('/', (_req, res) => {
  res.json(openApiSpec);
});

export function apiIndexHandler(_req: unknown, res: { json: (body: unknown) => void }) {
  res.json({
    data: {
      name: `${env.storeName} — Kiryana POS API`,
      version: '1.0.0',
      currency: env.storeCurrency,
      endpoints: {
        health: '/api/health',
        readiness: '/api/health/ready',
        openApiSpec: '/api/docs',
        authBootstrapStatus: '/api/auth/bootstrap-status',
      },
      roles: ['ADMIN', 'CASHIER'],
    },
  });
}
