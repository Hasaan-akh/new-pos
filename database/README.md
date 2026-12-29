# Kiryana POS Database Scripts

Run these scripts **in exact order** as `postgres` on an empty PostgreSQL 16 (or 10+) database:

```bash
psql -U postgres -d kiryana -v ON_ERROR_STOP=1 -f database/001_kiryana_pos_schema.sql
psql -U postgres -d kiryana -v ON_ERROR_STOP=1 -f database/002_app_users.sql
psql -U postgres -d kiryana -v ON_ERROR_STOP=1 -f database/003_supplier_ledger_trigger.sql
psql -U postgres -d kiryana -v ON_ERROR_STOP=1 -f database/004_expenses_register_rules.sql
psql -U postgres -d kiryana -v ON_ERROR_STOP=1 -f database/005_stock_corrections.sql
psql -U postgres -d kiryana -v ON_ERROR_STOP=1 -f database/006_invoice_reference_integrity.sql
psql -U postgres -d kiryana -v ON_ERROR_STOP=1 -f database/007_business_consistency_checks.sql
psql -U postgres -d kiryana -v ON_ERROR_STOP=1 -f database/008_fk_supporting_indexes.sql
```

Then set passwords for the two database login roles inside `psql`:

```sql
\password owner_admin
\password cashier_counter1
```

Optional (development/testing only — do **not** run in production):

```bash
psql -U postgres -d kiryana -v ON_ERROR_STOP=1 -f database/seed_demo.sql
```

## First Admin Account

After starting the server with PostgreSQL configured in `.env`, call `POST /api/auth/bootstrap` once to create the first `ADMIN` login account in `app_users`. The endpoint automatically locks itself once any account exists.

## Dual-Role RBAC Architecture

- Requests authenticated as `ADMIN` execute via the `owner_admin` (`role_admin`) pool.
- Requests authenticated as `CASHIER` execute via the `cashier_counter1` (`role_cashier`) pool.

This guarantees PostgreSQL column-level and table-level restrictions (such as hiding wholesale `purchase_price`, `unit_purchase_price`, suppliers, expenses, cash register, and `app_users`) are enforced at **both** the API layer and the database engine layer.
