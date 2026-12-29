# Kiryana POS Security Specification

## Data Invariants
1. Wholesale cost (`product_batches_cost`, `sale_item_costs`), suppliers, purchase invoices, supplier ledgers, expenses, cash registers, and stock adjustments are strictly ADMIN-only.
2. `customer_khata_ledger`, `supplier_khata_ledger`, and `stock_adjustments` are append-only: updates and deletes are forbidden even for ADMIN.
3. Once a `daily_cash_register` document has `status == 'CLOSED'`, it cannot be modified or deleted, and expenses for that `registerDate` cannot be created, updated, or deleted.
4. `sales_transactions` enforces `subtotalAmount >= discountAmount`, `netAmount == subtotalAmount - discountAmount`, and `cashPaid + khataAmount == netAmount`.
5. `purchase_invoices` enforces `0 <= paidAmount <= totalInvoiceAmount` and payment status matching (`CREDIT`, `PARTIAL`, `PAID`).
6. `stock_adjustments` enforces positive `quantityChange` only for `COUNT_INCREASE`, negative otherwise, and `quantityAfter == quantityBefore + quantityChange >= 0`.
7. Cashiers cannot self-assign `ADMIN` role, cannot set custom customer credit limits above default `5000`, cannot read wholesale costs, and cannot update/delete past sales.
8. All timestamps are validated against `request.time`, all strings enforce `.size()` limits, and all single-document IDs enforce `^[a-zA-Z0-9_\-]+$`.
9. Email-based bootstrapped admin checks strictly require `request.auth.token.email_verified == true`.

## Dirty Dozen Adversarial Payloads (must return PERMISSION_DENIED)
1. **Unverified admin email spoof**: `{ email: "alumniportal.uok@gmail.com", email_verified: false }` reading `/suppliers/sup-1`.
2. **Cashier reading wholesale cost**: Cashier calling `GET /product_batches_cost/batch-1` or `GET /sale_item_costs/item-1`.
3. **Cashier self-escalation**: Cashier writing `{ role: "ADMIN" }` to `/staff/{theirUid}`.
4. **Shadow field injection**: Creating a product with extra field `{ isVerified: true }`.
5. **Closed register mutation**: Admin updating `expectedClosingBalance` on a `daily_cash_register` doc where `status == "CLOSED"`.
6. **Expense on closed day**: Admin creating a `daily_shop_expenses` doc whose `expenseDate` points to a `CLOSED` register.
7. **Ledger tampering**: Admin sending `UPDATE` or `DELETE` to `/customer_khata_ledger/l1` or `/supplier_khata_ledger/l1`.
8. **Stock adjustment sign violation**: Creating `stock_adjustments` with `adjustmentType: "DAMAGE"` and `quantityChange: +5`.
9. **Cashier backdating/spoofing sale cashier ID**: Cashier creating sale with `cashierUserId: "other-uid"`.
10. **Cashier credit limit bypass**: Cashier creating customer with `maxCreditLimit: 999999` or `currentBalance: -500`.
11. **Sales math mismatch**: Creating sale with `subtotalAmount: 100, discountAmount: 10, netAmount: 50, cashPaid: 50, khataAmount: 0`.
12. **ID poisoning**: Accessing `/products/` with a 500-character junk ID containing spaces/slashes.
