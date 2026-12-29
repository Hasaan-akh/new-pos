-- Phase 4: indexes for foreign-key lookups and invoice-reference joins.
-- Run once after migrations 006-007. Index creation can briefly block writes.

CREATE INDEX idx_product_batches_invoice_id
    ON product_batches (invoice_id);

CREATE INDEX idx_sale_items_batch_product
    ON sale_items (batch_id, product_id);

CREATE INDEX idx_stock_adjustments_supplier_ledger_id
    ON stock_adjustments (supplier_ledger_id)
    WHERE supplier_ledger_id IS NOT NULL;

CREATE INDEX idx_supplier_ledger_supplier_invoice_ref
    ON supplier_khata_ledger (supplier_id, invoice_ref_number)
    WHERE invoice_ref_number IS NOT NULL;
