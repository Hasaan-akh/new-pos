# Kiryana POS TypeScript Backend

## Overview
A production-grade, role-based REST API built with **Express + TypeScript + Zod + PostgreSQL (`pg`) + bcryptjs** directly aligned with your SQL schema and migrations (`001`–`008`).

## Folder Structure
- `server.ts` — Express server entry point (with Vite middleware in dev, static `dist/` in prod, graceful shutdown)
- `server/config/env.ts` — Zod-validated environment configuration
- `server/db/pool.ts` — Lazy dual-role PostgreSQL connection pools (`ADMIN` -> `owner_admin`, `CASHIER` -> `cashier_counter1`)
- `server/middleware/` — Bearer JWT auth + live DB active/role verification, Helmet, CORS allowlist, request ID, structured logger, rate limiters, Zod validation, centralized error handler
- `server/utils/` — PostgreSQL SQLSTATE error mapper, bcrypt/HS256 JWT/token revocation/rounding/CSV sanitizer helpers, and Zod schemas matching DB constraints
- `server/routes/` — Complete API modules:
  - `/api/health`, `/api/health/ready`
  - `/api/docs` (OpenAPI 3.1.0 JSON specification)
  - `/api/auth` (bootstrap status, locked one-time admin bootstrap, login, logout, me, change password)
  - `/api/users` (`ADMIN`: user CRUD & password reset with last-admin protection)
  - `/api/products` (catalog, categories, barcode scanner lookup, low-stock, expiring soon; wholesale cost hidden from `CASHIER`)
  - `/api/suppliers` (`ADMIN`: supplier CRUD & append-only khata ledger with invoice reconciliation)
  - `/api/purchases` (`ADMIN`: atomic purchase invoice + batch intake + credit ledger posting)
  - `/api/inventory` (`ADMIN`: batch updates & append-only `stock_adjustments` audit log)
  - `/api/customers` (customer CRUD & append-only khata ledger)
  - `/api/sales` (atomic FIFO/batch checkout, receipts, `ADMIN`-only safe void with khata reversal)
  - `/api/expenses` (`ADMIN`: daily shop expenses CRUD & summaries respecting closed-day triggers)
  - `/api/register` (`ADMIN`: open, live totals, petty cash, immutable close)
  - `/api/reports` (`ADMIN`: dashboard KPIs, daily ledger, profit & loss, inventory valuation, top products, credit aging, formula-safe CSV export)
- `database/` — Ordered SQL scripts (`001`–`008` + `seed_demo.sql`) and load instructions

## Quick Start
1. Create an empty PostgreSQL database and run `database/001` through `database/008` in order (see `database/README.md`).
2. Copy `.env.example` values into your environment / Secrets panel (set `PG_HOST`, `PG_DATABASE`, `PG_OWNER_USER`, `PG_ADMIN_PASSWORD`, `PG_CASHIER_USER`, `PG_CASHIER_PASSWORD`).
3. Call `GET /api/auth/bootstrap-status` and `POST /api/auth/bootstrap` once to create the first `ADMIN` user.
4. Inspect the full machine-readable API spec at `GET /api/docs`.

## Notes on Triggers & Integrity
- This backend never manually deducts `product_batches.current_quantity` on sale or manually edits `customers.current_balance` / `suppliers.current_payable`. Those remain exclusively managed by your PostgreSQL triggers inside the same transaction.
- Deleting a sale (`DELETE /api/sales/:id`) automatically records an offsetting `SALE_RETURN` ledger entry if the sale had `khata_amount > 0`, keeping customer balances reconciled while respecting the append-only ledger trigger.
