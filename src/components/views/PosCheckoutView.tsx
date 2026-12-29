import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { formatMoney, formatQty, roundMoney, roundQty } from '../../lib/format';
import type {
  CustomerRow,
  PaginatedResponse,
  PaymentMode,
  ProductDetail,
  ProductRow,
  SaleDetail,
} from '../../types/pos';
import { ReceiptModal } from '../shared/ReceiptModal';
import { Banner, Button, EmptyState, Field, Input, SegmentedTabs, Select } from '../ui/Primitives';

interface CartItem {
  productId: number;
  productName: string;
  barcode: string | null;
  unitOfMeasure: string;
  unitPrice: number;
  availableStock: number;
  quantity: number;
}

export function PosCheckoutView() {
  const { store, user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [products, setProducts] = useState<ProductRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [discountInput, setDiscountInput] = useState('0');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [cashPaidInput, setCashPaidInput] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [receiptSale, setReceiptSale] = useState<SaleDetail | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoadingProducts(true);
    try {
      const [prodRes, catRes, custRes] = await Promise.all([
        apiRequest<PaginatedResponse<ProductRow>>('/products', {
          query: { activeOnly: true, limit: 150, search: search.trim() || undefined, category: categoryFilter || undefined },
        }),
        apiRequest<{ data: string[] }>('/products/categories'),
        apiRequest<PaginatedResponse<CustomerRow>>('/customers', {
          query: { activeOnly: true, limit: 200 },
        }),
      ]);
      setProducts(prodRes.data);
      setCategories(catRes.data);
      setCustomers(custRes.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load products.');
    } finally {
      setLoadingProducts(false);
    }
  }, [search, categoryFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadCatalog();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadCatalog]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const addProductToCart = (product: {
    productId: number;
    productName: string;
    barcode: string | null;
    unitOfMeasure: string;
    sellingPrice: number | null;
    totalStock: number;
  }) => {
    setError(null);
    if (product.totalStock <= 0 || product.sellingPrice === null) {
      setError(`${product.productName} is currently out of stock.`);
      return;
    }

    setCart((prev) => {
      const existing = prev.find((item) => item.productId === product.productId);
      if (existing) {
        const nextQty = roundQty(existing.quantity + 1);
        if (nextQty > product.totalStock) {
          setError(`Only ${formatQty(product.totalStock, product.unitOfMeasure)} available for ${product.productName}.`);
          return prev;
        }
        return prev.map((item) =>
          item.productId === product.productId ? { ...item, quantity: nextQty } : item
        );
      }
      return [
        ...prev,
        {
          productId: product.productId,
          productName: product.productName,
          barcode: product.barcode,
          unitOfMeasure: product.unitOfMeasure,
          unitPrice: product.sellingPrice ?? 0,
          availableStock: product.totalStock,
          quantity: 1,
        },
      ];
    });
  };

  async function handleBarcodeEnter(e: React.FormEvent) {
    e.preventDefault();
    const term = search.trim();
    if (!term) return;
    setError(null);
    try {
      const res = await apiRequest<{ data: ProductDetail }>(
        `/products/barcode/${encodeURIComponent(term)}`
      );
      const p = res.data;
      const fifoPrice = p.batches[0]?.sellingPrice ?? null;
      const avail = p.totalAvailableStock ?? p.batches.reduce((s, b) => s + b.currentQuantity, 0);
      addProductToCart({
        productId: p.productId,
        productName: p.productName,
        barcode: p.barcode,
        unitOfMeasure: p.unitOfMeasure,
        sellingPrice: fifoPrice,
        totalStock: avail,
      });
      setSearch('');
      setNotice(`Added ${p.productName} via barcode.`);
      setTimeout(() => setNotice(null), 2000);
    } catch {
      const firstMatch = products.find((p) => p.totalStock > 0);
      if (firstMatch) {
        addProductToCart(firstMatch);
      } else {
        setError(`No in-stock product matched "${term}".`);
      }
    }
  }

  function updateQty(productId: number, rawQty: number) {
    setError(null);
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      setCart((prev) => prev.filter((item) => item.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((item) => {
        if (item.productId !== productId) return item;
        if (rawQty > item.availableStock) {
          setError(`Only ${formatQty(item.availableStock, item.unitOfMeasure)} in stock for ${item.productName}.`);
          return item;
        }
        return { ...item, quantity: roundQty(rawQty) };
      })
    );
  }

  function updatePrice(productId: number, nextPrice: number) {
    if (!isAdmin || !Number.isFinite(nextPrice) || nextPrice <= 0) return;
    setCart((prev) =>
      prev.map((item) => (item.productId === productId ? { ...item, unitPrice: roundMoney(nextPrice) } : item))
    );
  }

  const subtotal = useMemo(
    () => roundMoney(cart.reduce((sum, item) => sum + roundMoney(item.unitPrice * item.quantity), 0)),
    [cart]
  );
  const discount = Math.max(0, roundMoney(Number.parseFloat(discountInput) || 0));
  const netTotal = Math.max(0, roundMoney(subtotal - discount));

  const selectedCustomer = useMemo(
    () => customers.find((c) => String(c.customerId) === selectedCustomerId) ?? null,
    [customers, selectedCustomerId]
  );

  const cashPaid =
    paymentMode === 'CASH'
      ? netTotal
      : paymentMode === 'KHATA'
        ? 0
        : Math.max(0, Math.min(netTotal, roundMoney(Number.parseFloat(cashPaidInput) || 0)));
  const khataAmount = paymentMode === 'CASH' ? 0 : roundMoney(netTotal - cashPaid);

  const creditAvailable = selectedCustomer
    ? roundMoney(selectedCustomer.maxCreditLimit - selectedCustomer.currentBalance)
    : 0;
  const exceedsCreditLimit = Boolean(
    selectedCustomer && khataAmount > 0 && khataAmount > creditAvailable
  );

  async function handleCheckout() {
    setError(null);
    setNotice(null);

    if (cart.length === 0) {
      setError('Add at least one item to the cart first.');
      return;
    }
    if (discount > subtotal) {
      setError('Discount cannot exceed subtotal.');
      return;
    }
    if (khataAmount > 0 && !selectedCustomerId) {
      setError('Select a customer account for KHATA or SPLIT credit sales.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        customerId: selectedCustomerId ? Number(selectedCustomerId) : null,
        discountAmount: discount,
        paymentMode,
        cashPaid,
        khataAmount,
        items: cart.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          ...(isAdmin ? { unitSellingPrice: item.unitPrice } : {}),
        })),
      };

      const res = await apiRequest<{ data: SaleDetail }>('/sales', {
        method: 'POST',
        body: payload,
      });

      // Enrich receipt with product names from current cart for instant thermal preview
      const nameById = new Map(cart.map((c) => [c.productId, c]));
      const enriched: SaleDetail = {
        ...res.data,
        customerName: selectedCustomer?.fullName ?? 'Walk-in Customer',
        items: res.data.items.map((item) => ({
          ...item,
          productName: nameById.get(item.productId)?.productName ?? `Product #${item.productId}`,
          unitOfMeasure: (nameById.get(item.productId)?.unitOfMeasure ?? 'unit') as SaleDetail['items'][number]['unitOfMeasure'],
        })),
      };

      setReceiptSale(enriched);
      setCart([]);
      setDiscountInput('0');
      setCashPaidInput('');
      setPaymentMode('CASH');
      setSelectedCustomerId('');
      setNotice(`Sale ${res.data.invoiceNumber} completed.`);
      void loadCatalog();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Checkout failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Product search & quick catalog */}
      <section className="xl:col-span-7 space-y-4">
        <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
          <form onSubmit={handleBarcodeEnter} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search
                className="h-4 w-4 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                ref={searchInputRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Scan barcode or search product name (press /)"
                aria-label="Scan barcode or search products"
                className="pl-9"
              />
            </div>
            <Select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="sm:w-[170px]"
            >
              <option value="">All categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>
            <Button type="submit" variant="secondary">
              Add match
            </Button>
          </form>
        </div>

        {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice(null)} />}

        {loadingProducts ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 rounded-lg border border-[#e4e7ec] bg-white animate-pulse"
              />
            ))}
          </div>
        ) : products.length === 0 ? (
          <EmptyState
            title="No matching products"
            description="Try a different search term or clear the category filter."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {products.map((product) => {
              const outOfStock = product.totalStock <= 0 || product.sellingPrice === null;
              return (
                <button
                  key={product.productId}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProductToCart(product)}
                  className={`text-left rounded-lg border p-4 transition-colors duration-150 ${
                    outOfStock
                      ? 'border-[#eef0f3] bg-[#f9fafb] opacity-60 cursor-not-allowed'
                      : 'border-[#e4e7ec] bg-white hover:border-[#14532d] hover:bg-[#f9fcfa] cursor-pointer'
                  }`}
                >
                  <p className="text-sm font-semibold text-[#111827] truncate">
                    {product.productName}
                  </p>
                  <p className="mt-0.5 text-xs text-[#667085] truncate">
                    {product.categoryName}
                    {product.barcode ? ` · ${product.barcode}` : ''}
                  </p>
                  <div className="mt-3 flex items-baseline justify-between gap-2">
                    <span className="font-mono tabular-nums text-sm font-semibold text-[#14532d]">
                      {product.sellingPrice !== null
                        ? formatMoney(product.sellingPrice, store.currency)
                        : '—'}
                    </span>
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        outOfStock
                          ? 'text-[#dc2626]'
                          : product.isLowStock
                            ? 'text-[#d97706]'
                            : 'text-[#525d6d]'
                      }`}
                    >
                      {outOfStock
                        ? 'Out of stock'
                        : formatQty(product.totalStock, product.unitOfMeasure)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Right: Cart & payment settlement */}
      <section className="xl:col-span-5 rounded-lg border border-[#e4e7ec] bg-white xl:sticky xl:top-20">
        <div className="flex items-center justify-between border-b border-[#e4e7ec] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">Current bill</h2>
            <p className="text-xs text-[#667085]">
              {cart.length} {cart.length === 1 ? 'item' : 'items'} · FIFO batch deduction
            </p>
          </div>
          {cart.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setCart([]);
                setDiscountInput('0');
                setCashPaidInput('');
              }}
            >
              Clear
            </Button>
          )}
        </div>

        <div className="divide-y divide-[#eef0f3] max-h-[300px] overflow-y-auto">
          {cart.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-[#667085]">
              Select a product or scan a barcode to start a bill.
            </div>
          ) : (
            cart.map((item) => {
              const lineTotal = roundMoney(item.unitPrice * item.quantity);
              return (
                <div key={item.productId} className="px-5 py-3 flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#111827] truncate">
                        {item.productName}
                      </p>
                      <p className="text-xs text-[#667085] font-mono tabular-nums">
                        {isAdmin ? (
                          <span className="inline-flex items-center gap-1">
                            <span>Rate:</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              aria-label={`Unit price for ${item.productName}`}
                              value={item.unitPrice}
                              onChange={(e) => updatePrice(item.productId, Number.parseFloat(e.target.value))}
                              className="w-20 rounded border border-[#d0d5dd] px-1.5 py-0.5 text-xs text-[#111827] tabular-nums"
                            />
                          </span>
                        ) : (
                          `${formatMoney(item.unitPrice, store.currency)} / ${item.unitOfMeasure}`
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono tabular-nums text-sm font-semibold text-[#111827]">
                        {formatMoney(lineTotal, store.currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.productId, 0)}
                        aria-label={`Remove ${item.productName}`}
                        className="rounded p-1 text-[#667085] hover:bg-[#fef2f2] hover:text-[#dc2626] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="inline-flex items-center rounded border border-[#d0d5dd]">
                      <button
                        type="button"
                        aria-label={`Decrease quantity of ${item.productName}`}
                        onClick={() => updateQty(item.productId, roundQty(item.quantity - 1))}
                        className="px-2 py-1 text-[#374151] hover:bg-[#f2f4f7] cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <input
                        type="number"
                        step="any"
                        min="0.001"
                        aria-label={`Quantity for ${item.productName}`}
                        value={item.quantity}
                        onChange={(e) => updateQty(item.productId, Number.parseFloat(e.target.value))}
                        className="w-16 border-x border-[#d0d5dd] py-1 text-center text-xs font-mono tabular-nums text-[#111827] focus:outline-none"
                      />
                      <button
                        type="button"
                        aria-label={`Increase quantity of ${item.productName}`}
                        onClick={() => updateQty(item.productId, roundQty(item.quantity + 1))}
                        className="px-2 py-1 text-[#374151] hover:bg-[#f2f4f7] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <span className="text-[11px] text-[#667085] font-mono tabular-nums">
                      Avail: {formatQty(item.availableStock, item.unitOfMeasure)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="border-t border-[#e4e7ec] p-5 space-y-4">
          {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

          <div className="space-y-2 text-sm">
            <div className="flex justify-between text-[#525d6d]">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatMoney(subtotal, store.currency)}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="pos-discount" className="text-[#525d6d]">
                Discount ({store.currency})
              </label>
              <Input
                id="pos-discount"
                type="number"
                step="0.01"
                min="0"
                value={discountInput}
                onChange={(e) => setDiscountInput(e.target.value)}
                className="w-28 text-right font-mono tabular-nums min-h-[34px] py-1"
              />
            </div>
            <div className="flex justify-between border-t border-[#e4e7ec] pt-2.5 text-base font-semibold text-[#111827]">
              <span>Net total</span>
              <span className="font-mono tabular-nums">{formatMoney(netTotal, store.currency)}</span>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#374151]">Payment mode</span>
              <SegmentedTabs<PaymentMode>
                value={paymentMode}
                onChange={(mode) => {
                  setPaymentMode(mode);
                  if (mode === 'SPLIT') setCashPaidInput(String(roundMoney(netTotal / 2)));
                }}
                options={[
                  { value: 'CASH', label: 'Cash' },
                  { value: 'KHATA', label: 'Khata' },
                  { value: 'SPLIT', label: 'Split' },
                ]}
              />
            </div>

            <Field label="Customer" htmlFor="pos-customer" required={khataAmount > 0}>
              <Select
                id="pos-customer"
                value={selectedCustomerId}
                onChange={(e) => setSelectedCustomerId(e.target.value)}
              >
                <option value="">Walk-in Customer</option>
                {customers.map((c) => (
                  <option key={c.customerId} value={c.customerId}>
                    {c.fullName} ({c.phoneNumber})
                  </option>
                ))}
              </Select>
            </Field>

            {selectedCustomer && (
              <div className="flex justify-between text-xs text-[#525d6d] font-mono tabular-nums">
                <span>Balance: {formatMoney(selectedCustomer.currentBalance, store.currency)}</span>
                <span className={exceedsCreditLimit ? 'text-[#dc2626] font-semibold' : ''}>
                  Credit avail: {formatMoney(Math.max(0, creditAvailable), store.currency)}
                </span>
              </div>
            )}

            {paymentMode === 'SPLIT' && (
              <Field label={`Cash paid now (${store.currency})`} htmlFor="pos-cash-paid">
                <Input
                  id="pos-cash-paid"
                  type="number"
                  step="0.01"
                  min="0"
                  max={netTotal}
                  value={cashPaidInput}
                  onChange={(e) => setCashPaidInput(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </Field>
            )}

            {khataAmount > 0 && (
              <div className="flex justify-between text-xs font-medium text-[#92400e]">
                <span>Remaining charged to khata</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(khataAmount, store.currency)}
                </span>
              </div>
            )}

            {exceedsCreditLimit && (
              <Banner
                tone="warning"
                message={`This credit sale exceeds ${selectedCustomer?.fullName}'s available credit limit.`}
              />
            )}
          </div>

          <Button
            size="lg"
            className="w-full"
            disabled={submitting || cart.length === 0}
            onClick={() => void handleCheckout()}
          >
            {submitting
              ? 'Completing sale...'
              : `Complete sale · ${formatMoney(netTotal, store.currency)}`}
          </Button>
        </div>
      </section>

      <ReceiptModal
        open={Boolean(receiptSale)}
        sale={receiptSale}
        onClose={() => setReceiptSale(null)}
      />
    </div>
  );
}
