import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatQty,
  humanizeLabel,
  roundMoney,
  toDateOnly,
} from '../../lib/format';
import type {
  PaginatedResponse,
  ProductBatchSummary,
  ProductRow,
  StockAdjustmentRow,
  StockAdjustmentType,
} from '../../types/pos';
import {
  Banner,
  Button,
  EmptyState,
  Field,
  Input,
  Modal,
  PaginationBar,
  SegmentedTabs,
  Select,
  TableSkeleton,
  Textarea,
} from '../ui/Primitives';

const PAGE_SIZE = 25;

type InventoryTab = 'batches' | 'adjustments';

export function InventoryView() {
  const { store } = useAuth();
  const [tab, setTab] = useState<InventoryTab>('batches');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [products, setProducts] = useState<ProductRow[]>([]);

  // Batches state
  const [batches, setBatches] = useState<ProductBatchSummary[]>([]);
  const [batchTotal, setBatchTotal] = useState(0);
  const [batchOffset, setBatchOffset] = useState(0);
  const [batchProductFilter, setBatchProductFilter] = useState('');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [expiringBefore, setExpiringBefore] = useState('');
  const [batchesLoading, setBatchesLoading] = useState(true);

  // Batch edit modal
  const [editingBatch, setEditingBatch] = useState<ProductBatchSummary | null>(null);
  const [editSellingPrice, setEditSellingPrice] = useState('');
  const [editMfgDate, setEditMfgDate] = useState('');
  const [editExpDate, setEditExpDate] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchFormError, setBatchFormError] = useState<string | null>(null);

  // Adjustments state
  const [adjustments, setAdjustments] = useState<StockAdjustmentRow[]>([]);
  const [adjTotal, setAdjTotal] = useState(0);
  const [adjOffset, setAdjOffset] = useState(0);
  const [adjTypeFilter, setAdjTypeFilter] = useState('');
  const [adjLoading, setAdjLoading] = useState(false);

  // Create adjustment modal
  const [adjModalOpen, setAdjModalOpen] = useState(false);
  const [adjBatch, setAdjBatch] = useState<ProductBatchSummary | null>(null);
  const [adjType, setAdjType] = useState<StockAdjustmentType>('DAMAGE');
  const [adjQuantity, setAdjQuantity] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [createSupplierReturn, setCreateSupplierReturn] = useState(false);
  const [returnAmount, setReturnAmount] = useState('');
  const [adjSaving, setAdjSaving] = useState(false);
  const [adjFormError, setAdjFormError] = useState<string | null>(null);

  useEffect(() => {
    void apiRequest<PaginatedResponse<ProductRow>>('/products', {
      query: { limit: 200, offset: 0 },
    })
      .then((res) => setProducts(res.data))
      .catch(() => undefined);
  }, []);

  const loadBatches = useCallback(async () => {
    setBatchesLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PaginatedResponse<ProductBatchSummary>>('/inventory/batches', {
        query: {
          limit: PAGE_SIZE,
          offset: batchOffset,
          productId: batchProductFilter || undefined,
          inStockOnly: inStockOnly ? true : undefined,
          expiringBefore: expiringBefore || undefined,
        },
      });
      setBatches(res.data);
      setBatchTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load product batches.');
    } finally {
      setBatchesLoading(false);
    }
  }, [batchOffset, batchProductFilter, inStockOnly, expiringBefore]);

  const loadAdjustments = useCallback(async () => {
    setAdjLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PaginatedResponse<StockAdjustmentRow>>(
        '/inventory/adjustments',
        {
          query: {
            limit: PAGE_SIZE,
            offset: adjOffset,
            adjustmentType: adjTypeFilter || undefined,
          },
        }
      );
      setAdjustments(res.data);
      setAdjTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load stock adjustments.');
    } finally {
      setAdjLoading(false);
    }
  }, [adjOffset, adjTypeFilter]);

  useEffect(() => {
    if (tab === 'batches') {
      void loadBatches();
    } else {
      void loadAdjustments();
    }
  }, [tab, loadBatches, loadAdjustments]);

  const openEditBatch = (batch: ProductBatchSummary) => {
    setEditingBatch(batch);
    setEditSellingPrice(batch.sellingPrice.toFixed(2));
    setEditMfgDate(toDateOnly(batch.manufactureDate));
    setEditExpDate(toDateOnly(batch.expiryDate));
    setEditActive(batch.isActive ?? true);
    setBatchFormError(null);
  };

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBatch) return;
    setBatchFormError(null);

    const price = Number(editSellingPrice);
    if (!Number.isFinite(price) || price <= 0) {
      setBatchFormError('Selling price must be greater than zero.');
      return;
    }
    if (editMfgDate && editExpDate && editMfgDate > editExpDate) {
      setBatchFormError('Manufacture date cannot be after expiry date.');
      return;
    }

    setBatchSaving(true);
    try {
      await apiRequest(`/inventory/batches/${editingBatch.batchId}`, {
        method: 'PATCH',
        body: {
          sellingPrice: price,
          manufactureDate: editMfgDate || null,
          expiryDate: editExpDate || null,
          isActive: editActive,
        },
      });
      setNotice(`Updated batch ${editingBatch.batchNumber}.`);
      setEditingBatch(null);
      await loadBatches();
    } catch (err) {
      setBatchFormError(err instanceof ApiError ? err.message : 'Unable to update batch.');
    } finally {
      setBatchSaving(false);
    }
  };

  const openAdjustModal = (batch: ProductBatchSummary) => {
    setAdjBatch(batch);
    setAdjType('DAMAGE');
    setAdjQuantity('');
    setAdjReason('');
    setCreateSupplierReturn(false);
    setReturnAmount('');
    setAdjFormError(null);
    setAdjModalOpen(true);
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjBatch || !adjBatch.productId) return;
    setAdjFormError(null);

    const absQty = Math.abs(Number(adjQuantity));
    if (!Number.isFinite(absQty) || absQty <= 0) {
      setAdjFormError('Enter a quantity greater than zero.');
      return;
    }
    if (adjReason.trim().length < 3) {
      setAdjFormError('Provide a brief reason (at least 3 characters).');
      return;
    }

    const signedQty = adjType === 'COUNT_INCREASE' ? absQty : -absQty;
    const payload: Record<string, unknown> = {
      batchId: adjBatch.batchId,
      productId: adjBatch.productId,
      adjustmentType: adjType,
      quantityChange: signedQty,
      reason: adjReason.trim(),
      createSupplierReturnEntry: adjType === 'PURCHASE_RETURN' && createSupplierReturn,
    };

    if (adjType === 'PURCHASE_RETURN' && createSupplierReturn && returnAmount.trim()) {
      const amt = Number(returnAmount);
      if (!Number.isFinite(amt) || amt <= 0) {
        setAdjFormError('Supplier return amount must be greater than zero.');
        return;
      }
      payload.returnAmount = amt;
    }

    setAdjSaving(true);
    try {
      await apiRequest('/inventory/adjustments', { method: 'POST', body: payload });
      setAdjModalOpen(false);
      setNotice(`Stock adjustment recorded for batch ${adjBatch.batchNumber}.`);
      await Promise.all([loadBatches(), loadAdjustments()]);
    } catch (err) {
      setAdjFormError(
        err instanceof ApiError ? err.message : 'Unable to record stock adjustment.'
      );
    } finally {
      setAdjSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <p className="text-sm text-[#525d6d]">
          Inspect FIFO product batches, adjust retail prices, and log audited stock corrections.
        </p>
        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'batches', label: 'Batches' },
            { value: 'adjustments', label: 'Stock Adjustments' },
          ]}
        />
      </div>

      {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice(null)} />}
      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

      {tab === 'batches' ? (
        <>
          <div className="flex flex-col lg:flex-row lg:items-end gap-3 rounded-lg border border-[#e4e7ec] bg-white p-3.5">
            <div className="flex-1 min-w-[200px]">
              <Field label="Product" htmlFor="inv-prod">
                <Select
                  id="inv-prod"
                  value={batchProductFilter}
                  onChange={(e) => {
                    setBatchProductFilter(e.target.value);
                    setBatchOffset(0);
                  }}
                >
                  <option value="">All products</option>
                  {products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.productName}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="sm:w-52">
              <Field label="Expiring On or Before" htmlFor="inv-exp">
                <Input
                  id="inv-exp"
                  type="date"
                  value={expiringBefore}
                  onChange={(e) => {
                    setExpiringBefore(e.target.value);
                    setBatchOffset(0);
                  }}
                />
              </Field>
            </div>
            <label className="inline-flex items-center gap-2 text-sm text-[#374151] whitespace-nowrap shrink-0 cursor-pointer pb-2 px-1">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => {
                  setInStockOnly(e.target.checked);
                  setBatchOffset(0);
                }}
                className="h-4 w-4 rounded border-[#d0d5dd] accent-[#14532d]"
              />
              In stock only
            </label>
          </div>

          {batchesLoading ? (
            <TableSkeleton rows={6} cols={7} />
          ) : batches.length === 0 ? (
            <EmptyState
              title="No matching batches"
              description="Adjust your filters or receive stock from Purchases to add new batches."
            />
          ) : (
            <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">Batch / Invoice</th>
                      <th className="px-4 py-3 text-right">Stock</th>
                      <th className="px-4 py-3 text-right">Cost</th>
                      <th className="px-4 py-3 text-right">Selling Price</th>
                      <th className="px-4 py-3">Expiry</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef0f3] text-sm">
                    {batches.map((b) => (
                      <tr key={b.batchId} className="hover:bg-[#f9fafb]">
                        <td className="px-4 py-3 font-medium text-[#111827]">
                          <div>{b.productName}</div>
                          <div className="text-xs font-normal text-[#667085]">
                            {b.isActive ? 'Active' : 'Inactive'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono text-xs text-[#111827]">{b.batchNumber}</div>
                          <div className="font-mono text-xs text-[#667085]">
                            {b.invoiceNumber || `INV #${b.invoiceId}`}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111827]">
                          {formatQty(b.currentQuantity, b.unitOfMeasure)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#525d6d]">
                          {b.purchasePrice !== undefined
                            ? formatMoney(b.purchasePrice, store.currency)
                            : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-[#111827]">
                          {formatMoney(b.sellingPrice, store.currency)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[#525d6d]">
                          {formatDate(b.expiryDate)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openAdjustModal(b)}
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              Adjust
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditBatch(b)}
                              aria-label={`Edit batch ${b.batchNumber}`}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              Edit
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                limit={PAGE_SIZE}
                offset={batchOffset}
                total={batchTotal}
                onPageChange={setBatchOffset}
              />
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-[#e4e7ec] bg-white p-3.5">
            <div className="sm:w-64">
              <Field label="Adjustment Type" htmlFor="adj-filter-type">
                <Select
                  id="adj-filter-type"
                  value={adjTypeFilter}
                  onChange={(e) => {
                    setAdjTypeFilter(e.target.value);
                    setAdjOffset(0);
                  }}
                >
                  <option value="">All types</option>
                  <option value="DAMAGE">Damage</option>
                  <option value="EXPIRED">Expired</option>
                  <option value="SHRINKAGE">Shrinkage</option>
                  <option value="COUNT_INCREASE">Count Increase</option>
                  <option value="COUNT_DECREASE">Count Decrease</option>
                  <option value="PURCHASE_RETURN">Purchase Return</option>
                </Select>
              </Field>
            </div>
            <p className="text-xs text-[#667085]">
              To log a new adjustment, switch to <strong className="text-[#374151]">Batches</strong>{' '}
              and click <strong className="text-[#374151]">Adjust</strong> on the batch row.
            </p>
          </div>

          {adjLoading ? (
            <TableSkeleton rows={6} cols={6} />
          ) : adjustments.length === 0 ? (
            <EmptyState
              title="No stock adjustments logged"
              description="Every damage, expiry, shrinkage, count correction, and supplier return appears here."
            />
          ) : (
            <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Product / Batch</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3 text-right">Change</th>
                      <th className="px-4 py-3 text-right">Before → After</th>
                      <th className="px-4 py-3">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef0f3] text-sm">
                    {adjustments.map((a) => (
                      <tr key={a.adjustmentId} className="hover:bg-[#f9fafb]">
                        <td className="px-4 py-3 font-mono text-xs text-[#525d6d] whitespace-nowrap">
                          {formatDateTime(a.createdAt)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#111827]">{a.productName}</div>
                          <div className="font-mono text-xs text-[#667085]">{a.batchNumber}</div>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-[#374151]">
                          {humanizeLabel(a.adjustmentType)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono tabular-nums font-medium ${
                            a.quantityChange > 0 ? 'text-[#166534]' : 'text-[#b91c1c]'
                          }`}
                        >
                          {a.quantityChange > 0 ? `+${formatQty(a.quantityChange)}` : formatQty(a.quantityChange)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-[#525d6d]">
                          {formatQty(a.quantityBefore)} → {formatQty(a.quantityAfter)}
                        </td>
                        <td className="px-4 py-3 text-xs text-[#374151]">{a.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                limit={PAGE_SIZE}
                offset={adjOffset}
                total={adjTotal}
                onPageChange={setAdjOffset}
              />
            </div>
          )}
        </>
      )}

      {/* Edit Batch Modal */}
      <Modal
        open={Boolean(editingBatch)}
        title={editingBatch ? `Edit Batch ${editingBatch.batchNumber}` : 'Edit Batch'}
        subtitle={
          editingBatch
            ? `${editingBatch.productName} · Stock ${formatQty(editingBatch.currentQuantity, editingBatch.unitOfMeasure)} (use Adjust to change quantity)`
            : undefined
        }
        onClose={() => setEditingBatch(null)}
      >
        <form onSubmit={handleSaveBatch} className="space-y-4">
          {batchFormError && <Banner tone="error" message={batchFormError} />}
          <Field label={`Selling Price (${store.currency})`} htmlFor="eb-price" required>
            <Input
              id="eb-price"
              type="number"
              min="0.01"
              step="0.01"
              value={editSellingPrice}
              onChange={(e) => setEditSellingPrice(e.target.value)}
              className="font-mono tabular-nums"
              required
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Manufacture Date" htmlFor="eb-mfg">
              <Input
                id="eb-mfg"
                type="date"
                value={editMfgDate}
                onChange={(e) => setEditMfgDate(e.target.value)}
              />
            </Field>
            <Field label="Expiry Date" htmlFor="eb-exp">
              <Input
                id="eb-exp"
                type="date"
                value={editExpDate}
                onChange={(e) => setEditExpDate(e.target.value)}
              />
            </Field>
          </div>
          <label className="inline-flex items-center gap-2 text-sm text-[#374151] cursor-pointer">
            <input
              type="checkbox"
              checked={editActive}
              onChange={(e) => setEditActive(e.target.checked)}
              className="h-4 w-4 rounded border-[#d0d5dd] accent-[#14532d]"
            />
            Batch is active for checkout
          </label>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => setEditingBatch(null)}
              disabled={batchSaving}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={batchSaving}>
              {batchSaving ? 'Saving...' : 'Save Batch'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal
        open={adjModalOpen}
        title={adjBatch ? `Adjust Stock — ${adjBatch.batchNumber}` : 'Adjust Stock'}
        subtitle={
          adjBatch
            ? `${adjBatch.productName} · Current stock ${formatQty(adjBatch.currentQuantity, adjBatch.unitOfMeasure)}`
            : undefined
        }
        onClose={() => setAdjModalOpen(false)}
      >
        <form onSubmit={handleCreateAdjustment} className="space-y-4">
          {adjFormError && <Banner tone="error" message={adjFormError} />}

          <Field label="Adjustment Type" htmlFor="adj-type" required>
            <Select
              id="adj-type"
              value={adjType}
              onChange={(e) => {
                const next = e.target.value as StockAdjustmentType;
                setAdjType(next);
                if (next !== 'PURCHASE_RETURN') {
                  setCreateSupplierReturn(false);
                }
              }}
            >
              <option value="DAMAGE">Damage (decreases stock)</option>
              <option value="EXPIRED">Expired (decreases stock)</option>
              <option value="SHRINKAGE">Shrinkage (decreases stock)</option>
              <option value="COUNT_DECREASE">Count Decrease (decreases stock)</option>
              <option value="COUNT_INCREASE">Count Increase (adds stock)</option>
              <option value="PURCHASE_RETURN">Purchase Return (decreases stock)</option>
            </Select>
          </Field>

          <Field
            label="Quantity"
            htmlFor="adj-qty"
            required
            hint={
              adjType === 'COUNT_INCREASE'
                ? 'Enter a positive number — it will be added to this batch.'
                : 'Enter a positive number — it will be deducted from this batch.'
            }
          >
            <Input
              id="adj-qty"
              type="number"
              min="0.001"
              step="0.001"
              value={adjQuantity}
              onChange={(e) => {
                setAdjQuantity(e.target.value);
                if (
                  adjType === 'PURCHASE_RETURN' &&
                  createSupplierReturn &&
                  adjBatch?.purchasePrice !== undefined
                ) {
                  const q = Number(e.target.value);
                  if (Number.isFinite(q) && q > 0) {
                    setReturnAmount(roundMoney(q * adjBatch.purchasePrice).toFixed(2));
                  }
                }
              }}
              placeholder="e.g. 2"
              className="font-mono tabular-nums"
              required
            />
          </Field>

          <Field label="Reason" htmlFor="adj-reason" required>
            <Textarea
              id="adj-reason"
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="Describe why stock is being adjusted"
              required
            />
          </Field>

          {adjType === 'PURCHASE_RETURN' && (
            <div className="space-y-3 rounded-lg border border-[#e4e7ec] bg-[#f9fafb] p-3.5">
              <label className="inline-flex items-center gap-2 text-sm text-[#111827] cursor-pointer">
                <input
                  type="checkbox"
                  checked={createSupplierReturn}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setCreateSupplierReturn(checked);
                    if (checked && adjBatch?.purchasePrice !== undefined) {
                      const q = Number(adjQuantity);
                      if (Number.isFinite(q) && q > 0) {
                        setReturnAmount(roundMoney(q * adjBatch.purchasePrice).toFixed(2));
                      }
                    }
                  }}
                  className="h-4 w-4 rounded border-[#d0d5dd] accent-[#14532d]"
                />
                Also record return credit on supplier Khata ledger
              </label>
              {createSupplierReturn && (
                <Field
                  label={`Return Credit Amount (${store.currency})`}
                  htmlFor="adj-ret-amt"
                  hint="Defaults to returned quantity multiplied by batch purchase cost."
                >
                  <Input
                    id="adj-ret-amt"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={returnAmount}
                    onChange={(e) => setReturnAmount(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </Field>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => setAdjModalOpen(false)}
              disabled={adjSaving}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={adjSaving}>
              {adjSaving ? 'Recording...' : 'Record Adjustment'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
