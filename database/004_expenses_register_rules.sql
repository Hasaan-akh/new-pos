-- =============================================================================
-- 004_expenses_register_rules.sql
-- Phase 1: constraints and closed-day immutability triggers for
-- daily_shop_expenses and daily_cash_register.
-- Run ONCE in pgAdmin/psql, as postgres, on your Kiryana database.
-- =============================================================================

-- 1. Constrain closed register fields.
ALTER TABLE daily_cash_register
    ADD CONSTRAINT chk_register_actual_cash
    CHECK (actual_cash_counted IS NULL OR actual_cash_counted >= 0);

ALTER TABLE daily_cash_register
    ADD CONSTRAINT chk_register_closed_fields
    CHECK (
        status = 'OPEN'
        OR (
            actual_cash_counted IS NOT NULL
            AND shortage_overage_amount IS NOT NULL
            AND closed_at IS NOT NULL
            AND closed_by_user_id IS NOT NULL
        )
    );

-- 2. Closed register days cannot be edited, deleted, or truncated.
--    Also prevents altering register_date or opening metadata once created.
CREATE FUNCTION fn_daily_cash_register_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'TRUNCATE' THEN
        RAISE EXCEPTION 'daily_cash_register cannot be truncated.'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF OLD.status = 'CLOSED' THEN
        RAISE EXCEPTION 'Register for % is CLOSED and cannot be modified. Enter corrections as petty cash in/out on the next day.',
            OLD.register_date
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.register_date IS DISTINCT FROM OLD.register_date
           OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
           OR NEW.opened_by_user_id IS DISTINCT FROM OLD.opened_by_user_id THEN
            RAISE EXCEPTION 'Register date and opening metadata cannot be altered.'
                USING ERRCODE = 'restrict_violation';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_daily_cash_register_guard
    BEFORE UPDATE OR DELETE ON daily_cash_register
    FOR EACH ROW EXECUTE FUNCTION fn_daily_cash_register_guard();

CREATE TRIGGER trg_daily_cash_register_no_truncate
    BEFORE TRUNCATE ON daily_cash_register
    FOR EACH STATEMENT EXECUTE FUNCTION fn_daily_cash_register_guard();

-- 3. Expenses cannot be added, edited, or deleted for a date whose register is CLOSED.
--    Uses FOR SHARE on daily_cash_register so concurrent closing serializes safely.
CREATE FUNCTION fn_daily_shop_expenses_block_closed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_status public.register_status_type;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        SELECT status INTO v_status
          FROM public.daily_cash_register
         WHERE register_date = OLD.expense_date
           FOR SHARE;

        IF v_status = 'CLOSED' THEN
            RAISE EXCEPTION 'Register for % is CLOSED; expenses on a closed day cannot be modified.',
                OLD.expense_date
                USING ERRCODE = 'restrict_violation';
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        IF TG_OP = 'INSERT' OR NEW.expense_date IS DISTINCT FROM OLD.expense_date THEN
            SELECT status INTO v_status
              FROM public.daily_cash_register
             WHERE register_date = NEW.expense_date
               FOR SHARE;

            IF v_status = 'CLOSED' THEN
                RAISE EXCEPTION 'Register for % is CLOSED; cannot record an expense on a closed day.',
                    NEW.expense_date
                    USING ERRCODE = 'restrict_violation';
            END IF;
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_daily_shop_expenses_block_closed
    BEFORE INSERT OR UPDATE OR DELETE ON daily_shop_expenses
    FOR EACH ROW EXECUTE FUNCTION fn_daily_shop_expenses_block_closed();
