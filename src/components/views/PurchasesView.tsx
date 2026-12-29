import React, { useCallback, useEffect, useState } from 'react';
import { Eye, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import {
  formatDate,
  formatMoney,
  formatQty,
  humanizeLabel,
  roundMoney,
  todayIso,
} from '../../lib/format';
import type {
  PaginatedResponse,
  ProductRow,
  PurchaseInvoiceDetail,
  PurchaseInvoiceRow,
  SupplierRow,
} from '../../types/pos';
import {
  Banner,
  Button,
  EmptyState,
  Field,
  Input,
  Modal,
  PaginationBar,
  Select,
  TableSkeleton,
  Textarea,
} from '../ui/Primitives';

const PAGE_SIZE = 25;

interface PurchaseLineDraft {
  id: string;
  productId: string;
  batchNumber: string;
  purchasePrice: string;
  sellingPrice: string;
  quantity: string;
  manufactureDate: string;
  expiryDate: string;
}

function emptyLine(index: number): PurchaseLineDraft {
  return {
    id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    productId: '',
    batchNumber: '',
    purchasePrice: '',
    sellingPrice: '',
    quantity: '',
    manufactureDate: '',
    expiryDate: '',
  };
}

export function PurchasesView() {
  const { store } = useAuth();
  const [rows, setRows] = useState<PurchaseInvoiceRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [supplierFilter, setSupplierFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Reference options
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [products, setProducts] = useState<ProductRow[]>([]);

  // Detail modal
  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<PurchaseInvoiceDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Receive Stock modal
  const [createOpen, setCreateOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayIso());
  const [paidAmount, setPaidAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PurchaseLineDraft[]>([emptyLine(1)]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadRefs = useCallback(async () => {
    try {
      const [supRes, prodRes] = await Promise.all([
        apiRequest<PaginatedResponse<SupplierRow>>('/suppliers', {
          query: { limit: 200, offset: 0 },
        }),
        apiRequest<PaginatedResponse<ProductRow>>('/products', {
          query: { limit: 200, offset: 0, activeOnly: true },
        }),
      ]);
      setSuppliers(supRes.data);
      setProducts(prodRes.data);
    } catch {
      // Errors will surface when opening the form or loading list
    }
  }, []);

  const loadPurchases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PaginatedResponse<PurchaseInvoiceRow>>('/purchases', {
        query: {
          limit: PAGE_SIZE,
          offset,
          supplierId: supplierFilter || undefined,
          paymentStatus: statusFilter || undefined,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
        },
      });
      setRows(res.data);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load purchase invoices.');
    } finally {
      setLoading(false);
    }
  }, [offset, supplierFilter, statusFilter, fromDate, toDate]);

  useEffect(() => {
    void loadRefs();
  }, [loadRefs]);

  useEffect(() => {
    void loadPurchases();
  }, [loadPurchases]);

  const openDetail = async (invoiceId: number) => {
    setDetailOpen(true);
    setDetail(null);
    setDetailLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ data: PurchaseInvoiceDetail }>(`/purchases/${invoiceId}`);
      setDetail(res.data);
    } catch (err) {
      setDetailOpen(false);
      setError(err instanceof ApiError ? err.message : 'Unable to load invoice details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const openReceiveStock = () => {
    setSupplierId(suppliers.find((s) => s.isActive)?.supplierId.toString() ?? '');
    setInvoiceNumber(`PINV-${todayIso().replaceAll('-', '')}-${String(Math.floor(Math.random() * 900) + 100)}`);
    setPurchaseDate(todayIso());
    setPaidAmount('0');
    setNotes('');
    setLines([emptyLine(1)]);
    setFormError(null);
    setCreateOpen(true);
  };

  const updateLine = (id: string, field: keyof PurchaseLineDraft, value: string) => {
    setLines((prev) =>
      prev.map((line) => (line.id === id ? { ...line, [field]: value } : line))
    );
  };

  const invoiceTotal = roundMoney(
    lines.reduce((sum, line) => {
      const price = Number(line.purchasePrice);
      const qty = Number(line.quantity);
      if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) return sum;
      return sum + roundMoney(price * qty);
    }, 0)
  );
  const parsedPaid = Number(paidAmount);
  const safePaid = Number.isFinite(parsedPaid) && parsedPaid >= 0 ? roundMoney(parsedPaid) : 0;
  const creditBalance = roundMoney(Math.max(0, invoiceTotal - safePaid));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!supplierId) {
      setFormError('Select a supplier.');
      return;
    }
    if (!invoiceNumber.trim()) {
      setFormError('Invoice number is required.');
      return;
    }
    if (lines.length === 0) {
      setFormError('Add at least one batch line.');
      return;
    }

    const items: Array<{
      productId: number;
      batchNumber: string;
      purchasePrice: number;
      sellingPrice: number;
      quantity: number;
      manufactureDate: string | null;
      expiryDate: string | null;
    }> = [];

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const label = `Row ${i + 1}`;
      if (!line.productId) {
        setFormError(`${label}: select a product.`);
        return;
      }
      if (!line.batchNumber.trim()) {
        setFormError(`${label}: batch number is required.`);
        return;
      }
      const pPrice = Number(line.purchasePrice);
      const sPrice = Number(line.sellingPrice);
      const qty = Number(line.quantity);
      if (!Number.isFinite(pPrice) || pPrice <= 0) {
        setFormError(`${label}: enter a valid purchase cost.`);
        return;
      }
      if (!Number.isFinite(sPrice) || sPrice <= 0) {
        setFormError(`${label}: enter a valid selling price.`);
        return;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        setFormError(`${label}: enter a quantity greater than zero.`);
        return;
      }
      if (line.manufactureDate && line.expiryDate && line.manufactureDate > line.expiryDate) {
        setFormError(`${label}: manufacture date cannot be after expiry date.`);
        return;
      }
      items.push({
        productId: Number(line.productId),
        batchNumber: line.batchNumber.trim(),
        purchasePrice: pPrice,
        sellingPrice: sPrice,
        quantity: qty,
        manufactureDate: line.manufactureDate || null,
        expiryDate: line.expiryDate || null,
      });
    }

    if (!Number.isFinite(parsedPaid) || parsedPaid < 0) {
      setFormError('Paid amount cannot be negative.');
      return;
    }
    if (safePaid > invoiceTotal) {
      setFormError('Paid amount cannot exceed the total invoice amount.');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/purchases', {
        method: 'POST',
        body: {
          supplierId: Number(supplierId),
          invoiceNumber: invoiceNumber.trim(),
          purchaseDate: purchaseDate || todayIso(),
          paidAmount: safePaid,
          notes: notes.trim() || null,
          items,
        },
      });
      setCreateOpen(false);
      setNotice(`Stock received under invoice ${invoiceNumber.trim()}.`);
      await loadPurchases();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save purchase invoice.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <p className="text-sm text-[#525d6d]">
          Record supplier invoices to add new product batches and update payable Khata automatically.
        </p>
        <Button onClick={openReceiveStock}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Receive Stock
        </Button>
      </div>

      {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice(null)} />}
      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-lg border border-[#e4e7ec] bg-white p-3.5">
        <Field label="Supplier" htmlFor="pf-supplier">
          <Select
            id="pf-supplier"
            value={supplierFilter}
            onChange={(e) => {
              setSupplierFilter(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All suppliers</option>
            {suppliers.map((s) => (
              <option key={s.supplierId} value={s.supplierId}>
                {s.companyName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Payment Status" htmlFor="pf-status">
          <Select
            id="pf-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All statuses</option>
            <option value="PAID">Paid</option>
            <option value="PARTIAL">Partial</option>
            <option value="CREDIT">Credit</option>
          </Select>
        </Field>
        <Field label="From Date" htmlFor="pf-from">
          <Input
            id="pf-from"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setOffset(0);
            }}
          />
        </Field>
        <Field label="To Date" htmlFor="pf-to">
          <Input
            id="pf-to"
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setOffset(0);
            }}
          />
        </Field>
      </div>

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No purchase invoices found"
          description="Record a supplier delivery to populate product batches and track credit payables."
          action={
            <Button onClick={openReceiveStock}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Receive Stock
            </Button>
          }
        />
      ) : (
        <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                  <th className="px-4 py-3">Invoice</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Batches</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Balance Due</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3] text-sm">
                {rows.map((inv) => {
                  const due = inv.balanceDue ?? roundMoney(inv.totalInvoiceAmount - inv.paidAmount);
                  return (
                    <tr key={inv.invoiceId} className="hover:bg-[#f9fafb]">
                      <td className="px-4 py-3 font-mono text-xs font-medium text-[#111827]">
                        {inv.invoiceNumber}
                      </td>
                      <td className="px-4 py-3 text-[#111827]">
                        {inv.supplierName ?? `Supplier #${inv.supplierId}`}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#525d6d]">
                        {formatDate(inv.purchaseDate)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#374151]">
                        {humanizeLabel(inv.paymentStatus)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#525d6d]">
                        {inv.batchCount ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111827]">
                        {formatMoney(inv.totalInvoiceAmount, store.currency)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono tabular-nums font-medium ${
                          due > 0 ? 'text-[#b45309]' : 'text-[#166534]'
                        }`}
                      >
                        {formatMoney(due, store.currency)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button variant="secondary" size="sm" onClick={() => void openDetail(inv.invoiceId)}>
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          View
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar
            limit={PAGE_SIZE}
            offset={offset}
            total={total}
            onPageChange={setOffset}
          />
        </div>
      )}

      {/* Invoice Detail Modal */}
      <Modal
        open={detailOpen}
        size="xl"
        title={detail ? `Purchase Invoice ${detail.invoiceNumber}` : 'Purchase Invoice'}
        subtitle={
          detail
            ? `${detail.supplierName ?? ''} · ${formatDate(detail.purchaseDate)} · ${humanizeLabel(detail.paymentStatus)}`
            : 'Loading batches...'
        }
        onClose={() => setDetailOpen(false)}
      >
        {detailLoading || !detail ? (
          <TableSkeleton rows={4} cols={5} />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-lg border border-[#e4e7ec] bg-[#f9fafb] p-4">
              <div>
                <p className="text-xs text-[#667085]">Total Amount</p>
                <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#111827]">
                  {formatMoney(detail.totalInvoiceAmount, store.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">Paid Amount</p>
                <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#166534]">
                  {formatMoney(detail.paidAmount, store.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">Balance Due</p>
                <p
                  className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
                    (detail.balanceDue ?? 0) > 0 ? 'text-[#b45309]' : 'text-[#111827]'
                  }`}
                >
                  {formatMoney(
                    detail.balanceDue ?? roundMoney(detail.totalInvoiceAmount - detail.paidAmount),
                    store.currency
                  )}
                </p>
              </div>
            </div>

            {detail.notes && (
              <p className="text-sm text-[#525d6d]">
                <span className="font-medium text-[#111827]">Notes:</span> {detail.notes}
              </p>
            )}

            <div className="rounded-lg border border-[#e4e7ec] overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-xs font-medium text-[#525d6d]">
                    <th className="px-3 py-2.5">Product</th>
                    <th className="px-3 py-2.5">Batch</th>
                    <th className="px-3 py-2.5 text-right">Cost</th>
                    <th className="px-3 py-2.5 text-right">Retail</th>
                    <th className="px-3 py-2.5 text-right">Received / Left</th>
                    <th className="px-3 py-2.5">Expiry</th>
                    <th className="px-3 py-2.5 text-right">Line Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef0f3]">
                  {detail.items.map((item) => (
                    <tr key={item.batchId}>
                      <td className="px-3 py-2.5 font-medium text-[#111827]">
                        {item.productName}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-[#374151]">
                        {item.batchNumber}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#525d6d]">
                        {formatMoney(item.purchasePrice, store.currency)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#111827]">
                        {formatMoney(item.sellingPrice, store.currency)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-xs text-[#374151]">
                        {formatQty(item.initialQuantity, item.unitOfMeasure)} /{' '}
                        {formatQty(item.currentQuantity)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-[#525d6d]">
                        {formatDate(item.expiryDate)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-[#111827]">
                        {formatMoney(item.lineTotalCost, store.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* Receive Stock Modal */}
      <Modal
        open={createOpen}
        size="xl"
        title="Receive Stock Invoice"
        subtitle="Any unpaid balance is automatically posted as credit on the supplier Khata ledger."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          {formError && <Banner tone="error" message={formError} />}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Field label="Supplier" htmlFor="pur-sup" required>
              <Select
                id="pur-sup"
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                required
              >
                <option value="">Select supplier...</option>
                {suppliers.map((s) => (
                  <option key={s.supplierId} value={s.supplierId}>
                    {s.companyName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Invoice Number" htmlFor="pur-inv" required>
              <Input
                id="pur-inv"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                className="font-mono"
                required
              />
            </Field>
            <Field label="Purchase Date" htmlFor="pur-date" required>
              <Input
                id="pur-date"
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                required
              />
            </Field>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#111827]">Batch Line Items</h3>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setLines((prev) => [...prev, emptyLine(prev.length + 1)])}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Line
              </Button>
            </div>

            {lines.map((line, idx) => {
              const pPrice = Number(line.purchasePrice);
              const qty = Number(line.quantity);
              const lineTotal =
                Number.isFinite(pPrice) && Number.isFinite(qty) && pPrice > 0 && qty > 0
                  ? roundMoney(pPrice * qty)
                  : 0;

              return (
                <div
                  key={line.id}
                  className="rounded-lg border border-[#e4e7ec] bg-[#f9fafb] p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#525d6d]">
                      Line {idx + 1} · Cost {formatMoney(lineTotal, store.currency)}
                    </span>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((item) => item.id !== line.id))}
                        className="inline-flex items-center gap-1 text-xs text-[#b91c1c] hover:underline cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <div className="lg:col-span-2">
                      <Field label="Product" required>
                        <Select
                          value={line.productId}
                          onChange={(e) => updateLine(line.id, 'productId', e.target.value)}
                          required
                        >
                          <option value="">Select product...</option>
                          {products.map((p) => (
                            <option key={p.productId} value={p.productId}>
                              {p.productName} ({p.unitOfMeasure})
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                    <Field label="Batch #" required>
                      <Input
                        value={line.batchNumber}
                        onChange={(e) => updateLine(line.id, 'batchNumber', e.target.value)}
                        placeholder="B-2026-01"
                        className="font-mono"
                        required
                      />
                    </Field>
                    <Field label="Quantity" required>
                      <Input
                        type="number"
                        min="0.001"
                        step="0.001"
                        value={line.quantity}
                        onChange={(e) => updateLine(line.id, 'quantity', e.target.value)}
                        placeholder="10"
                        className="font-mono tabular-nums"
                        required
                      />
                    </Field>
                    <Field label="Cost / Unit" required>
                      <Input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={line.purchasePrice}
                        onChange={(e) => updateLine(line.id, 'purchasePrice', e.target.value)}
                        placeholder="0.00"
                        className="font-mono tabular-nums"
                        required
                      />
                    </Field>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Field label="Selling Price / Unit" required>
                      <Input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={line.sellingPrice}
                        onChange={(e) => updateLine(line.id, 'sellingPrice', e.target.value)}
                        placeholder="0.00"
                        className="font-mono tabular-nums"
                        required
                      />
                    </Field>
                    <Field label="Manufacture Date">
                      <Input
                        type="date"
                        value={line.manufactureDate}
                        onChange={(e) => updateLine(line.id, 'manufactureDate', e.target.value)}
                      />
                    </Field>
                    <Field label="Expiry Date">
                      <Input
                        type="date"
                        value={line.expiryDate}
                        onChange={(e) => updateLine(line.id, 'expiryDate', e.target.value)}
                      />
                    </Field>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-[#e4e7ec] pt-4">
            <div className="space-y-3">
              <Field
                label={`Amount Paid Now (${store.currency})`}
                htmlFor="pur-paid"
                hint="Enter 0 for full credit, or click Pay Full below."
              >
                <Input
                  id="pur-paid"
                  type="number"
                  min="0"
                  step="0.01"
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </Field>
              <button
                type="button"
                onClick={() => setPaidAmount(invoiceTotal.toFixed(2))}
                className="text-xs font-medium text-[#14532d] hover:underline cursor-pointer"
              >
                Fill full invoice total ({formatMoney(invoiceTotal, store.currency)})
              </button>
              <Field label="Notes" htmlFor="pur-notes">
                <Textarea
                  id="pur-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Delivery slip or payment notes"
                />
              </Field>
            </div>

            <div className="rounded-lg border border-[#e4e7ec] bg-[#f9fafb] p-4 space-y-2 h-fit">
              <div className="flex items-center justify-between text-sm text-[#525d6d]">
                <span>Invoice Total</span>
                <span className="font-mono tabular-nums font-semibold text-[#111827]">
                  {formatMoney(invoiceTotal, store.currency)}
                </span>
              </div>
              <div className="flex items-center justify-between text-sm text-[#525d6d]">
                <span>Paid Now</span>
                <span className="font-mono tabular-nums text-[#166534]">
                  {formatMoney(safePaid, store.currency)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-[#e4e7ec] pt-2 text-sm">
                <span className="font-medium text-[#111827]">Posted to Supplier Khata</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    creditBalance > 0 ? 'text-[#b45309]' : 'text-[#111827]'
                  }`}
                >
                  {formatMoney(creditBalance, store.currency)}
                </span>
              </div>
              <p className="text-xs text-[#667085] pt-1">
                Payment status:{' '}
                <span className="font-medium text-[#374151]">
                  {invoiceTotal === 0
                    ? '—'
                    : safePaid === 0
                      ? 'Credit'
                      : safePaid >= invoiceTotal
                        ? 'Paid'
                        : 'Partial'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Receiving...' : 'Save Purchase Invoice'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
