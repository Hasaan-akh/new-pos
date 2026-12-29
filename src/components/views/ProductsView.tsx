import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { formatDate, formatMoney, formatQty } from '../../lib/format';
import type {
  LowStockProduct,
  PaginatedResponse,
  ProductBatchSummary,
  ProductDetail,
  ProductRow,
  UnitType,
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
} from '../ui/Primitives';

type Tab = 'all' | 'low-stock' | 'expiring';

const UNITS: UnitType[] = ['unit', 'kg', 'liter', 'gram', 'ml'];

export function ProductsView() {
  const { user, store } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const limit = 25;

  const [products, setProducts] = useState<ProductRow[]>([]);
  const [total, setTotal] = useState(0);
  const [lowStock, setLowStock] = useState<LowStockProduct[]>([]);
  const [expiring, setExpiring] = useState<ProductBatchSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [detailModal, setDetailModal] = useState<ProductDetail | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [formState, setFormState] = useState({
    productName: '',
    categoryName: '',
    barcode: '',
    unitOfMeasure: 'unit' as UnitType,
    minStockThreshold: '5',
    isActive: true,
  });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const catRes = await apiRequest<{ data: string[] }>('/products/categories');
      setCategories(catRes.data);

      if (tab === 'all') {
        const res = await apiRequest<PaginatedResponse<ProductRow>>('/products', {
          query: {
            limit,
            offset,
            search: search.trim() || undefined,
            category: category || undefined,
          },
        });
        setProducts(res.data);
        setTotal(res.pagination.total);
      } else if (tab === 'low-stock') {
        const res = await apiRequest<{ data: LowStockProduct[] }>('/products/low-stock');
        setLowStock(res.data);
      } else {
        const res = await apiRequest<{ data: ProductBatchSummary[] }>('/products/expiring', {
          query: { days: 60, includeExpired: true },
        });
        setExpiring(res.data);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load products.');
    } finally {
      setLoading(false);
    }
  }, [tab, search, category, offset]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 150);
    return () => clearTimeout(timer);
  }, [load]);

  async function openDetail(productId: number) {
    setError(null);
    try {
      const res = await apiRequest<{ data: ProductDetail }>(`/products/${productId}`);
      setDetailModal(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load product batches.');
    }
  }

  function openCreate() {
    setEditing(null);
    setFormState({
      productName: '',
      categoryName: '',
      barcode: '',
      unitOfMeasure: 'unit',
      minStockThreshold: '5',
      isActive: true,
    });
    setFormOpen(true);
  }

  function openEdit(row: ProductRow) {
    setEditing(row);
    setFormState({
      productName: row.productName,
      categoryName: row.categoryName,
      barcode: row.barcode ?? '',
      unitOfMeasure: row.unitOfMeasure,
      minStockThreshold: String(row.minStockThreshold),
      isActive: row.isActive,
    });
    setFormOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        productName: formState.productName.trim(),
        categoryName: formState.categoryName.trim(),
        barcode: formState.barcode.trim() || null,
        unitOfMeasure: formState.unitOfMeasure,
        minStockThreshold: Number.parseFloat(formState.minStockThreshold) || 0,
        ...(editing ? { isActive: formState.isActive } : {}),
      };
      if (editing) {
        await apiRequest(`/products/${editing.productId}`, { method: 'PATCH', body: payload });
        setSuccess(`Updated ${payload.productName}.`);
      } else {
        await apiRequest('/products', { method: 'POST', body: payload });
        setSuccess(`Added ${payload.productName}.`);
      }
      setFormOpen(false);
      void load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save product.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SegmentedTabs<Tab>
          value={tab}
          onChange={(next) => {
            setTab(next);
            setOffset(0);
          }}
          options={[
            { value: 'all', label: 'All products' },
            { value: 'low-stock', label: 'Low stock' },
            { value: 'expiring', label: 'Expiring soon' },
          ]}
        />

        {isAdmin && (
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add product
          </Button>
        )}
      </div>

      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <Banner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {tab === 'all' && (
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1 max-w-md">
            <Search
              className="h-4 w-4 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
              placeholder="Search name or barcode"
              className="pl-9"
            />
          </div>
          <Select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setOffset(0);
            }}
            className="sm:w-[190px]"
          >
            <option value="">All categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </Select>
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : tab === 'all' ? (
        products.length === 0 ? (
          <EmptyState
            title="No products found"
            description="Add your first product or adjust your search filters."
            action={
              isAdmin ? (
                <Button size="sm" onClick={openCreate}>
                  Add product
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-left text-xs font-medium text-[#525d6d]">
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">FIFO price</th>
                  <th className="px-4 py-3 text-right">Stock</th>
                  <th className="px-4 py-3">Nearest expiry</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3]">
                {products.map((p) => (
                  <tr key={p.productId} className="hover:bg-[#f9fafb]">
                    <td className="px-4 py-3">
                      <p className="font-medium text-[#111827]">{p.productName}</p>
                      <p className="text-xs text-[#667085] font-mono">
                        {p.barcode ?? 'No barcode'} · {p.activeBatchCount} active{' '}
                        {p.activeBatchCount === 1 ? 'batch' : 'batches'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-[#374151]">{p.categoryName}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111827]">
                      {p.sellingPrice !== null ? formatMoney(p.sellingPrice, store.currency) : '—'}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums font-medium ${
                        p.totalStock <= 0
                          ? 'text-[#dc2626]'
                          : p.isLowStock
                            ? 'text-[#d97706]'
                            : 'text-[#111827]'
                      }`}
                    >
                      {formatQty(p.totalStock, p.unitOfMeasure)}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#525d6d] font-mono tabular-nums">
                      {formatDate(p.nearestExpiry)}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span
                        className={
                          !p.isActive
                            ? 'text-[#667085]'
                            : p.totalStock <= 0
                              ? 'text-[#dc2626] font-medium'
                              : p.isLowStock
                                ? 'text-[#d97706] font-medium'
                                : 'text-[#16a34a]'
                        }
                      >
                        {!p.isActive
                          ? 'Inactive'
                          : p.totalStock <= 0
                            ? 'Out of stock'
                            : p.isLowStock
                              ? 'Low stock'
                              : 'In stock'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void openDetail(p.productId)}
                        className="text-xs font-medium text-[#14532d] hover:underline mr-3 cursor-pointer"
                      >
                        Batches
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="text-xs font-medium text-[#374151] hover:underline cursor-pointer"
                        >
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar limit={limit} offset={offset} total={total} onPageChange={setOffset} />
          </div>
        )
      ) : tab === 'low-stock' ? (
        lowStock.length === 0 ? (
          <EmptyState
            title="Stock levels are healthy"
            description="No active products are currently at or below their minimum stock threshold."
          />
        ) : (
          <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-left text-xs font-medium text-[#525d6d]">
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Available</th>
                  <th className="px-4 py-3 text-right">Threshold</th>
                  <th className="px-4 py-3 text-right">Shortfall</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3]">
                {lowStock.map((p) => (
                  <tr key={p.productId} className="hover:bg-[#f9fafb]">
                    <td className="px-4 py-3 font-medium text-[#111827]">{p.productName}</td>
                    <td className="px-4 py-3 text-[#525d6d]">{p.categoryName}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#d97706] font-medium">
                      {formatQty(p.totalStock, p.unitOfMeasure)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#525d6d]">
                      {formatQty(p.minStockThreshold, p.unitOfMeasure)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#dc2626] font-medium">
                      {formatQty(Math.max(0, p.shortfall), p.unitOfMeasure)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : expiring.length === 0 ? (
        <EmptyState
          title="No expiring batches"
          description="No active stock batches expire within the next 60 days."
        />
      ) : (
        <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-left text-xs font-medium text-[#525d6d]">
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Batch</th>
                <th className="px-4 py-3 text-right">Remaining</th>
                <th className="px-4 py-3 text-right">Selling price</th>
                <th className="px-4 py-3">Expiry date</th>
                <th className="px-4 py-3 text-right">Days left</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef0f3]">
              {expiring.map((b) => (
                <tr key={b.batchId} className="hover:bg-[#f9fafb]">
                  <td className="px-4 py-3 font-medium text-[#111827]">{b.productName}</td>
                  <td className="px-4 py-3 font-mono text-xs text-[#525d6d]">{b.batchNumber}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatQty(b.currentQuantity, b.unitOfMeasure)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatMoney(b.sellingPrice, store.currency)}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-xs">
                    {formatDate(b.expiryDate)}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-mono tabular-nums font-medium ${
                      (b.daysUntilExpiry ?? 99) <= 0
                        ? 'text-[#dc2626]'
                        : (b.daysUntilExpiry ?? 99) <= 15
                          ? 'text-[#d97706]'
                          : 'text-[#374151]'
                    }`}
                  >
                    {(b.daysUntilExpiry ?? 0) <= 0 ? 'Expired' : `${b.daysUntilExpiry}d`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Batch Detail Modal */}
      <Modal
        open={Boolean(detailModal)}
        title={detailModal ? detailModal.productName : ''}
        subtitle={
          detailModal
            ? `${detailModal.categoryName} · ${detailModal.barcode ?? 'No barcode'} · ${formatQty(detailModal.totalStock ?? 0, detailModal.unitOfMeasure)} total`
            : undefined
        }
        onClose={() => setDetailModal(null)}
        size="lg"
      >
        {detailModal && detailModal.batches.length === 0 ? (
          <p className="text-sm text-[#525d6d]">No stock batches recorded for this product yet.</p>
        ) : detailModal ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#e4e7ec] text-left text-[#525d6d]">
                  <th className="py-2 pr-3 font-medium">Batch</th>
                  {isAdmin && <th className="py-2 pr-3 text-right font-medium">Cost</th>}
                  <th className="py-2 pr-3 text-right font-medium">Selling price</th>
                  <th className="py-2 pr-3 text-right font-medium">Remaining</th>
                  <th className="py-2 pr-3 font-medium">Expiry</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3]">
                {detailModal.batches.map((b) => (
                  <tr key={b.batchId}>
                    <td className="py-2.5 pr-3 font-mono font-medium text-[#111827]">
                      {b.batchNumber}
                    </td>
                    {isAdmin && (
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#525d6d]">
                        {b.purchasePrice !== undefined ? formatMoney(b.purchasePrice, store.currency) : '—'}
                      </td>
                    )}
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#111827]">
                      {formatMoney(b.sellingPrice, store.currency)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {formatQty(b.currentQuantity, detailModal.unitOfMeasure)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-[#525d6d]">
                      {formatDate(b.expiryDate)}
                    </td>
                    <td className="py-2.5 text-[#525d6d]">
                      {b.isActive ? (b.currentQuantity > 0 ? 'Active' : 'Empty') : 'Inactive'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Modal>

      {/* Add/Edit Product Modal */}
      <Modal
        open={formOpen}
        title={editing ? 'Edit product' : 'Add product'}
        onClose={() => setFormOpen(false)}
        size="md"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <Field label="Product name" htmlFor="prod-name" required>
            <Input
              id="prod-name"
              value={formState.productName}
              onChange={(e) => setFormState((s) => ({ ...s, productName: e.target.value }))}
              required
              maxLength={150}
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Category" htmlFor="prod-category" required>
              <Input
                id="prod-category"
                value={formState.categoryName}
                onChange={(e) => setFormState((s) => ({ ...s, categoryName: e.target.value }))}
                placeholder="e.g. Dairy, Grain"
                required
                maxLength={100}
              />
            </Field>
            <Field label="Barcode" htmlFor="prod-barcode">
              <Input
                id="prod-barcode"
                value={formState.barcode}
                onChange={(e) => setFormState((s) => ({ ...s, barcode: e.target.value }))}
                maxLength={50}
                className="font-mono"
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Unit of measure" htmlFor="prod-unit" required>
              <Select
                id="prod-unit"
                value={formState.unitOfMeasure}
                onChange={(e) => setFormState((s) => ({ ...s, unitOfMeasure: e.target.value as UnitType }))}
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Minimum stock alert" htmlFor="prod-threshold" required>
              <Input
                id="prod-threshold"
                type="number"
                step="0.001"
                min="0"
                value={formState.minStockThreshold}
                onChange={(e) => setFormState((s) => ({ ...s, minStockThreshold: e.target.value }))}
                required
                className="font-mono tabular-nums"
              />
            </Field>
          </div>
          {editing && (
            <label className="inline-flex items-center gap-2 text-sm text-[#374151] cursor-pointer">
              <input
                type="checkbox"
                checked={formState.isActive}
                onChange={(e) => setFormState((s) => ({ ...s, isActive: e.target.checked }))}
                className="h-4 w-4 accent-[#14532d]"
              />
              Product is active for sale
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save changes' : 'Create product'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
