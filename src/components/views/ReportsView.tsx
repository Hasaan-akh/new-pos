import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiDownloadCsv, apiRequest } from '../../lib/api';
import {
  formatDateTime,
  formatMoney,
  formatQty,
  humanizeLabel,
  monthStartIso,
  todayIso,
} from '../../lib/format';
import type {
  CreditAgingData,
  DailyLedgerData,
  InventoryValuationData,
  ProfitLossData,
  TopProductsData,
} from '../../types/pos';
import {
  Banner,
  Button,
  EmptyState,
  Field,
  Input,
  SegmentedTabs,
  TableSkeleton,
} from '../ui/Primitives';

type ReportTab = 'daily-ledger' | 'profit-loss' | 'valuation' | 'top-products' | 'credit-aging';

const EXPORT_DATASETS: Array<{
  id: 'sales' | 'products' | 'customers' | 'suppliers' | 'expenses' | 'daily-ledger';
  label: string;
}> = [
  { id: 'daily-ledger', label: 'Daily Ledger CSV' },
  { id: 'sales', label: 'Sales CSV' },
  { id: 'expenses', label: 'Expenses CSV' },
  { id: 'products', label: 'Products CSV' },
  { id: 'customers', label: 'Customers CSV' },
  { id: 'suppliers', label: 'Suppliers CSV' },
];

export function ReportsView() {
  const { store } = useAuth();
  const [tab, setTab] = useState<ReportTab>('daily-ledger');
  const [fromDate, setFromDate] = useState(monthStartIso());
  const [toDate, setToDate] = useState(todayIso());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);

  const [ledger, setLedger] = useState<DailyLedgerData | null>(null);
  const [pnl, setPnl] = useState<ProfitLossData | null>(null);
  const [valuation, setValuation] = useState<InventoryValuationData | null>(null);
  const [topProducts, setTopProducts] = useState<TopProductsData | null>(null);
  const [creditAging, setCreditAging] = useState<CreditAgingData | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'daily-ledger') {
        const res = await apiRequest<{ data: DailyLedgerData }>('/reports/daily-ledger', {
          query: { fromDate, toDate },
        });
        setLedger(res.data);
      } else if (tab === 'profit-loss') {
        const res = await apiRequest<{ data: ProfitLossData }>('/reports/profit-loss', {
          query: { fromDate, toDate },
        });
        setPnl(res.data);
      } else if (tab === 'valuation') {
        const res = await apiRequest<{ data: InventoryValuationData }>(
          '/reports/inventory-valuation'
        );
        setValuation(res.data);
      } else if (tab === 'top-products') {
        const res = await apiRequest<{ data: TopProductsData }>('/reports/top-products', {
          query: { fromDate, toDate, limit: 25 },
        });
        setTopProducts(res.data);
      } else if (tab === 'credit-aging') {
        const res = await apiRequest<{ data: CreditAgingData }>('/reports/credit-aging');
        setCreditAging(res.data);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load report.');
    } finally {
      setLoading(false);
    }
  }, [tab, fromDate, toDate]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleExport = async (
    dataset: 'sales' | 'products' | 'customers' | 'suppliers' | 'expenses' | 'daily-ledger'
  ) => {
    setExporting(dataset);
    setError(null);
    try {
      await apiDownloadCsv(
        `/reports/export/${dataset}`,
        `kiryana-${dataset}-${fromDate}-to-${toDate}.csv`,
        { fromDate, toDate }
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to export CSV.');
    } finally {
      setExporting(null);
    }
  };

  const usesDateRange = tab === 'daily-ledger' || tab === 'profit-loss' || tab === 'top-products';

  return (
    <div className="space-y-5">
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div className="overflow-x-auto">
          <SegmentedTabs
            value={tab}
            onChange={setTab}
            options={[
              { value: 'daily-ledger', label: 'Daily Ledger' },
              { value: 'profit-loss', label: 'Profit & Loss' },
              { value: 'valuation', label: 'Inventory Value' },
              { value: 'top-products', label: 'Top Products' },
              { value: 'credit-aging', label: 'Credit Aging' },
            ]}
          />
        </div>

        {usesDateRange && (
          <div className="flex items-end gap-2.5">
            <Field label="From" htmlFor="rep-from">
              <Input
                id="rep-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </Field>
            <Field label="To" htmlFor="rep-to">
              <Input
                id="rep-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </Field>
          </div>
        )}
      </div>

      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

      {/* CSV Exports Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#e4e7ec] bg-white px-4 py-3">
        <span className="text-xs font-medium text-[#525d6d] mr-2">Export CSV</span>
        {EXPORT_DATASETS.map((ds) => (
          <Button
            key={ds.id}
            variant="secondary"
            size="sm"
            disabled={exporting !== null}
            onClick={() => void handleExport(ds.id)}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {exporting === ds.id ? 'Exporting...' : ds.label}
          </Button>
        ))}
      </div>

      {loading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : tab === 'daily-ledger' && ledger ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
              <p className="text-xs text-[#525d6d]">Cash In</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#166534]">
                {formatMoney(ledger.summary.totalCashIn, store.currency)}
              </p>
            </div>
            <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
              <p className="text-xs text-[#525d6d]">Cash Out</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#b45309]">
                {formatMoney(ledger.summary.totalCashOut, store.currency)}
              </p>
            </div>
            <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
              <p className="text-xs text-[#525d6d]">Net Cash Flow</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#111827]">
                {formatMoney(ledger.summary.netCashFlow, store.currency)}
              </p>
            </div>
            <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
              <p className="text-xs text-[#525d6d]">Credit Sales</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#111827]">
                {formatMoney(ledger.summary.totalCreditSales, store.currency)}
              </p>
            </div>
          </div>

          {ledger.entries.length === 0 ? (
            <EmptyState
              title="No ledger activity"
              description="No sales, recoveries, supplier payments, or expenses in this date range."
            />
          ) : (
            <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Reference</th>
                    <th className="px-4 py-3">Party</th>
                    <th className="px-4 py-3 text-right">Cash In</th>
                    <th className="px-4 py-3 text-right">Cash Out</th>
                    <th className="px-4 py-3 text-right">Credit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef0f3]">
                  {ledger.entries.map((entry, idx) => (
                    <tr key={`${entry.reference}-${idx}`} className="hover:bg-[#f9fafb]">
                      <td className="px-4 py-3 font-mono text-xs text-[#525d6d] whitespace-nowrap">
                        {formatDateTime(entry.entryTime)}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-[#111827]">
                        {humanizeLabel(entry.entryType)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#374151]">
                        {entry.reference}
                      </td>
                      <td className="px-4 py-3 text-[#374151]">{entry.party}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#166534]">
                        {entry.cashIn > 0 ? formatMoney(entry.cashIn, store.currency) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#b45309]">
                        {entry.cashOut > 0 ? formatMoney(entry.cashOut, store.currency) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#525d6d]">
                        {entry.creditAmount > 0
                          ? formatMoney(entry.creditAmount, store.currency)
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : tab === 'profit-loss' && pnl ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-lg border border-[#e4e7ec] bg-white p-5 space-y-3">
            <h2 className="text-base font-semibold text-[#111827]">Profit &amp; Loss Statement</h2>
            <p className="text-xs text-[#525d6d]">
              {pnl.invoiceCount} sale invoice{pnl.invoiceCount === 1 ? '' : 's'} · {pnl.fromDate} to{' '}
              {pnl.toDate}
            </p>
            <div className="divide-y divide-[#eef0f3] text-sm pt-2">
              <div className="flex justify-between py-2.5">
                <span className="text-[#525d6d]">Gross Sales</span>
                <span className="font-mono tabular-nums text-[#111827]">
                  {formatMoney(pnl.grossSales, store.currency)}
                </span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#525d6d]">Discounts</span>
                <span className="font-mono tabular-nums text-[#b45309]">
                  −{formatMoney(pnl.totalDiscounts, store.currency)}
                </span>
              </div>
              <div className="flex justify-between py-2.5 font-medium">
                <span className="text-[#111827]">Net Revenue</span>
                <span className="font-mono tabular-nums text-[#111827]">
                  {formatMoney(pnl.netRevenue, store.currency)}
                </span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#525d6d]">Cost of Goods Sold</span>
                <span className="font-mono tabular-nums text-[#525d6d]">
                  −{formatMoney(pnl.costOfGoodsSold, store.currency)}
                </span>
              </div>
              <div className="flex justify-between py-2.5 font-medium">
                <span className="text-[#111827]">
                  Gross Profit ({pnl.grossMarginPercent.toFixed(1)}%)
                </span>
                <span className="font-mono tabular-nums text-[#166534]">
                  {formatMoney(pnl.grossProfit, store.currency)}
                </span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-[#525d6d]">Operating Expenses</span>
                <span className="font-mono tabular-nums text-[#b45309]">
                  −{formatMoney(pnl.totalExpenses, store.currency)}
                </span>
              </div>
              <div className="flex justify-between pt-3 text-base font-semibold">
                <span className="text-[#111827]">
                  Net Profit ({pnl.netMarginPercent.toFixed(1)}%)
                </span>
                <span
                  className={`font-mono tabular-nums ${
                    pnl.netProfit >= 0 ? 'text-[#14532d]' : 'text-[#b91c1c]'
                  }`}
                >
                  {formatMoney(pnl.netProfit, store.currency)}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#e4e7ec] bg-white p-5 space-y-3 h-fit">
            <h2 className="text-base font-semibold text-[#111827]">Expenses by Category</h2>
            {pnl.expensesByCategory.length === 0 ? (
              <p className="text-sm text-[#525d6d] py-4">
                No operating expenses recorded in this period.
              </p>
            ) : (
              <div className="divide-y divide-[#eef0f3] text-sm">
                {pnl.expensesByCategory.map((cat) => (
                  <div key={cat.expenseCategory} className="flex justify-between py-2.5">
                    <span className="text-[#374151]">{cat.expenseCategory}</span>
                    <span className="font-mono tabular-nums font-medium text-[#111827]">
                      {formatMoney(cat.totalAmount, store.currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : tab === 'valuation' && valuation ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
              <p className="text-xs text-[#525d6d]">Stocked Products</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#111827]">
                {valuation.stockedProducts} · {valuation.activeBatches} batches
              </p>
            </div>
            <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
              <p className="text-xs text-[#525d6d]">Wholesale Cost Value</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#111827]">
                {formatMoney(valuation.wholesaleValue, store.currency)}
              </p>
            </div>
            <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
              <p className="text-xs text-[#525d6d]">Retail Value</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#111827]">
                {formatMoney(valuation.retailValue, store.currency)}
              </p>
            </div>
            <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
              <p className="text-xs text-[#525d6d]">Potential Gross Profit</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#14532d]">
                {formatMoney(valuation.potentialGrossProfit, store.currency)}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Products</th>
                  <th className="px-4 py-3 text-right">Units</th>
                  <th className="px-4 py-3 text-right">Wholesale Value</th>
                  <th className="px-4 py-3 text-right">Retail Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3]">
                {valuation.byCategory.map((c) => (
                  <tr key={c.categoryName} className="hover:bg-[#f9fafb]">
                    <td className="px-4 py-3 font-medium text-[#111827]">{c.categoryName}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#525d6d]">
                      {c.productCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#525d6d]">
                      {formatQty(c.totalUnits)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111827]">
                      {formatMoney(c.wholesaleValue, store.currency)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-[#14532d]">
                      {formatMoney(c.retailValue, store.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'top-products' && topProducts ? (
        topProducts.items.length === 0 ? (
          <EmptyState
            title="No sales in selected period"
            description="Complete sales at Checkout to rank your top-performing products."
          />
        ) : (
          <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Qty Sold</th>
                  <th className="px-4 py-3 text-right">Revenue</th>
                  <th className="px-4 py-3 text-right">Gross Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3]">
                {topProducts.items.map((item) => (
                  <tr key={item.productId} className="hover:bg-[#f9fafb]">
                    <td className="px-4 py-3 font-medium text-[#111827]">{item.productName}</td>
                    <td className="px-4 py-3 text-[#525d6d]">{item.categoryName}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#374151]">
                      {formatQty(item.quantitySold, item.unitOfMeasure)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111827]">
                      {formatMoney(item.revenue, store.currency)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-[#14532d]">
                      {formatMoney(item.grossProfit, store.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : tab === 'credit-aging' && creditAging ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-hidden">
            <div className="border-b border-[#e4e7ec] px-4 py-3">
              <h2 className="text-sm font-semibold text-[#111827]">Customer Receivables</h2>
            </div>
            {creditAging.customers.length === 0 ? (
              <p className="p-5 text-sm text-[#525d6d]">No outstanding customer balances.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-xs font-medium text-[#525d6d]">
                      <th className="px-4 py-2.5">Customer</th>
                      <th className="px-4 py-2.5 text-right">Balance</th>
                      <th className="px-4 py-2.5 text-right">Limit Used</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef0f3]">
                    {creditAging.customers.map((c) => (
                      <tr key={c.customerId}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-[#111827]">{c.fullName}</div>
                          <div className="font-mono text-xs text-[#667085]">{c.phoneNumber}</div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium text-[#b45309]">
                          {formatMoney(c.currentBalance, store.currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs text-[#525d6d]">
                          {c.utilizationPercent.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-hidden h-fit">
            <div className="border-b border-[#e4e7ec] px-4 py-3">
              <h2 className="text-sm font-semibold text-[#111827]">Supplier Payables</h2>
            </div>
            {creditAging.suppliers.length === 0 ? (
              <p className="p-5 text-sm text-[#525d6d]">No outstanding supplier payables.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-xs font-medium text-[#525d6d]">
                      <th className="px-4 py-2.5">Supplier</th>
                      <th className="px-4 py-2.5 text-right">Payable</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef0f3]">
                    {creditAging.suppliers.map((s) => (
                      <tr key={s.supplierId}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-[#111827]">{s.companyName}</div>
                          <div className="font-mono text-xs text-[#667085]">{s.phoneNumber}</div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium text-[#b45309]">
                          {formatMoney(s.currentPayable, store.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
