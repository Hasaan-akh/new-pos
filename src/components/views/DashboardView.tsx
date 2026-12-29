import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { formatMoney, humanizeLabel, todayIso } from '../../lib/format';
import type { DashboardData, ViewId } from '../../types/pos';
import { Banner, Button, Input, TableSkeleton } from '../ui/Primitives';

export function DashboardView({ onNavigate }: { onNavigate: (view: ViewId) => void }) {
  const { store } = useAuth();
  const [date, setDate] = useState(todayIso());
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ data: DashboardData }>('/reports/dashboard', {
        query: { date },
      });
      setData(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load store overview.');
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    void load();
  }, [load]);

  const registerStatusLabel =
    data?.register.status === 'OPEN'
      ? 'Open'
      : data?.register.status === 'CLOSED'
        ? 'Closed'
        : 'Not opened';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#111827]">
            Daily store summary
          </h2>
          <p className="mt-0.5 text-sm text-[#525d6d]">
            Sales, profit, khata balances, and stock alerts for the selected date.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="dashboard-date" className="text-xs font-medium text-[#525d6d] sr-only">
            Report date
          </label>
          <Input
            id="dashboard-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-[165px]"
          />
          <Button variant="secondary" onClick={() => void load()} disabled={loading}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

      {loading && !data ? (
        <TableSkeleton rows={5} cols={4} />
      ) : data ? (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 rounded-lg border border-[#e4e7ec] bg-white divide-y sm:divide-y-0 sm:divide-x divide-[#e4e7ec]">
            <div className="p-5">
              <p className="text-xs font-medium text-[#525d6d]">Sales revenue</p>
              <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#111827]">
                {formatMoney(data.sales.totalRevenue, store.currency)}
              </p>
              <p className="mt-1.5 text-xs text-[#667085] tabular-nums">
                {data.sales.count} {data.sales.count === 1 ? 'invoice' : 'invoices'} · Cash{' '}
                {formatMoney(data.sales.cashSales, store.currency)}
              </p>
            </div>

            <div className="p-5">
              <p className="text-xs font-medium text-[#525d6d]">Gross profit</p>
              <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#14532d]">
                {formatMoney(data.profitability.grossProfit, store.currency)}
              </p>
              <p className="mt-1.5 text-xs text-[#667085] tabular-nums">
                COGS {formatMoney(data.profitability.cogs, store.currency)} · Net{' '}
                {formatMoney(data.profitability.netProfit, store.currency)}
              </p>
            </div>

            <div className="p-5">
              <p className="text-xs font-medium text-[#525d6d]">Customer receivable</p>
              <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#111827]">
                {formatMoney(data.balances.totalCustomerReceivable, store.currency)}
              </p>
              <p className="mt-1.5 text-xs text-[#667085] tabular-nums">
                Today khata {formatMoney(data.sales.khataSales, store.currency)}
              </p>
            </div>

            <div className="p-5">
              <p className="text-xs font-medium text-[#525d6d]">Supplier payable</p>
              <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#111827]">
                {formatMoney(data.balances.totalSupplierPayable, store.currency)}
              </p>
              <p className="mt-1.5 text-xs text-[#667085] tabular-nums">
                Net khata {formatMoney(data.balances.netKhataPosition, store.currency)}
              </p>
            </div>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 rounded-lg border border-[#e4e7ec] bg-white">
              <div className="border-b border-[#e4e7ec] px-5 py-3.5">
                <h3 className="text-sm font-semibold text-[#111827]">Today's breakdown</h3>
              </div>
              <div className="divide-y divide-[#eef0f3] text-sm">
                <div className="flex items-center justify-between px-5 py-3">
                  <span className="text-[#525d6d]">Cash sales collected</span>
                  <span className="font-mono tabular-nums font-medium text-[#111827]">
                    {formatMoney(data.sales.cashSales, store.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between px-5 py-3">
                  <span className="text-[#525d6d]">Credit (khata) sales</span>
                  <span className="font-mono tabular-nums font-medium text-[#111827]">
                    {formatMoney(data.sales.khataSales, store.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between px-5 py-3">
                  <span className="text-[#525d6d]">Discounts given</span>
                  <span className="font-mono tabular-nums text-[#374151]">
                    {formatMoney(data.sales.discounts, store.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between px-5 py-3">
                  <span className="text-[#525d6d]">Shop expenses recorded</span>
                  <span className="font-mono tabular-nums text-[#374151]">
                    {formatMoney(data.profitability.totalExpenses, store.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between px-5 py-3 bg-[#f9fafb]">
                  <span className="font-medium text-[#111827]">Net profit (after expenses)</span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      data.profitability.netProfit < 0 ? 'text-[#dc2626]' : 'text-[#14532d]'
                    }`}
                  >
                    {formatMoney(data.profitability.netProfit, store.currency)}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-[#e4e7ec] bg-white flex flex-col">
              <div className="border-b border-[#e4e7ec] px-5 py-3.5">
                <h3 className="text-sm font-semibold text-[#111827]">Attention needed</h3>
              </div>
              <div className="flex-1 divide-y divide-[#eef0f3] text-sm">
                <button
                  type="button"
                  onClick={() => onNavigate('register')}
                  className="w-full flex items-center justify-between px-5 py-3.5 text-left hover:bg-[#f9fafb] transition-colors cursor-pointer"
                >
                  <div>
                    <p className="font-medium text-[#111827]">Cash register</p>
                    <p className="text-xs text-[#525d6d]">
                      Expected {formatMoney(data.register.expectedClosingBalance, store.currency)}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-medium ${
                      data.register.status === 'OPEN'
                        ? 'text-[#16a34a]'
                        : data.register.status === 'CLOSED'
                          ? 'text-[#525d6d]'
                          : 'text-[#d97706]'
                    }`}
                  >
                    {humanizeLabel(registerStatusLabel)}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('products')}
                  className="w-full flex items-center justify-between px-5 py-3.5 text-left hover:bg-[#f9fafb] transition-colors cursor-pointer"
                >
                  <div>
                    <p className="font-medium text-[#111827]">Low stock products</p>
                    <p className="text-xs text-[#525d6d]">At or below minimum threshold</p>
                  </div>
                  <span
                    className={`font-mono tabular-nums text-sm font-semibold ${
                      data.alerts.lowStockProductCount > 0 ? 'text-[#d97706]' : 'text-[#16a34a]'
                    }`}
                  >
                    {data.alerts.lowStockProductCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('products')}
                  className="w-full flex items-center justify-between px-5 py-3.5 text-left hover:bg-[#f9fafb] transition-colors cursor-pointer"
                >
                  <div>
                    <p className="font-medium text-[#111827]">Expiring within 30 days</p>
                    <p className="text-xs text-[#525d6d]">Active stock batches</p>
                  </div>
                  <span
                    className={`font-mono tabular-nums text-sm font-semibold ${
                      data.alerts.expiringWithin30DaysBatchCount > 0
                        ? 'text-[#dc2626]'
                        : 'text-[#16a34a]'
                    }`}
                  >
                    {data.alerts.expiringWithin30DaysBatchCount}
                  </span>
                </button>
              </div>
              <div className="border-t border-[#e4e7ec] p-4 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => onNavigate('pos')}>
                  Open Checkout
                </Button>
                <Button variant="secondary" size="sm" onClick={() => onNavigate('purchases')}>
                  Receive Stock
                </Button>
                <Button variant="secondary" size="sm" onClick={() => onNavigate('reports')}>
                  View Reports
                </Button>
              </div>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
