-- =============================================================================
-- KIRYANA POS: COMPLETE POSTGRESQL SCHEMA, BUSINESS-RULE TRIGGERS & SECURITY
-- =============================================================================
-- Tested on PostgreSQL 16. Needs PostgreSQL 10 or newer.
--
-- Run once, as the role that owns the database objects, against an empty
-- database:   psql -d kiryana -f kiryana_pos_schema.sql
--
-- Contents
--   1. ENUM types
--   2. Tables (11) and indexes
--   3. Business-rule functions and triggers (server-side stock, cost, balances)
--   4. Section 12: roles, privileges and login accounts
--
-- After the script runs, set a password for each login account from psql:
--   \password owner_admin
--   \password cashier_counter1
-- =============================================================================


-- =============================================================================
-- 1. CUSTOM ENUM TYPES
-- =============================================================================
CREATE TYPE unit_type            AS ENUM ('unit', 'kg', 'liter', 'gram', 'ml');
CREATE TYPE supplier_txn_type    AS ENUM ('STOCK_PURCHASE_CREDIT', 'CASH_PAYMENT',
                                          'PURCHASE_RETURN', 'OPENING_BALANCE');
CREATE TYPE customer_txn_type    AS ENUM ('SALE_CREDIT', 'CASH_PAYMENT',
                                          'SALE_RETURN', 'OPENING_BALANCE');
CREATE TYPE payment_mode_type    AS ENUM ('CASH', 'KHATA', 'SPLIT');
CREATE TYPE register_status_type AS ENUM ('OPEN', 'CLOSED');


-- =============================================================================
-- 2. TABLES
-- =============================================================================

-- Table 1: products
CREATE TABLE products (
    product_id          BIGSERIAL PRIMARY KEY,
    barcode             VARCHAR(50) UNIQUE,
    product_name        VARCHAR(150) NOT NULL,
    category_name       VARCHAR(100) NOT NULL,
    unit_of_measure     unit_type NOT NULL DEFAULT 'unit',
    min_stock_threshold DECIMAL(10,3) NOT NULL DEFAULT 5.000,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_products_barcode ON products(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX idx_products_name    ON products(product_name varchar_pattern_ops);

-- Table 2: suppliers
CREATE TABLE suppliers (
    supplier_id     BIGSERIAL PRIMARY KEY,
    company_name    VARCHAR(150) NOT NULL,
    contact_person  VARCHAR(100),
    phone_number    VARCHAR(20) UNIQUE NOT NULL,
    address         TEXT,
    current_payable DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_suppliers_phone   ON suppliers(phone_number);
CREATE INDEX idx_suppliers_company ON suppliers(company_name varchar_pattern_ops);

-- Table 3: purchase_invoices
CREATE TABLE purchase_invoices (
    invoice_id           BIGSERIAL PRIMARY KEY,
    supplier_id          BIGINT NOT NULL,
    invoice_number       VARCHAR(100) NOT NULL,
    total_invoice_amount DECIMAL(12,2) NOT NULL CHECK (total_invoice_amount >= 0),
    paid_amount          DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    payment_status       VARCHAR(20) NOT NULL DEFAULT 'CREDIT',
    purchase_date        DATE NOT NULL DEFAULT CURRENT_DATE,
    notes                TEXT,
    created_by_user_id   BIGINT NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_invoice_supplier
        FOREIGN KEY (supplier_id)
        REFERENCES suppliers(supplier_id)
        ON DELETE RESTRICT
);
CREATE INDEX idx_purchase_invoices_supplier ON purchase_invoices(supplier_id, purchase_date DESC);
CREATE INDEX idx_purchase_invoices_number   ON purchase_invoices(invoice_number);

-- Table 4: product_batches
-- Added: chk_batch_current_qty keeps stock from ever going negative.
CREATE TABLE product_batches (
    batch_id          BIGSERIAL PRIMARY KEY,
    invoice_id        BIGINT NOT NULL,
    product_id        BIGINT NOT NULL,
    batch_number      VARCHAR(100) NOT NULL,
    purchase_price    DECIMAL(10,2) NOT NULL,
    selling_price     DECIMAL(10,2) NOT NULL,
    initial_quantity  DECIMAL(10,3) NOT NULL,
    current_quantity  DECIMAL(10,3) NOT NULL,
    manufacture_date  DATE,
    expiry_date       DATE,
    is_active         BOOLEAN NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT uk_batch_product UNIQUE (batch_id, product_id),
    CONSTRAINT chk_batch_current_qty CHECK (current_quantity >= 0),
    CONSTRAINT fk_batch_invoice
        FOREIGN KEY (invoice_id)
        REFERENCES purchase_invoices(invoice_id)
        ON DELETE CASCADE,
    CONSTRAINT fk_batch_product
        FOREIGN KEY (product_id)
        REFERENCES products(product_id)
        ON DELETE RESTRICT
);
CREATE INDEX idx_batches_fifo   ON product_batches(product_id, expiry_date ASC)
    WHERE is_active = TRUE AND current_quantity > 0;
CREATE INDEX idx_batches_expiry ON product_batches(expiry_date)
    WHERE is_active = TRUE AND current_quantity > 0;

-- Table 5: supplier_khata_ledger
CREATE TABLE supplier_khata_ledger (
    ledger_id          BIGSERIAL PRIMARY KEY,
    supplier_id        BIGINT NOT NULL,
    txn_type           supplier_txn_type NOT NULL,
    amount             DECIMAL(12,2) NOT NULL CHECK (amount > 0),
    running_balance    DECIMAL(12,2) NOT NULL,
    invoice_ref_number VARCHAR(100),
    notes              TEXT,
    created_by_user_id BIGINT NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_supplier_ledger
        FOREIGN KEY (supplier_id)
        REFERENCES suppliers(supplier_id)
        ON DELETE RESTRICT
);
CREATE INDEX idx_supplier_ledger_history ON supplier_khata_ledger(supplier_id, created_at DESC);

-- Table 6: customers
CREATE TABLE customers (
    customer_id      BIGSERIAL PRIMARY KEY,
    full_name        VARCHAR(150) NOT NULL,
    phone_number     VARCHAR(20) UNIQUE NOT NULL,
    address          TEXT,
    max_credit_limit DECIMAL(10,2) NOT NULL DEFAULT 5000.00,
    current_balance  DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_customers_phone ON customers(phone_number);
CREATE INDEX idx_customers_name  ON customers(full_name varchar_pattern_ops);

-- Table 7: sales_transactions
CREATE TABLE sales_transactions (
    transaction_id  BIGSERIAL PRIMARY KEY,
    invoice_number  VARCHAR(100) UNIQUE NOT NULL,
    customer_id     BIGINT,
    cashier_user_id BIGINT NOT NULL,
    subtotal_amount DECIMAL(12,2) NOT NULL CHECK (subtotal_amount >= 0),
    discount_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00 CHECK (discount_amount >= 0),
    net_amount      DECIMAL(12,2) NOT NULL CHECK (net_amount >= 0),
    cash_paid       DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (cash_paid >= 0),
    khata_amount    DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (khata_amount >= 0),
    payment_mode    payment_mode_type NOT NULL DEFAULT 'CASH',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_sales_customer
        FOREIGN KEY (customer_id)
        REFERENCES customers(customer_id)
        ON DELETE RESTRICT
);
CREATE INDEX idx_sales_date     ON sales_transactions(created_at DESC);
CREATE INDEX idx_sales_customer ON sales_transactions(customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX idx_sales_invoice  ON sales_transactions(invoice_number);

-- Table 8: sale_items
CREATE TABLE sale_items (
    sale_item_id        BIGSERIAL PRIMARY KEY,
    transaction_id      BIGINT NOT NULL,
    product_id          BIGINT NOT NULL,
    batch_id            BIGINT NOT NULL,
    quantity_sold       DECIMAL(10,3) NOT NULL CHECK (quantity_sold > 0),
    unit_selling_price  DECIMAL(10,2) NOT NULL CHECK (unit_selling_price >= 0),
    unit_purchase_price DECIMAL(10,2) NOT NULL CHECK (unit_purchase_price >= 0),
    total_price         DECIMAL(12,2) NOT NULL CHECK (total_price >= 0),

    CONSTRAINT fk_item_transaction
        FOREIGN KEY (transaction_id)
        REFERENCES sales_transactions(transaction_id)
        ON DELETE CASCADE,
    CONSTRAINT fk_item_batch_product
        FOREIGN KEY (batch_id, product_id)
        REFERENCES product_batches(batch_id, product_id)
        ON DELETE RESTRICT
);
CREATE INDEX idx_sale_items_txn     ON sale_items(transaction_id);
CREATE INDEX idx_sale_items_product ON sale_items(product_id);

-- Table 9: customer_khata_ledger
CREATE TABLE customer_khata_ledger (
    ledger_id          BIGSERIAL PRIMARY KEY,
    customer_id        BIGINT NOT NULL,
    txn_type           customer_txn_type NOT NULL,
    amount             DECIMAL(12,2) NOT NULL CHECK (amount > 0),
    running_balance    DECIMAL(12,2) NOT NULL,
    sale_invoice_id    BIGINT,
    notes              TEXT,
    created_by_user_id BIGINT NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_customer_ledger
        FOREIGN KEY (customer_id)
        REFERENCES customers(customer_id)
        ON DELETE RESTRICT,
    CONSTRAINT fk_customer_ledger_invoice
        FOREIGN KEY (sale_invoice_id)
        REFERENCES sales_transactions(transaction_id)
        ON DELETE SET NULL
);
CREATE INDEX idx_customer_ledger_history ON customer_khata_ledger(customer_id, created_at DESC);
CREATE INDEX idx_customer_ledger_invoice ON customer_khata_ledger(sale_invoice_id)
    WHERE sale_invoice_id IS NOT NULL;

-- Table 10: daily_shop_expenses
CREATE TABLE daily_shop_expenses (
    expense_id         BIGSERIAL PRIMARY KEY,
    expense_category   VARCHAR(100) NOT NULL,
    amount             DECIMAL(10,2) NOT NULL CHECK (amount > 0),
    payment_mode       VARCHAR(20) NOT NULL DEFAULT 'CASH',
    description        TEXT,
    expense_date       DATE NOT NULL DEFAULT CURRENT_DATE,
    created_by_user_id BIGINT NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_expenses_date     ON daily_shop_expenses(expense_date DESC);
CREATE INDEX idx_expenses_category ON daily_shop_expenses(expense_category);

-- Table 11: daily_cash_register
CREATE TABLE daily_cash_register (
    register_id              BIGSERIAL PRIMARY KEY,
    register_date            DATE UNIQUE NOT NULL DEFAULT CURRENT_DATE,
    opening_balance          DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (opening_balance >= 0),
    total_cash_sales         DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (total_cash_sales >= 0),
    total_customer_recovery  DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (total_customer_recovery >= 0),
    total_supplier_payments  DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (total_supplier_payments >= 0),
    total_expenses           DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (total_expenses >= 0),
    petty_cash_in            DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (petty_cash_in >= 0),
    petty_cash_out           DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (petty_cash_out >= 0),
    expected_closing_balance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    actual_cash_counted      DECIMAL(12,2),
    shortage_overage_amount  DECIMAL(10,2),
    status                   register_status_type NOT NULL DEFAULT 'OPEN',
    opened_at                TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at                TIMESTAMPTZ,
    opened_by_user_id        BIGINT NOT NULL,
    closed_by_user_id        BIGINT
);
CREATE INDEX idx_register_date ON daily_cash_register(register_date DESC);


-- =============================================================================
-- 3. BUSINESS-RULE FUNCTIONS AND TRIGGERS
-- =============================================================================
-- Why these exist: the cashier role has no UPDATE right on product_batches or
-- customers, and cannot read wholesale cost. So stock deduction, cost snapshots
-- and customer balances are done by the database itself, inside the same
-- transaction as the sale. The application must NOT also deduct stock or update
-- customers.current_balance, or the change would be applied twice.
--
-- Hardening applied to every SECURITY DEFINER function below:
--   * SET search_path = pg_catalog, pg_temp, and every object name is schema-
--     qualified (public.*), so nobody can hijack a name by creating look-alike
--     objects in another schema.
--   * No dynamic SQL.
--   * EXECUTE is revoked from PUBLIC in Section 4.
-- -----------------------------------------------------------------------------

-- 3.1 Helper: take stock out of one batch. Atomic (single UPDATE locks the row),
--     so two cashiers cannot both sell the last unit. Returns the batch's
--     wholesale cost. Internal helper, called only from the trigger functions.
CREATE FUNCTION fn_deduct_batch_stock(p_batch_id BIGINT, p_product_id BIGINT, p_qty NUMERIC)
RETURNS NUMERIC
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_cost      NUMERIC;
    v_active    BOOLEAN;
    v_available NUMERIC;
BEGIN
    UPDATE public.product_batches
       SET current_quantity = current_quantity - p_qty
     WHERE batch_id = p_batch_id
       AND product_id = p_product_id
       AND is_active
       AND current_quantity >= p_qty
    RETURNING purchase_price INTO v_cost;

    IF FOUND THEN
        RETURN v_cost;
    END IF;

    SELECT is_active, current_quantity INTO v_active, v_available
      FROM public.product_batches
     WHERE batch_id = p_batch_id AND product_id = p_product_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Batch % does not exist for product %', p_batch_id, p_product_id
            USING ERRCODE = 'foreign_key_violation';
    ELSIF NOT v_active THEN
        RAISE EXCEPTION 'Batch % is inactive', p_batch_id
            USING ERRCODE = 'check_violation';
    ELSE
        RAISE EXCEPTION 'Insufficient stock in batch %: requested %, available %',
            p_batch_id, p_qty, v_available
            USING ERRCODE = 'check_violation';
    END IF;
END;
$$;

-- 3.2 sale_items INSERT: deduct stock and stamp the wholesale cost.
--     Whatever the client sends for unit_purchase_price is ignored.
CREATE FUNCTION fn_sale_items_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    NEW.unit_purchase_price := public.fn_deduct_batch_stock(NEW.batch_id, NEW.product_id, NEW.quantity_sold);
    RETURN NEW;
END;
$$;

-- 3.3 sale_items UPDATE (admin only): keep stock in step with edits.
CREATE FUNCTION fn_sale_items_before_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_cost NUMERIC;
BEGIN
    IF NEW.batch_id      IS DISTINCT FROM OLD.batch_id
    OR NEW.product_id    IS DISTINCT FROM OLD.product_id
    OR NEW.quantity_sold IS DISTINCT FROM OLD.quantity_sold THEN

        UPDATE public.product_batches
           SET current_quantity = current_quantity + OLD.quantity_sold
         WHERE batch_id = OLD.batch_id AND product_id = OLD.product_id;

        v_cost := public.fn_deduct_batch_stock(NEW.batch_id, NEW.product_id, NEW.quantity_sold);

        IF NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
            NEW.unit_purchase_price := v_cost;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- 3.4 sale_items DELETE (admin, or cascade from sales_transactions): put the
--     stock back so deleting a sale never leaves stock understated.
CREATE FUNCTION fn_sale_items_after_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    UPDATE public.product_batches
       SET current_quantity = current_quantity + OLD.quantity_sold
     WHERE batch_id = OLD.batch_id AND product_id = OLD.product_id;
    RETURN OLD;
END;
$$;

CREATE TRIGGER trg_sale_items_before_insert
    BEFORE INSERT ON sale_items
    FOR EACH ROW EXECUTE FUNCTION fn_sale_items_before_insert();

CREATE TRIGGER trg_sale_items_before_update
    BEFORE UPDATE ON sale_items
    FOR EACH ROW EXECUTE FUNCTION fn_sale_items_before_update();

CREATE TRIGGER trg_sale_items_after_delete
    AFTER DELETE ON sale_items
    FOR EACH ROW EXECUTE FUNCTION fn_sale_items_after_delete();

-- 3.5 customer_khata_ledger INSERT: compute running_balance, enforce the credit
--     limit and update customers.current_balance. The customer row is locked
--     (FOR UPDATE), so concurrent entries cannot corrupt the balance.
--     Sign rule (positive = customer owes the shop):
--       SALE_CREDIT, OPENING_BALANCE  increase the balance
--       CASH_PAYMENT, SALE_RETURN     decrease the balance
--     Whatever the client sends for running_balance is ignored.
CREATE FUNCTION fn_customer_ledger_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_balance NUMERIC;
    v_limit   NUMERIC;
    v_new     NUMERIC;
BEGIN
    SELECT current_balance, max_credit_limit
      INTO v_balance, v_limit
      FROM public.customers
     WHERE customer_id = NEW.customer_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer % does not exist', NEW.customer_id
            USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NEW.txn_type IN ('SALE_CREDIT', 'OPENING_BALANCE') THEN
        v_new := v_balance + NEW.amount;
    ELSE
        v_new := v_balance - NEW.amount;
    END IF;

    IF NEW.txn_type = 'SALE_CREDIT' AND v_new > v_limit THEN
        RAISE EXCEPTION 'Credit limit exceeded for customer %: balance would be %, limit is %',
            NEW.customer_id, v_new, v_limit
            USING ERRCODE = 'check_violation';
    END IF;

    UPDATE public.customers
       SET current_balance = v_new,
           updated_at      = CURRENT_TIMESTAMP
     WHERE customer_id = NEW.customer_id;

    NEW.running_balance := v_new;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_customer_ledger_before_insert
    BEFORE INSERT ON customer_khata_ledger
    FOR EACH ROW EXECUTE FUNCTION fn_customer_ledger_before_insert();

-- 3.6 customer_khata_ledger is append-only. Corrections are made by adding an
--     offsetting entry (for example a CASH_PAYMENT or SALE_RETURN).
--     The one allowed change is the foreign key's own ON DELETE SET NULL, which
--     detaches an entry from a deleted sale and touches nothing else.
CREATE FUNCTION fn_customer_ledger_block_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.sale_invoice_id IS NULL
           AND (NEW.ledger_id, NEW.customer_id, NEW.txn_type, NEW.amount, NEW.running_balance,
                NEW.notes, NEW.created_by_user_id, NEW.created_at)
               IS NOT DISTINCT FROM
               (OLD.ledger_id, OLD.customer_id, OLD.txn_type, OLD.amount, OLD.running_balance,
                OLD.notes, OLD.created_by_user_id, OLD.created_at) THEN
            RETURN NEW;
        END IF;
    END IF;

    RAISE EXCEPTION 'customer_khata_ledger is append-only: % is not allowed. Add an offsetting entry instead.', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER trg_customer_ledger_no_change
    BEFORE UPDATE OR DELETE ON customer_khata_ledger
    FOR EACH ROW EXECUTE FUNCTION fn_customer_ledger_block_changes();

CREATE TRIGGER trg_customer_ledger_no_truncate
    BEFORE TRUNCATE ON customer_khata_ledger
    FOR EACH STATEMENT EXECUTE FUNCTION fn_customer_ledger_block_changes();


-- =============================================================================
-- 4. SECTION 12: ROLE-BASED ACCESS CONTROL (RBAC) & SECURITY
-- =============================================================================
-- role_admin   : full control (store owner / manager).
-- role_cashier : billing only. Cannot see wholesale cost, supplier data,
--                expenses or the cash register, and cannot change past sales.
-- Everything not granted below is denied.

-- 4.1 Group roles (safe to re-run)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_admin') THEN
        CREATE ROLE role_admin NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
                               NOREPLICATION NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_cashier') THEN
        CREATE ROLE role_cashier NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
                                 NOREPLICATION NOBYPASSRLS;
    END IF;
END
$$;

-- 4.2 Schema access: nobody may create objects in public except its owner.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO role_admin, role_cashier;

-- 4.3 Functions are not executable by default. This also covers the
--     SECURITY DEFINER trigger functions above.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 4.4 role_admin: full privileges, now and on objects created later.
GRANT ALL PRIVILEGES ON ALL TABLES    IN SCHEMA public TO role_admin;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO role_admin;
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO role_admin;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES    TO role_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO role_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON FUNCTIONS TO role_admin;

-- 4.5 role_cashier: explicit, column-level grants only. New tables and
--     functions are NOT granted to the cashier automatically (deny by default).

-- Product catalog: read-only, retail details.
GRANT SELECT (product_id, barcode, product_name, category_name, unit_of_measure,
              min_stock_threshold, is_active)
    ON products TO role_cashier;

-- Batches: read-only, no wholesale purchase_price.
GRANT SELECT (batch_id, invoice_id, product_id, batch_number, selling_price,
              current_quantity, expiry_date, is_active)
    ON product_batches TO role_cashier;

-- Customers: look up and create profiles. The cashier cannot set a credit
-- limit or a balance; new profiles get the defaults (limit 5000.00, balance 0.00).
GRANT SELECT ON customers TO role_cashier;
GRANT INSERT (full_name, phone_number, address) ON customers TO role_cashier;

-- Customer khata ledger: view and add entries. running_balance is accepted but
-- recomputed by trigger; ledger_id and created_at are server-controlled.
GRANT SELECT ON customer_khata_ledger TO role_cashier;
GRANT INSERT (customer_id, txn_type, amount, running_balance, sale_invoice_id,
              notes, created_by_user_id)
    ON customer_khata_ledger TO role_cashier;

-- Sales header: view and create. transaction_id and created_at are server-controlled
-- (no backdating).
GRANT SELECT ON sales_transactions TO role_cashier;
GRANT INSERT (invoice_number, customer_id, cashier_user_id, subtotal_amount,
              discount_amount, net_amount, cash_paid, khata_amount, payment_mode)
    ON sales_transactions TO role_cashier;

-- Sale items: view and create, never the wholesale cost. unit_purchase_price is
-- filled in by trigger and cannot be read or written by the cashier.
GRANT SELECT (sale_item_id, transaction_id, product_id, batch_id, quantity_sold,
              unit_selling_price, total_price)
    ON sale_items TO role_cashier;
GRANT INSERT (transaction_id, product_id, batch_id, quantity_sold,
              unit_selling_price, total_price)
    ON sale_items TO role_cashier;

-- Sequences: only those behind the four tables the cashier inserts into.
GRANT USAGE, SELECT ON SEQUENCE customers_customer_id_seq              TO role_cashier;
GRANT USAGE, SELECT ON SEQUENCE customer_khata_ledger_ledger_id_seq    TO role_cashier;
GRANT USAGE, SELECT ON SEQUENCE sales_transactions_transaction_id_seq  TO role_cashier;
GRANT USAGE, SELECT ON SEQUENCE sale_items_sale_item_id_seq            TO role_cashier;

-- 4.6 Explicit restrictions (kept for clarity; these are already denied).
REVOKE UPDATE, DELETE ON sales_transactions FROM role_cashier;
REVOKE UPDATE, DELETE ON sale_items         FROM role_cashier;
REVOKE ALL ON suppliers             FROM role_cashier;
REVOKE ALL ON supplier_khata_ledger FROM role_cashier;
REVOKE ALL ON purchase_invoices     FROM role_cashier;
REVOKE ALL ON daily_shop_expenses   FROM role_cashier;
REVOKE ALL ON daily_cash_register   FROM role_cashier;

-- 4.7 Login accounts. No passwords are stored in this script. An account with no
-- password cannot log in with password authentication until one is set:
--     \password owner_admin
--     \password cashier_counter1
-- (\password hashes the password on the client, so it never appears in server
-- logs or in this file.)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owner_admin') THEN
        CREATE ROLE owner_admin LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
                                NOREPLICATION NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cashier_counter1') THEN
        CREATE ROLE cashier_counter1 LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
                                     NOREPLICATION NOBYPASSRLS;
    END IF;
END
$$;

GRANT role_admin   TO owner_admin;
GRANT role_cashier TO cashier_counter1;
