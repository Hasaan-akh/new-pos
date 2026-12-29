import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { formatDate, formatMoney, humanizeLabel, monthStartIso, toDateOnly, todayIso } from '../../lib/format';
import type {
  ExpensePaymentMode,
  ExpenseRow,
  ExpenseSummary,
  PaginatedResponse,
} from '../../types/pos';
import {
  Banner,
  Button,
  ConfirmDialog,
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

const SUGGESTED_CATEGORIES = [
  'Electricity',
  'Rent',
  'Staff Salary',
  'Tea & Refreshments',
  'Transport & Freight',
  'Packaging & Bags',
  'Maintenance',
  'Miscellaneous',
];

export function ExpensesView() {
  const { store } = useAuth();
  const [rows, setRows] = useState<ExpenseRow[]>([]);
  const [summary, setSummary] = useState<ExpenseSummary | null>(null);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [fromDate, setFromDate] = useState(monthStartIso());
  const [toDate, setToDate] = useState(todayIso());
  const [categoryFilter, setCategoryFilter] = useState('');
  const [modeFilter, setModeFilter] = useState('');

  // Create / edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseRow | null>(null);
  const [expenseCategory, setExpenseCategory] = useState('Miscellaneous');
  const [amount, setAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState<ExpensePaymentMode>('CASH');
  const [expenseDate, setExpenseDate] = useState(todayIso());
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadExpenses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, sumRes] = await Promise.all([
        apiRequest<PaginatedResponse<ExpenseRow>>('/expenses', {
          query: {
            limit: PAGE_SIZE,
            offset,
            category: categoryFilter.trim() || undefined,
            paymentMode: modeFilter || undefined,
            fromDate: fromDate || undefined,
            toDate: toDate || undefined,
          },
        }),
        apiRequest<{ data: ExpenseSummary }>('/expenses/summary', {
          query: {
            fromDate: fromDate || undefined,
            toDate: toDate || undefined,
          },
        }),
      ]);
      setRows(listRes.data);
      setTotal(listRes.pagination.total);
      setSummary(sumRes.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load shop expenses.');
    } finally {
      setLoading(false);
    }
  }, [offset, categoryFilter, modeFilter, fromDate, toDate]);

  useEffect(() => {
    void loadExpenses();
  }, [loadExpenses]);

  const openCreate = () => {
    setEditing(null);
    setExpenseCategory('Miscellaneous');
    setAmount('');
    setPaymentMode('CASH');
    setExpenseDate(todayIso());
    setDescription('');
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (row: ExpenseRow) => {
    setEditing(row);
    setExpenseCategory(row.expenseCategory);
    setAmount(row.amount.toFixed(2));
    setPaymentMode(row.paymentMode);
    setExpenseDate(toDateOnly(row.expenseDate));
    setDescription(row.description ?? '');
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!expenseCategory.trim()) {
      setFormError('Category is required.');
      return;
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormError('Amount must be greater than zero.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        expenseCategory: expenseCategory.trim(),
        amount: amt,
        paymentMode,
        expenseDate: expenseDate || todayIso(),
        description: description.trim() || null,
      };
      if (editing) {
        await apiRequest(`/expenses/${editing.expenseId}`, { method: 'PATCH', body: payload });
        setNotice('Expense updated.');
      } else {
        await apiRequest('/expenses', { method: 'POST', body: payload });
        setNotice('Expense recorded.');
      }
      setFormOpen(false);
      await loadExpenses();
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.code === 'IMMUTABLE_RECORD'
            ? `${err.message} Closed register dates cannot be modified.`
            : err.message
          : 'Unable to save expense.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await apiRequest(`/expenses/${deleteTarget.expenseId}`, { method: 'DELETE' });
      setDeleteTarget(null);
      setNotice('Expense deleted.');
      await loadExpenses();
    } catch (err) {
      setDeleteTarget(null);
      setError(
        err instanceof ApiError
          ? err.code === 'IMMUTABLE_RECORD'
            ? `${err.message} Expenses on a closed register day cannot be deleted.`
            : err.message
          : 'Unable to delete expense.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const cashTotal =
    summary?.byPaymentMode.find((m) => m.paymentMode === 'CASH')?.totalAmount ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <p className="text-sm text-[#525d6d]">
          Record daily operating expenses. Cash expenses deduct automatically from that day&apos;s
          register.
        </p>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Expense
        </Button>
      </div>

      {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice(null)} />}
      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
            <p className="text-xs text-[#525d6d]">Total Expenses ({formatDate(summary.fromDate)} – {formatDate(summary.toDate)})</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#111827]">
              {formatMoney(summary.totalExpenses, store.currency)}
            </p>
          </div>
          <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
            <p className="text-xs text-[#525d6d]">Paid from Cash Register</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#b45309]">
              {formatMoney(cashTotal, store.currency)}
            </p>
          </div>
          <div className="rounded-lg border border-[#e4e7ec] bg-white p-4">
            <p className="text-xs text-[#525d6d]">Top Category</p>
            <p className="mt-1 text-xl font-semibold text-[#111827] truncate">
              {summary.byCategory[0]?.expenseCategory ?? '—'}
            </p>
            {summary.byCategory[0] && (
              <p className="mt-0.5 font-mono text-xs tabular-nums text-[#667085]">
                {formatMoney(summary.byCategory[0].totalAmount, store.currency)} ·{' '}
                {summary.byCategory[0].entryCount} entr{summary.byCategory[0].entryCount === 1 ? 'y' : 'ies'}
              </p>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-lg border border-[#e4e7ec] bg-white p-3.5">
        <Field label="From Date" htmlFor="exp-from">
          <Input
            id="exp-from"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setOffset(0);
            }}
          />
        </Field>
        <Field label="To Date" htmlFor="exp-to">
          <Input
            id="exp-to"
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setOffset(0);
            }}
          />
        </Field>
        <Field label="Category" htmlFor="exp-cat-filter">
          <Input
            id="exp-cat-filter"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setOffset(0);
            }}
            placeholder="All categories"
          />
        </Field>
        <Field label="Payment Mode" htmlFor="exp-mode-filter">
          <Select
            id="exp-mode-filter"
            value={modeFilter}
            onChange={(e) => {
              setModeFilter(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All modes</option>
            <option value="CASH">Cash</option>
            <option value="BANK">Bank</option>
            <option value="ONLINE">Online</option>
          </Select>
        </Field>
      </div>

      {loading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No expenses found"
          description="No shop expenses match the selected date range and filters."
          action={
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Expense
            </Button>
          }
        />
      ) : (
        <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3">Mode</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3] text-sm">
                {rows.map((exp) => (
                  <tr key={exp.expenseId} className="hover:bg-[#f9fafb]">
                    <td className="px-4 py-3 font-mono text-xs text-[#525d6d] whitespace-nowrap">
                      {formatDate(exp.expenseDate)}
                    </td>
                    <td className="px-4 py-3 font-medium text-[#111827]">{exp.expenseCategory}</td>
                    <td className="px-4 py-3 text-xs text-[#525d6d] max-w-[320px] truncate">
                      {exp.description || '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#374151]">
                      {humanizeLabel(exp.paymentMode)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-[#111827] whitespace-nowrap">
                      {formatMoney(exp.amount, store.currency)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEdit(exp)}
                          aria-label={`Edit expense ${exp.expenseCategory}`}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeleteTarget(exp)}
                          className="text-[#b91c1c] hover:bg-[#fef2f2]"
                          aria-label={`Delete expense ${exp.expenseCategory}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Delete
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
            offset={offset}
            total={total}
            onPageChange={setOffset}
          />
        </div>
      )}

      <Modal
        open={formOpen}
        title={editing ? 'Edit Expense' : 'Add Expense'}
        subtitle="Expenses dated on a closed cash register day are locked by the database."
        onClose={() => setFormOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && <Banner tone="error" message={formError} />}

          <Field label="Category" htmlFor="ef-cat" required>
            <Input
              id="ef-cat"
              list="expense-categories"
              value={expenseCategory}
              onChange={(e) => setExpenseCategory(e.target.value)}
              placeholder="e.g. Electricity"
              required
            />
            <datalist id="expense-categories">
              {SUGGESTED_CATEGORIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Field label={`Amount (${store.currency})`} htmlFor="ef-amt" required>
              <Input
                id="ef-amt"
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="font-mono tabular-nums"
                required
              />
            </Field>
            <Field label="Payment Mode" htmlFor="ef-mode" required>
              <Select
                id="ef-mode"
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as ExpensePaymentMode)}
              >
                <option value="CASH">Cash</option>
                <option value="BANK">Bank</option>
                <option value="ONLINE">Online</option>
              </Select>
            </Field>
            <Field label="Date" htmlFor="ef-date" required>
              <Input
                id="ef-date"
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                required
              />
            </Field>
          </div>

          <Field label="Description" htmlFor="ef-desc">
            <Textarea
              id="ef-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional note or bill number"
            />
          </Field>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Record Expense'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete expense entry?"
        description={
          deleteTarget
            ? `Remove ${deleteTarget.expenseCategory} (${formatMoney(deleteTarget.amount, store.currency)}) dated ${formatDate(deleteTarget.expenseDate)}? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete Expense"
        danger
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
