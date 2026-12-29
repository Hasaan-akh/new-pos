-- Phase 4: enforce per-supplier invoice identity and protect supplier-ledger
-- references to purchase invoices. Run once after migrations 002-005.
BEGIN;

LOCK TABLE purchase_invoices, supplier_khata_ledger
    IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM purchase_invoices
         GROUP BY supplier_id, invoice_number
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION
            'Migration 006 stopped: duplicate invoice numbers exist for a supplier.';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM supplier_khata_ledger l
          LEFT JOIN purchase_invoices i
            ON i.supplier_id = l.supplier_id
           AND i.invoice_number = l.invoice_ref_number
         WHERE l.invoice_ref_number IS NOT NULL
           AND i.invoice_id IS NULL
    ) THEN
        RAISE EXCEPTION
            'Migration 006 stopped: supplier ledger contains invoice references with no matching supplier invoice.';
    END IF;
END;
$$;

ALTER TABLE purchase_invoices
    ADD CONSTRAINT uq_purchase_invoice_supplier_number
    UNIQUE (supplier_id, invoice_number);

ALTER TABLE supplier_khata_ledger
    ADD CONSTRAINT fk_supplier_ledger_invoice_ref
    FOREIGN KEY (supplier_id, invoice_ref_number)
    REFERENCES purchase_invoices (supplier_id, invoice_number)
    ON DELETE RESTRICT;

COMMIT;
