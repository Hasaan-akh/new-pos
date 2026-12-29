-- =============================================================================
-- 005_stock_corrections.sql
-- Phase 3: append-only stock_adjustments audit table and triggers for
-- batch stock corrections (damage, expiry, shrinkage, count fixes, returns).
-- Run ONCE in pgAdmin/psql, as postgres, on your Kiryana database.
-- =============================================================================

CREATE TYPE stock_adjustment_type AS ENUM (
    'DAMAGE',
    'EXPIRED',
    'SHRINKAGE',
    'COUNT_INCREASE',
    'COUNT_DECREASE',
    'PURCHASE_RETURN'
);

CREATE TABLE stock_adjustments (
    adjustment_id      BIGSERIAL PRIMARY KEY,
    batch_id           BIGINT NOT NULL,
    product_id         BIGINT NOT NULL,
    adjustment_type    stock_adjustment_type NOT NULL,
    quantity_change    DECIMAL(10,3) NOT NULL CHECK (quantity_change <> 0),
    quantity_before    DECIMAL(10,3) NOT NULL,
    quantity_after     DECIMAL(10,3) NOT NULL CHECK (quantity_after >= 0),
    reason             TEXT NOT NULL,
    supplier_ledger_id BIGINT,
    created_by_user_id BIGINT NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_adjustment_batch_product
        FOREIGN KEY (batch_id, product_id)
        REFERENCES product_batches(batch_id, product_id)
        ON DELETE RESTRICT,
    CONSTRAINT fk_adjustment_supplier_ledger
        FOREIGN KEY (supplier_ledger_id)
        REFERENCES supplier_khata_ledger(ledger_id)
        ON DELETE RESTRICT
);

CREATE INDEX idx_stock_adjustments_batch   ON stock_adjustments(batch_id, created_at DESC);
CREATE INDEX idx_stock_adjustments_product ON stock_adjustments(product_id, created_at DESC);

-- Atomically adjust product_batches.current_quantity and stamp before/after quantities.
-- Client-supplied quantity_before and quantity_after are ignored.
CREATE FUNCTION fn_stock_adjustments_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_before NUMERIC;
    v_after  NUMERIC;
BEGIN
    SELECT current_quantity
      INTO v_before
      FROM public.product_batches
     WHERE batch_id = NEW.batch_id
       AND product_id = NEW.product_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Batch % does not exist for product %', NEW.batch_id, NEW.product_id
            USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NEW.adjustment_type = 'COUNT_INCREASE' AND NEW.quantity_change <= 0 THEN
        RAISE EXCEPTION 'COUNT_INCREASE must have a positive quantity_change'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.adjustment_type <> 'COUNT_INCREASE' AND NEW.quantity_change >= 0 THEN
        RAISE EXCEPTION '% must have a negative quantity_change', NEW.adjustment_type
            USING ERRCODE = 'check_violation';
    END IF;

    v_after := v_before + NEW.quantity_change;
    IF v_after < 0 THEN
        RAISE EXCEPTION 'Insufficient stock in batch %: available %, requested change %',
            NEW.batch_id, v_before, NEW.quantity_change
            USING ERRCODE = 'check_violation';
    END IF;

    UPDATE public.product_batches
       SET current_quantity = v_after
     WHERE batch_id = NEW.batch_id
       AND product_id = NEW.product_id;

    NEW.quantity_before := v_before;
    NEW.quantity_after  := v_after;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_stock_adjustments_before_insert
    BEFORE INSERT ON stock_adjustments
    FOR EACH ROW EXECUTE FUNCTION fn_stock_adjustments_before_insert();

-- Audit log is append-only, even for the admin.
CREATE FUNCTION fn_stock_adjustments_block_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'stock_adjustments is append-only: % is not allowed. Record an offsetting adjustment instead.', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER trg_stock_adjustments_no_change
    BEFORE UPDATE OR DELETE ON stock_adjustments
    FOR EACH ROW EXECUTE FUNCTION fn_stock_adjustments_block_changes();

CREATE TRIGGER trg_stock_adjustments_no_truncate
    BEFORE TRUNCATE ON stock_adjustments
    FOR EACH STATEMENT EXECUTE FUNCTION fn_stock_adjustments_block_changes();

GRANT ALL PRIVILEGES ON stock_adjustments TO role_admin;
GRANT ALL PRIVILEGES ON SEQUENCE stock_adjustments_adjustment_id_seq TO role_admin;
REVOKE ALL ON stock_adjustments FROM role_cashier;
REVOKE ALL ON SEQUENCE stock_adjustments_adjustment_id_seq FROM role_cashier;
