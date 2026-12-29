-- =============================================================================
-- 003_supplier_ledger_trigger.sql
-- Supplier khata ledger: the database computes the running balance and keeps
-- suppliers.current_payable correct, exactly like the customer ledger does.
-- Run ONCE in pgAdmin, as postgres, on your Kiryana database.
-- =============================================================================
--   Sign rule (positive = the shop owes the supplier):
--     STOCK_PURCHASE_CREDIT, OPENING_BALANCE  increase the amount owed
--     CASH_PAYMENT, PURCHASE_RETURN           decrease the amount owed
--   Whatever the client sends for running_balance is ignored.
--   A CASH_PAYMENT may not be larger than what is currently owed.

CREATE FUNCTION fn_supplier_ledger_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_payable NUMERIC;
    v_new     NUMERIC;
BEGIN
    SELECT current_payable
      INTO v_payable
      FROM public.suppliers
     WHERE supplier_id = NEW.supplier_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Supplier % does not exist', NEW.supplier_id
            USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NEW.txn_type IN ('STOCK_PURCHASE_CREDIT', 'OPENING_BALANCE') THEN
        v_new := v_payable + NEW.amount;
    ELSE
        v_new := v_payable - NEW.amount;
    END IF;

    IF NEW.txn_type = 'CASH_PAYMENT' AND v_new < 0 THEN
        RAISE EXCEPTION 'Payment of % is more than the % currently owed to supplier %',
            NEW.amount, v_payable, NEW.supplier_id
            USING ERRCODE = 'check_violation';
    END IF;

    UPDATE public.suppliers
       SET current_payable = v_new,
           updated_at      = CURRENT_TIMESTAMP
     WHERE supplier_id = NEW.supplier_id;

    NEW.running_balance := v_new;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_supplier_ledger_before_insert
    BEFORE INSERT ON supplier_khata_ledger
    FOR EACH ROW EXECUTE FUNCTION fn_supplier_ledger_before_insert();

-- The supplier ledger is append-only, even for the admin. Corrections are made
-- by adding an offsetting entry.
CREATE FUNCTION fn_supplier_ledger_block_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'supplier_khata_ledger is append-only: % is not allowed. Add an offsetting entry instead.', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER trg_supplier_ledger_no_change
    BEFORE UPDATE OR DELETE ON supplier_khata_ledger
    FOR EACH ROW EXECUTE FUNCTION fn_supplier_ledger_block_changes();

CREATE TRIGGER trg_supplier_ledger_no_truncate
    BEFORE TRUNCATE ON supplier_khata_ledger
    FOR EACH STATEMENT EXECUTE FUNCTION fn_supplier_ledger_block_changes();
