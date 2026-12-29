import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { formatDateTime, formatMoney, humanizeLabel } from '../../lib/format';
import type { CustomerDetail, CustomerRow, PaginatedResponse } from '../../types/pos';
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

export function CustomersView() {
  const { user, store } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const limit = 25;
  const [search, setSearch] = useState('');
  const [hasBalanceOnly, setHasBalanceOnly] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [form, setForm] = useState({
    fullName: '',
    phoneNumber: '',
    address: '',
    maxCreditLimit: '5000',
    openingBalance: '',
    isActive: true,
  });
  const [saving, setSaving] = useState(false);

  const [selectedCustomer, setSelectedCustomer] = useState<CustomerDetail | null>(null);
  const [ledgerTxnType, setLedgerTxnType] = useState<'CASH_PAYMENT' | 'SALE_RETURN' | 'OPENING_BALANCE'>('CASH_PAYMENT');
  const [ledgerAmount, setLedgerAmount] = useState('');
  const [ledgerNotes, setLedgerNotes] = useState('');
  const [postingLedger, setPostingLedger] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PaginatedResponse<CustomerRow>>('/customers', {
        query: {
          limit,
          offset,
          search: search.trim() || undefined,
          hasBalanceOnly: hasBalanceOnly || undefined,
        },
      });
      setCustomers(res.data);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load customers.');
    } finally {
      setLoading(false);
    }
  }, [search, hasBalanceOnly, offset]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 150);
    return () => clearTimeout(timer);
  }, [load]);

  async function openKhata(customerId: number) {
    setError(null);
    try {
      const res = await apiRequest<{ data: CustomerDetail }>(`/customers/${customerId}`);
      setSelectedCustomer(res.data);
      setLedgerTxnType('CASH_PAYMENT');
      setLedgerAmount('');
      setLedgerNotes('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load customer ledger.');
    }
  }

  function openCreate() {
    setEditing(null);
    setForm({
      fullName: '',
      phoneNumber: '',
      address: '',
      maxCreditLimit: '5000',
      openingBalance: '',
      isActive: true,
    });
    setFormOpen(true);
  }

  function openEdit(c: CustomerRow) {
    setEditing(c);
    setForm({
      fullName: c.fullName,
      phoneNumber: c.phoneNumber,
      address: c.address ?? '',
      maxCreditLimit: String(c.maxCreditLimit),
      openingBalance: '',
      isActive: c.isActive,
    });
    setFormOpen(true);
  }

  async function handleSaveCustomer(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editing) {
        await apiRequest(`/customers/${editing.customerId}`, {
          method: 'PATCH',
          body: {
            fullName: form.fullName.trim(),
            phoneNumber: form.phoneNumber.trim(),
            address: form.address.trim() || null,
            maxCreditLimit: Number.parseFloat(form.maxCreditLimit) || 0,
            isActive: form.isActive,
          },
        });
        setSuccess(`Updated ${form.fullName}.`);
      } else {
        const body: Record<string, unknown> = {
          fullName: form.fullName.trim(),
          phoneNumber: form.phoneNumber.trim(),
          address: form.address.trim() || null,
        };
        if (isAdmin) {
          body.maxCreditLimit = Number.parseFloat(form.maxCreditLimit) || 0;
          const opening = Number.parseFloat(form.openingBalance);
          if (Number.isFinite(opening) && opening > 0) {
            body.openingBalance = opening;
          }
        }
        await apiRequest('/customers', { method: 'POST', body });
        setSuccess(`Created customer ${form.fullName}.`);
      }
      setFormOpen(false);
      void load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save customer.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePostLedger(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCustomer) return;
    const amount = Number.parseFloat(ledgerAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter a valid amount greater than zero.');
      return;
    }
    setPostingLedger(true);
    setError(null);
    try {
      await apiRequest(`/customers/${selectedCustomer.customerId}/ledger`, {
        method: 'POST',
        body: {
          txnType: ledgerTxnType,
          amount,
          notes: ledgerNotes.trim() || null,
        },
      });
      setSuccess(`Recorded ${humanizeLabel(ledgerTxnType)} of ${formatMoney(amount, store.currency)}.`);
      await openKhata(selectedCustomer.customerId);
      void load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not record ledger entry.');
    } finally {
      setPostingLedger(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative w-full sm:w-80">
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
              placeholder="Search name or phone"
              className="pl-9"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-sm text-[#374151] cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={hasBalanceOnly}
              onChange={(e) => {
                setHasBalanceOnly(e.target.checked);
                setOffset(0);
              }}
              className="h-4 w-4 accent-[#14532d]"
            />
            With balance only
          </label>
        </div>

        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add customer
        </Button>
      </div>

      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <Banner tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {loading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : customers.length === 0 ? (
        <EmptyState
          title="No customers found"
          description="Create a customer profile to track credit sales and khata recoveries."
          action={
            <Button size="sm" onClick={openCreate}>
              Add customer
            </Button>
          }
        />
      ) : (
        <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-left text-xs font-medium text-[#525d6d]">
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3 text-right">Credit limit</th>
                <th className="px-4 py-3 text-right">Current balance</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef0f3]">
              {customers.map((c) => (
                <tr key={c.customerId} className="hover:bg-[#f9fafb]">
                  <td className="px-4 py-3">
                    <p className="font-medium text-[#111827]">{c.fullName}</p>
                    {c.address && <p className="text-xs text-[#667085] truncate max-w-xs">{c.address}</p>}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[#374151]">{c.phoneNumber}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#525d6d]">
                    {formatMoney(c.maxCreditLimit, store.currency)}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-mono tabular-nums font-medium ${
                      c.currentBalance > 0 ? 'text-[#92400e]' : 'text-[#111827]'
                    }`}
                  >
                    {formatMoney(c.currentBalance, store.currency)}
                  </td>
                  <td className="px-4 py-3 text-xs text-[#525d6d]">
                    {c.isActive ? 'Active' : 'Inactive'}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => void openKhata(c.customerId)}
                      className="text-xs font-medium text-[#14532d] hover:underline mr-3 cursor-pointer"
                    >
                      Khata
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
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
      )}

      {/* Create / Edit Customer */}
      <Modal
        open={formOpen}
        title={editing ? 'Edit customer' : 'Add customer'}
        onClose={() => setFormOpen(false)}
        size="md"
      >
        <form onSubmit={handleSaveCustomer} className="space-y-4">
          <Field label="Full name" htmlFor="cust-name" required>
            <Input
              id="cust-name"
              value={form.fullName}
              onChange={(e) => setForm((s) => ({ ...s, fullName: e.target.value }))}
              required
              maxLength={150}
            />
          </Field>
          <Field label="Phone number" htmlFor="cust-phone" required>
            <Input
              id="cust-phone"
              value={form.phoneNumber}
              onChange={(e) => setForm((s) => ({ ...s, phoneNumber: e.target.value }))}
              placeholder="0300-1234567"
              required
              maxLength={20}
            />
          </Field>
          <Field label="Address" htmlFor="cust-address">
            <Textarea
              id="cust-address"
              value={form.address}
              onChange={(e) => setForm((s) => ({ ...s, address: e.target.value }))}
              maxLength={500}
            />
          </Field>
          {isAdmin && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label={`Credit limit (${store.currency})`} htmlFor="cust-limit">
                <Input
                  id="cust-limit"
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.maxCreditLimit}
                  onChange={(e) => setForm((s) => ({ ...s, maxCreditLimit: e.target.value }))}
                  className="font-mono tabular-nums"
                />
              </Field>
              {!editing && (
                <Field label={`Opening balance (${store.currency})`} htmlFor="cust-opening">
                  <Input
                    id="cust-opening"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={form.openingBalance}
                    onChange={(e) => setForm((s) => ({ ...s, openingBalance: e.target.value }))}
                    className="font-mono tabular-nums"
                  />
                </Field>
              )}
            </div>
          )}
          {editing && (
            <label className="inline-flex items-center gap-2 text-sm text-[#374151] cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm((s) => ({ ...s, isActive: e.target.checked }))}
                className="h-4 w-4 accent-[#14532d]"
              />
              Account is active
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save changes' : 'Create customer'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Customer Khata Drawer/Modal */}
      <Modal
        open={Boolean(selectedCustomer)}
        title={selectedCustomer ? `${selectedCustomer.fullName} — Khata` : ''}
        subtitle={
          selectedCustomer
            ? `${selectedCustomer.phoneNumber} · Balance ${formatMoney(selectedCustomer.currentBalance, store.currency)} · Limit ${formatMoney(selectedCustomer.maxCreditLimit, store.currency)}`
            : undefined
        }
        onClose={() => setSelectedCustomer(null)}
        size="xl"
      >
        {selectedCustomer && (
          <div className="space-y-6">
            <form
              onSubmit={handlePostLedger}
              className="grid grid-cols-1 sm:grid-cols-12 gap-3 rounded-md border border-[#e4e7ec] bg-[#f9fafb] p-4 items-end"
            >
              <div className="sm:col-span-3">
                <Field label="Entry type" htmlFor="cust-txn-type">
                  <Select
                    id="cust-txn-type"
                    value={ledgerTxnType}
                    onChange={(e) =>
                      setLedgerTxnType(
                        e.target.value as 'CASH_PAYMENT' | 'SALE_RETURN' | 'OPENING_BALANCE'
                      )
                    }
                  >
                    <option value="CASH_PAYMENT">Cash payment</option>
                    <option value="SALE_RETURN">Sale return</option>
                    {isAdmin && <option value="OPENING_BALANCE">Opening balance</option>}
                  </Select>
                </Field>
              </div>
              <div className="sm:col-span-3">
                <Field label={`Amount (${store.currency})`} htmlFor="cust-txn-amount" required>
                  <Input
                    id="cust-txn-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={ledgerAmount}
                    onChange={(e) => setLedgerAmount(e.target.value)}
                    required
                    className="font-mono tabular-nums"
                  />
                </Field>
              </div>
              <div className="sm:col-span-4">
                <Field label="Notes" htmlFor="cust-txn-notes">
                  <Input
                    id="cust-txn-notes"
                    value={ledgerNotes}
                    onChange={(e) => setLedgerNotes(e.target.value)}
                    placeholder="Optional note"
                    maxLength={500}
                  />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" className="w-full" disabled={postingLedger}>
                  {postingLedger ? 'Saving...' : 'Record'}
                </Button>
              </div>
            </form>

            <div>
              <h3 className="text-sm font-semibold text-[#111827] mb-2">Recent ledger entries</h3>
              {selectedCustomer.recentLedger.length === 0 ? (
                <p className="text-sm text-[#667085]">No khata entries recorded yet.</p>
              ) : (
                <div className="overflow-x-auto border border-[#e4e7ec] rounded-md">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-left text-[#525d6d]">
                        <th className="px-3 py-2 font-medium">Date</th>
                        <th className="px-3 py-2 font-medium">Type</th>
                        <th className="px-3 py-2 font-medium">Notes</th>
                        <th className="px-3 py-2 text-right font-medium">Amount</th>
                        <th className="px-3 py-2 text-right font-medium">Running balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef0f3]">
                      {selectedCustomer.recentLedger.map((entry) => {
                        const increases =
                          entry.txnType === 'SALE_CREDIT' || entry.txnType === 'OPENING_BALANCE';
                        return (
                          <tr key={entry.ledgerId}>
                            <td className="px-3 py-2 font-mono text-[#525d6d] whitespace-nowrap">
                              {formatDateTime(entry.createdAt)}
                            </td>
                            <td className="px-3 py-2 font-medium text-[#111827] whitespace-nowrap">
                              {humanizeLabel(entry.txnType)}
                            </td>
                            <td className="px-3 py-2 text-[#525d6d]">{entry.notes ?? '—'}</td>
                            <td
                              className={`px-3 py-2 text-right font-mono tabular-nums font-medium ${
                                increases ? 'text-[#92400e]' : 'text-[#166534]'
                              }`}
                            >
                              {increases ? '+' : '-'}
                              {formatMoney(entry.amount, store.currency)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-[#111827]">
                              {formatMoney(entry.runningBalance, store.currency)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
