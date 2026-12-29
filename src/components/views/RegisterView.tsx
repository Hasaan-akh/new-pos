import React, { useCallback, useEffect, useState } from 'react';
import { Lock, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  roundMoney,
  toDateOnly,
  todayIso,
} from '../../lib/format';
import type { CurrentRegisterData, PaginatedResponse, RegisterRow } from '../../types/pos';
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
} from '../ui/Primitives';

const PAGE_SIZE = 15;

export function RegisterView() {
  const { store } = useAuth();
  const [selectedDate, setSelectedDate] = useState(todayIso());
  const [current, setCurrent] = useState<CurrentRegisterData | null>(null);
  const [history, setHistory] = useState<RegisterRow[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyOffset, setHistoryOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Open register form
  const [openingInput, setOpeningInput] = useState('');
  const [openingBusy, setOpeningBusy] = useState(false);

  // Petty cash form
  const [pettyDir, setPettyDir] = useState<'IN' | 'OUT'>('IN');
  const [pettyAmount, setPettyAmount] = useState('');
  const [pettyBusy, setPettyBusy] = useState(false);

  // Close register modal
  const [closeOpen, setCloseOpen] = useState(false);
  const [countedCash, setCountedCash] = useState('');
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);

  const loadRegister = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [curRes, histRes] = await Promise.all([
        apiRequest<{ data: CurrentRegisterData }>('/register/current', {
          query: { date: selectedDate },
        }),
        apiRequest<PaginatedResponse<RegisterRow>>('/register', {
          query: { limit: PAGE_SIZE, offset: historyOffset },
        }),
      ]);
      setCurrent(curRes.data);
      setHistory(histRes.data);
      setHistoryTotal(histRes.pagination.total);
      if (!curRes.data.register) {
        setOpeningInput(curRes.data.suggestedOpeningBalance.toFixed(2));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load cash register.');
    } finally {
      setLoading(false);
    }
  }, [selectedDate, historyOffset]);

  useEffect(() => {
    void loadRegister();
  }, [loadRegister]);

  const handleOpenRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const amt = openingInput.trim() === '' ? undefined : Number(openingInput);
    if (amt !== undefined && (!Number.isFinite(amt) || amt < 0)) {
      setError('Opening balance must be zero or a positive amount.');
      return;
    }

    setOpeningBusy(true);
    try {
      await apiRequest('/register/open', {
        method: 'POST',
        body: {
          registerDate: selectedDate,
          openingBalance: amt,
        },
      });
      setNotice(`Cash register opened for ${formatDate(selectedDate)}.`);
      await loadRegister();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to open cash register.');
    } finally {
      setOpeningBusy(false);
    }
  };

  const handlePettyCash = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const amt = Number(pettyAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a petty cash amount greater than zero.');
      return;
    }

    setPettyBusy(true);
    try {
      await apiRequest(`/register/${selectedDate}/petty-cash`, {
        method: 'PATCH',
        body: { direction: pettyDir, amount: amt },
      });
      setPettyAmount('');
      setNotice(
        `Recorded petty cash ${pettyDir === 'IN' ? 'in' : 'out'} of ${formatMoney(amt, store.currency)}.`
      );
      await loadRegister();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update petty cash.');
    } finally {
      setPettyBusy(false);
    }
  };

  const expectedClosing = current?.register
    ? current.register.status === 'CLOSED'
      ? current.register.expectedClosingBalance
      : current.liveTotals.expectedClosingBalance ?? current.register.expectedClosingBalance
    : 0;

  const openCloseModal = () => {
    setCountedCash(expectedClosing.toFixed(2));
    setCloseError(null);
    setCloseOpen(true);
  };

  const handleCloseRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setCloseError(null);

    const actual = Number(countedCash);
    if (!Number.isFinite(actual) || actual < 0) {
      setCloseError('Actual cash counted must be zero or a positive amount.');
      return;
    }

    setCloseBusy(true);
    try {
      await apiRequest(`/register/${selectedDate}/close`, {
        method: 'POST',
        body: { actualCashCounted: actual },
      });
      setCloseOpen(false);
      setNotice(`Cash register permanently closed for ${formatDate(selectedDate)}.`);
      await loadRegister();
    } catch (err) {
      setCloseError(err instanceof ApiError ? err.message : 'Unable to close cash register.');
    } finally {
      setCloseBusy(false);
    }
  };

  const previewCounted = Number(countedCash);
  const previewDiff =
    Number.isFinite(previewCounted) && previewCounted >= 0
      ? roundMoney(previewCounted - expectedClosing)
      : 0;

  const reg = current?.register ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <p className="text-sm text-[#525d6d]">
          Reconcile daily drawer cash against sales, Khata recoveries, supplier payments, and
          expenses.
        </p>
        <div className="flex items-end gap-2">
          <Field label="Register Date" htmlFor="reg-date">
            <Input
              id="reg-date"
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
            />
          </Field>
          <Button variant="secondary" onClick={() => void loadRegister()} disabled={loading}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice(null)} />}
      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

      {loading && !current ? (
        <TableSkeleton rows={5} cols={4} />
      ) : !reg ? (
        <div className="rounded-lg border border-[#e4e7ec] bg-white p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#eef0f3] pb-4">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">
                No register opened for {formatDate(selectedDate)}
              </h2>
              <p className="mt-0.5 text-sm text-[#525d6d]">
                Open the drawer with your starting float. Previous closed count:{' '}
                <span className="font-mono tabular-nums text-[#111827]">
                  {formatMoney(current?.suggestedOpeningBalance ?? 0, store.currency)}
                </span>
              </p>
            </div>
          </div>

          <form onSubmit={handleOpenRegister} className="flex flex-col sm:flex-row sm:items-end gap-3 max-w-lg">
            <div className="flex-1">
              <Field label={`Opening Cash Balance (${store.currency})`} htmlFor="reg-opening">
                <Input
                  id="reg-opening"
                  type="number"
                  min="0"
                  step="0.01"
                  value={openingInput}
                  onChange={(e) => setOpeningInput(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </Field>
            </div>
            <Button type="submit" disabled={openingBusy}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {openingBusy ? 'Opening...' : 'Open Register'}
            </Button>
          </form>

          {current && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 border-t border-[#eef0f3] pt-4 text-sm">
              <div>
                <p className="text-xs text-[#667085]">Today&apos;s Cash Sales</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#111827]">
                  {formatMoney(current.liveTotals.totalCashSales, store.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">Customer Recovery</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#111827]">
                  {formatMoney(current.liveTotals.totalCustomerRecovery, store.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">Supplier Payments</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#111827]">
                  {formatMoney(current.liveTotals.totalSupplierPayments, store.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">Cash Expenses</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#111827]">
                  {formatMoney(current.liveTotals.totalExpenses, store.currency)}
                </p>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Reconciliation Breakdown */}
          <div className="lg:col-span-2 rounded-lg border border-[#e4e7ec] bg-white p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-[#eef0f3] pb-3.5">
              <div>
                <h2 className="text-base font-semibold text-[#111827]">
                  Register — {formatDate(reg.registerDate)}
                </h2>
                <p className="text-xs text-[#525d6d]">
                  Status: {reg.status === 'OPEN' ? 'Open' : 'Closed (Locked)'} · Opened{' '}
                  {formatDateTime(reg.openedAt)}
                </p>
              </div>
              {reg.status === 'OPEN' && (
                <Button variant="danger" size="sm" onClick={openCloseModal}>
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Close Register
                </Button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-y-4 gap-x-6 text-sm">
              <div>
                <p className="text-xs text-[#667085]">Opening Float</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#111827]">
                  {formatMoney(reg.openingBalance, store.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">+ Cash Sales</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#166534]">
                  {formatMoney(
                    reg.status === 'OPEN'
                      ? current!.liveTotals.totalCashSales
                      : reg.totalCashSales,
                    store.currency
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">+ Customer Recovery</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#166534]">
                  {formatMoney(
                    reg.status === 'OPEN'
                      ? current!.liveTotals.totalCustomerRecovery
                      : reg.totalCustomerRecovery,
                    store.currency
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">+ Petty Cash In</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#166534]">
                  {formatMoney(reg.pettyCashIn, store.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">− Supplier Payments</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#b45309]">
                  {formatMoney(
                    reg.status === 'OPEN'
                      ? current!.liveTotals.totalSupplierPayments
                      : reg.totalSupplierPayments,
                    store.currency
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">− Cash Expenses</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#b45309]">
                  {formatMoney(
                    reg.status === 'OPEN'
                      ? current!.liveTotals.totalExpenses
                      : reg.totalExpenses,
                    store.currency
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">− Petty Cash Out</p>
                <p className="mt-0.5 font-mono tabular-nums font-medium text-[#b45309]">
                  {formatMoney(reg.pettyCashOut, store.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#667085]">Expected Closing Cash</p>
                <p className="mt-0.5 font-mono tabular-nums text-base font-semibold text-[#111827]">
                  {formatMoney(expectedClosing, store.currency)}
                </p>
              </div>
              {reg.status === 'CLOSED' && (
                <div>
                  <p className="text-xs text-[#667085]">Actual Counted</p>
                  <p className="mt-0.5 font-mono tabular-nums text-base font-semibold text-[#111827]">
                    {formatMoney(reg.actualCashCounted ?? 0, store.currency)}
                  </p>
                </div>
              )}
            </div>

            {reg.status === 'CLOSED' && reg.shortageOverageAmount !== null && (
              <div className="border-t border-[#eef0f3] pt-3.5 flex items-center justify-between text-sm">
                <span className="text-[#525d6d]">
                  Shortage / Overage (Closed {formatDateTime(reg.closedAt)})
                </span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    reg.shortageOverageAmount < 0
                      ? 'text-[#b91c1c]'
                      : reg.shortageOverageAmount > 0
                        ? 'text-[#166534]'
                        : 'text-[#111827]'
                  }`}
                >
                  {reg.shortageOverageAmount > 0 ? '+' : ''}
                  {formatMoney(reg.shortageOverageAmount, store.currency)}
                </span>
              </div>
            )}
          </div>

          {/* Petty Cash Panel */}
          <div className="rounded-lg border border-[#e4e7ec] bg-white p-5 space-y-4 h-fit">
            <div>
              <h3 className="text-sm font-semibold text-[#111827]">Petty Cash Adjustment</h3>
              <p className="mt-0.5 text-xs text-[#525d6d]">
                {reg.status === 'OPEN'
                  ? 'Add loose change into the drawer or record a cash withdrawal.'
                  : 'This register day is closed and permanently locked.'}
              </p>
            </div>

            {reg.status === 'OPEN' ? (
              <form onSubmit={handlePettyCash} className="space-y-3">
                <Field label="Direction" htmlFor="petty-dir">
                  <Select
                    id="petty-dir"
                    value={pettyDir}
                    onChange={(e) => setPettyDir(e.target.value as 'IN' | 'OUT')}
                  >
                    <option value="IN">Cash In (add to drawer)</option>
                    <option value="OUT">Cash Out (withdraw from drawer)</option>
                  </Select>
                </Field>
                <Field label={`Amount (${store.currency})`} htmlFor="petty-amt" required>
                  <Input
                    id="petty-amt"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={pettyAmount}
                    onChange={(e) => setPettyAmount(e.target.value)}
                    placeholder="0.00"
                    className="font-mono tabular-nums"
                    required
                  />
                </Field>
                <Button type="submit" className="w-full" disabled={pettyBusy}>
                  {pettyBusy ? 'Updating...' : 'Record Petty Cash'}
                </Button>
              </form>
            ) : (
              <div className="rounded-md border border-[#e4e7ec] bg-[#f9fafb] p-3.5 text-xs text-[#525d6d]">
                Closed registers cannot be edited, reopened, or deleted. Choose another date above
                to inspect or open a new day.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Register History */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-[#111827]">Register History</h2>
        {history.length === 0 ? (
          <EmptyState
            title="No register history yet"
            description="Opened and closed daily cash registers will appear here."
          />
        ) : (
          <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Opening</th>
                    <th className="px-4 py-3 text-right">Expected Closing</th>
                    <th className="px-4 py-3 text-right">Actual Counted</th>
                    <th className="px-4 py-3 text-right">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef0f3] text-sm">
                  {history.map((r) => (
                    <tr
                      key={r.registerId}
                      onClick={() => setSelectedDate(toDateOnly(r.registerDate))}
                      className="hover:bg-[#f9fafb] cursor-pointer"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-medium text-[#111827]">
                        {formatDate(r.registerDate)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#374151]">
                        {r.status === 'OPEN' ? 'Open' : 'Closed'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#525d6d]">
                        {formatMoney(r.openingBalance, store.currency)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111827]">
                        {formatMoney(r.expectedClosingBalance, store.currency)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111827]">
                        {r.actualCashCounted !== null
                          ? formatMoney(r.actualCashCounted, store.currency)
                          : '—'}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono tabular-nums font-medium ${
                          r.shortageOverageAmount === null
                            ? 'text-[#667085]'
                            : r.shortageOverageAmount < 0
                              ? 'text-[#b91c1c]'
                              : r.shortageOverageAmount > 0
                                ? 'text-[#166534]'
                                : 'text-[#111827]'
                        }`}
                      >
                        {r.shortageOverageAmount === null
                          ? '—'
                          : `${r.shortageOverageAmount > 0 ? '+' : ''}${formatMoney(r.shortageOverageAmount, store.currency)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar
              limit={PAGE_SIZE}
              offset={historyOffset}
              total={historyTotal}
              onPageChange={setHistoryOffset}
            />
          </div>
        )}
      </div>

      {/* Permanent Close Modal */}
      <Modal
        open={closeOpen}
        title={`Close Cash Register — ${formatDate(selectedDate)}`}
        subtitle="Closing permanently locks this day's register and expenses in PostgreSQL."
        onClose={() => setCloseOpen(false)}
        size="sm"
      >
        <form onSubmit={handleCloseRegister} className="space-y-4">
          {closeError && <Banner tone="error" message={closeError} />}
          <div className="rounded-md border border-[#e4e7ec] bg-[#f9fafb] p-3.5 text-sm flex items-center justify-between">
            <span className="text-[#525d6d]">Expected Closing</span>
            <span className="font-mono tabular-nums font-semibold text-[#111827]">
              {formatMoney(expectedClosing, store.currency)}
            </span>
          </div>
          <Field label={`Actual Cash Counted (${store.currency})`} htmlFor="close-actual" required>
            <Input
              id="close-actual"
              type="number"
              min="0"
              step="0.01"
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
              className="font-mono tabular-nums"
              required
            />
          </Field>
          <div className="flex items-center justify-between text-sm">
            <span className="text-[#525d6d]">Shortage / Overage</span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                previewDiff < 0
                  ? 'text-[#b91c1c]'
                  : previewDiff > 0
                    ? 'text-[#166534]'
                    : 'text-[#111827]'
              }`}
            >
              {previewDiff > 0 ? '+' : ''}
              {formatMoney(previewDiff, store.currency)}
            </span>
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCloseOpen(false)} disabled={closeBusy}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={closeBusy}>
              {closeBusy ? 'Closing...' : 'Permanently Close'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
