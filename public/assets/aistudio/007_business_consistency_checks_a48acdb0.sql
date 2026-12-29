-- Phase 4: add declarative consistency checks already followed by the API and
-- database triggers. Run once after migration 006.
BEGIN;

LOCK TABLE purchase_invoices, sales_transactions, product_batches, stock_adjustments
    IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM purchase_invoices
         WHERE paid_amount < 0 OR paid_amount > total_invoice_amount
    ) THEN
        RAISE EXCEPTION
            'Migration 007 stopped: purchase invoice payments are negative or exceed invoice totals.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM purchase_invoices
         WHERE NOT (
             (payment_status = 'CREDIT' AND paid_amount = 0)
             OR (payment_status = 'PARTIAL'
                 AND paid_amount > 0
                 AND paid_amount < total_invoice_amount)
             OR (payment_status = 'PAID'
                 AND total_invoice_amount > 0
                 AND paid_amount = total_invoice_amount)
         )
    ) THEN
        RAISE EXCEPTION
            'Migration 007 stopped: purchase invoice payment statuses do not match their amounts.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM sales_transactions
         WHERE subtotal_amount < discount_amount
            OR net_amount <> subtotal_amount - discount_amount
            OR cash_paid + khata_amount <> net_amount
    ) THEN
        RAISE EXCEPTION
            'Migration 007 stopped: sales transaction amounts do not reconcile.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM product_batches
         WHERE purchase_price <= 0
            OR selling_price <= 0
            OR initial_quantity <= 0
            OR (manufacture_date IS NOT NULL
                AND expiry_date IS NOT NULL
                AND manufacture_date > expiry_date)
    ) THEN
        RAISE EXCEPTION
            'Migration 007 stopped: product batches contain invalid prices, quantities, or date ranges.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM stock_adjustments
         WHERE NOT (
             (adjustment_type = 'COUNT_INCREASE' AND quantity_change > 0)
             OR (adjustment_type <> 'COUNT_INCREASE' AND quantity_change < 0)
         )
            OR quantity_after <> quantity_before + quantity_change
    ) THEN
        RAISE EXCEPTION
            'Migration 007 stopped: stock adjustment signs or before/after quantities do not reconcile.';
    END IF;
END;
$$;

ALTER TABLE purchase_invoices
    ADD CONSTRAINT chk_purchase_invoice_paid_amount
    CHECK (paid_amount >= 0 AND paid_amount <= total_invoice_amount),
    ADD CONSTRAINT chk_purchase_invoice_payment_status
    CHECK (
        (payment_status = 'CREDIT' AND paid_amount = 0)
        OR (payment_status = 'PARTIAL'
            AND paid_amount > 0
            AND paid_amount < total_invoice_amount)
        OR (payment_status = 'PAID'
            AND total_invoice_amount > 0
            AND paid_amount = total_invoice_amount)
    );

ALTER TABLE sales_transactions
    ADD CONSTRAINT chk_sales_discount_within_subtotal
    CHECK (subtotal_amount >= discount_amount),
    ADD CONSTRAINT chk_sales_net_amount
    CHECK (net_amount = subtotal_amount - discount_amount),
    ADD CONSTRAINT chk_sales_payment_split
    CHECK (cash_paid + khata_amount = net_amount);

ALTER TABLE product_batches
    ADD CONSTRAINT chk_batch_purchase_price_positive
    CHECK (purchase_price > 0),
    ADD CONSTRAINT chk_batch_selling_price_positive
    CHECK (selling_price > 0),
    ADD CONSTRAINT chk_batch_initial_quantity_positive
    CHECK (initial_quantity > 0),
    ADD CONSTRAINT chk_batch_manufacture_before_expiry
    CHECK (
        manufacture_date IS NULL
        OR expiry_date IS NULL
        OR manufacture_date <= expiry_date
    );

ALTER TABLE stock_adjustments
    ADD CONSTRAINT chk_stock_adjustment_quantity_sign
    CHECK (
        (adjustment_type = 'COUNT_INCREASE' AND quantity_change > 0)
        OR (adjustment_type <> 'COUNT_INCREASE' AND quantity_change < 0)
    ),
    ADD CONSTRAINT chk_stock_adjustment_quantity_reconciles
    CHECK (quantity_after = quantity_before + quantity_change);

COMMIT;
