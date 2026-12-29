-- =============================================================================
-- KIRYANA POS: DEMO DATA (for development and testing only)
-- =============================================================================
-- Run once, as postgres, after kiryana_pos_schema.sql. Do NOT load this into a
-- real shop database. It adds one supplier, one purchase invoice, two products
-- with three batches, and two customers.
-- =============================================================================

INSERT INTO suppliers (company_name, contact_person, phone_number)
VALUES ('Demo Wholesale Traders', 'Demo Contact', '0300-1111111');

INSERT INTO purchase_invoices (supplier_id, invoice_number, total_invoice_amount, paid_amount, payment_status, created_by_user_id)
SELECT supplier_id, 'DEMO-PUR-001', 10000.00, 10000.00, 'PAID', 1
  FROM suppliers WHERE phone_number = '0300-1111111';

INSERT INTO products (barcode, product_name, category_name, unit_of_measure, min_stock_threshold) VALUES
  ('DEMO-MILK', 'Demo Milk 1L', 'Dairy', 'unit', 10),
  ('DEMO-RICE', 'Demo Rice', 'Grain', 'kg', 20);

INSERT INTO product_batches
  (invoice_id, product_id, batch_number, purchase_price, selling_price, initial_quantity, current_quantity, expiry_date)
SELECT i.invoice_id, p.product_id, v.batch_number, v.cost, v.price, v.qty, v.qty, CURRENT_DATE + v.days
  FROM purchase_invoices i
  JOIN (VALUES
        ('DEMO-MILK', 'MILK-A', 80.00, 100.00, 500, 30),
        ('DEMO-MILK', 'MILK-B', 85.00, 105.00, 200, 60),
        ('DEMO-RICE', 'RICE-A', 50.00,  70.00, 1000, 365)
       ) AS v(barcode, batch_number, cost, price, qty, days) ON TRUE
  JOIN products p ON p.barcode = v.barcode
 WHERE i.invoice_number = 'DEMO-PUR-001';

INSERT INTO customers (full_name, phone_number, address) VALUES
  ('Demo Customer One', '0300-2222221', 'Demo street 1'),
  ('Demo Customer Two', '0300-2222222', 'Demo street 2');
