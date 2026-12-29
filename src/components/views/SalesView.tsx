import { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { formatDateTime, formatMoney, humanizeLabel } from '../../lib/format';
import type { PaginatedResponse, SaleDetail, SaleRow } from '../../types/pos';
import { ReceiptModal } from '../shared/ReceiptModal';
import {
  Banner,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  PaginationBar,
  Select,
  TableSkeleton,
} from '../ui/Primitives';

export function SalesView() {
  const { user, store } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [sales, setSales] = useState<SaleRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const limit = 25;

  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [receiptSale, setReceiptSale] = useState<SaleDetail | null>(null);
  const [voidTarget, setVoidTarget] = useState<SaleRow | null>(null);
  const [voiding, setVoiding] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PaginatedResponse<SaleRow>>('/sales', {
        query: {
          limit,
          offset,
          invoiceNumber: invoiceSearch.trim() || undefined,
          paymentMode: paymentMode || undefined,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
        },
      });
      setSales(res.data);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load sales history.');
    } finally {
      setLoading(false);
    }
  }, [offset, invoiceSearch, paymentMode, fromDate, toDate]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 150);
    return () => clearTimeout(timer);
  }, [load]);

  async function openReceipt(transactionId: number) {
    setError(null);
    try {
      const res = await apiRequest<{ data: SaleDetail }>(`/sales/${transactionId}`);
      setReceiptSale(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to open invoice details.');
    }
  }

  async function handleVoidSale() {
    if (!voidTarget) return;
    setVoiding(true);
    setError(null);
    try {
      await apiRequest(`/sales/${voidTarget.transactionId}`, { method: 'DELETE' });
      setSuccess(`Voided ${voidTarget.invoiceNumber}. Batch stock was restored automatically.`);
      setVoidTarget(null);
      void load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not void invoice.');
    } finally {
      setVoiding(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative w-full sm:w-64">
          <Search
            className="h-4 w-4 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <Input
            value={invoiceSearch}
            onChange={(e) => {
              setInvoiceSearch(e.target.value);
              setOffset(0);
            }}
            placeholder="Search invoice #"
            className="pl-9 font-mono"
          />
        </div>
        <Select
          aria-label="Filter by payment mode"
          value={paymentMode}
          onChange={(e) => {
            setPaymentMode(e.target.value);
            setOffset(0);
          }}
          className="w-36"
        >
          <option value="">All modes</option>
          <option value="CASH">Cash</option>
          <option value="KHATA">Khata</option>
          <option value="SPLIT">Split</option>
        </Select>
        <Input
          type="date"
          aria-label="From date"
          value={fromDate}
          onChange={(e) => {
            setFromDate(e.target.value);
            setOffset(0);
          }}
          className="w-40"
        />
        <Input
          type="date"
          aria-label="To date"
          value={toDate}
          onChange={(e) => {
            setToDate(e.target.value);
            setOffset(0);
          }}
          className="w-40"
        />
        {(invoiceSearch || paymentMode || fromDate || toDate) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setInvoiceSearch('');
              setPaymentMode('');
              setFromDate('');
              setToDate('');
              setOffset(0);
            }}
          >
            Reset
          </Button>
        )}
      </div>

      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <Banner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : sales.length === 0 ? (
        <EmptyState
          title="No sales recorded"
          description="Completed checkout invoices will appear here with full receipt history."
        />
      ) : (
        <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-left text-xs font-medium text-[#525d6d]">
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3 text-right">Net total</th>
                <th className="px-4 py-3 text-right">Cash / Khata</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef0f3]">
              {sales.map((s) => (
                <tr key={s.transactionId} className="hover:bg-[#f9fafb]">
                  <td className="px-4 py-3 font-mono text-xs font-medium text-[#111827]">
                    {s.invoiceNumber}
                    <span className="block text-[11px] font-sans font-normal text-[#667085]">
                      {s.itemCount} {s.itemCount === 1 ? 'line' : 'lines'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-[#525d6d] font-mono whitespace-nowrap">
                    {formatDateTime(s.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-[#111827]">{s.customerName}</td>
                  <td className="px-4 py-3 text-xs text-[#374151]">
                    {humanizeLabel(s.paymentMode)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#111827]">
                    {formatMoney(s.netAmount, store.currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-[#525d6d]">
                    {s.cashPaid.toFixed(2)} /{' '}
                    <span className={s.khataAmount > 0 ? 'text-[#92400e] font-medium' : ''}>
                      {s.khataAmount.toFixed(2)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => void openReceipt(s.transactionId)}
                      className="text-xs font-medium text-[#14532d] hover:underline mr-3 cursor-pointer"
                    >
                      Receipt
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setVoidTarget(s)}
                        className="text-xs font-medium text-[#dc2626] hover:underline cursor-pointer"
                      >
                        Void
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar limit={limit} offset={offset} total={total} onPageChange={setOffset} />
        </div>
      )}

      <ReceiptModal
        open={Boolean(receiptSale)}
        sale={receiptSale}
        onClose={() => setReceiptSale(null)}
      />

      <ConfirmDialog
        open={Boolean(voidTarget)}
        title={`Void invoice ${voidTarget?.invoiceNumber ?? ''}?`}
        description="This permanently removes the invoice, restores sold quantities back into their batches, and posts an offsetting credit reversal if any amount was charged to customer khata."
        confirmLabel="Void invoice"
        danger
        loading={voiding}
        onConfirm={() => void handleVoidSale()}
        onClose={() => setVoidTarget(null)}
      />
    </div>
  );
}
