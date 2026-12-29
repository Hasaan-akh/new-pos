import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Pencil, Plus, Search } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { formatDate, formatDateTime, formatMoney, humanizeLabel } from '../../lib/format';
import type {
  PaginatedResponse,
  SupplierDetail,
  SupplierLedgerEntry,
  SupplierRow,
  SupplierTxnType,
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

export function SuppliersView() {
  const { store } = useAuth();
  const [rows, setRows] = useState<SupplierRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [hasPayableOnly, setHasPayableOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create / edit supplier modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);
  const [companyName, setCompanyName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [address, setAddress] = useState('');
  const [openingBalance, setOpeningBalance] = useState('');
  const [openingNotes, setOpeningNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Supplier Khata ledger modal
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerSupplier, setLedgerSupplier] = useState<SupplierDetail | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<SupplierLedgerEntry[]>([]);
  const [ledgerTotal, setLedgerTotal] = useState(0);
  const [ledgerOffset, setLedgerOffset] = useState(0);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [ledgerNotice, setLedgerNotice] = useState<string | null>(null);

  // Ledger entry form
  const [txnType, setTxnType] = useState<SupplierTxnType>('CASH_PAYMENT');
  const [txnAmount, setTxnAmount] = useState('');
  const [invoiceRefNumber, setInvoiceRefNumber] = useState('');
  const [txnNotes, setTxnNotes] = useState('');
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PaginatedResponse<SupplierRow>>('/suppliers', {
        query: {
          limit: PAGE_SIZE,
          offset,
          search: debouncedSearch || undefined,
          hasPayableOnly: hasPayableOnly ? true : undefined,
        },
      });
      setRows(res.data);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load suppliers.');
    } finally {
      setLoading(false);
    }
  }, [offset, debouncedSearch, hasPayableOnly]);

  useEffect(() => {
    void loadSuppliers();
  }, [loadSuppliers]);

  const openCreate = () => {
    setEditing(null);
    setCompanyName('');
    setContactPerson('');
    setPhoneNumber('');
    setAddress('');
    setOpeningBalance('');
    setOpeningNotes('');
    setIsActive(true);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (supplier: SupplierRow) => {
    setEditing(supplier);
    setCompanyName(supplier.companyName);
    setContactPerson(supplier.contactPerson ?? '');
    setPhoneNumber(supplier.phoneNumber);
    setAddress(supplier.address ?? '');
    setOpeningBalance('');
    setOpeningNotes('');
    setIsActive(supplier.isActive);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!companyName.trim()) {
      setFormError('Company name is required.');
      return;
    }
    if (!phoneNumber.trim()) {
      setFormError('Phone number is required.');
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await apiRequest(`/suppliers/${editing.supplierId}`, {
          method: 'PATCH',
          body: {
            companyName: companyName.trim(),
            contactPerson: contactPerson.trim() || null,
            phoneNumber: phoneNumber.trim(),
            address: address.trim() || null,
            isActive,
          },
        });
        setNotice(`Updated supplier ${companyName.trim()}.`);
      } else {
        const opening = openingBalance.trim() ? Number(openingBalance) : 0;
        if (Number.isNaN(opening) || opening < 0) {
          setFormError('Opening balance must be zero or a positive amount.');
          setSaving(false);
          return;
        }
        await apiRequest('/suppliers', {
          method: 'POST',
          body: {
            companyName: companyName.trim(),
            contactPerson: contactPerson.trim() || null,
            phoneNumber: phoneNumber.trim(),
            address: address.trim() || null,
            openingBalance: opening > 0 ? opening : undefined,
            openingBalanceNotes:
              opening > 0 && openingNotes.trim() ? openingNotes.trim() : undefined,
          },
        });
        setNotice(`Added supplier ${companyName.trim()}.`);
      }
      setFormOpen(false);
      await loadSuppliers();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save supplier.');
    } finally {
      setSaving(false);
    }
  };

  const loadLedgerModal = useCallback(async (supplierId: number, pageOffset: number) => {
    setLedgerLoading(true);
    setLedgerError(null);
    try {
      const [detailRes, ledgerRes] = await Promise.all([
        apiRequest<{ data: SupplierDetail }>(`/suppliers/${supplierId}`),
        apiRequest<PaginatedResponse<SupplierLedgerEntry>>(`/suppliers/${supplierId}/ledger`, {
          query: { limit: 15, offset: pageOffset },
        }),
      ]);
      setLedgerSupplier(detailRes.data);
      setLedgerEntries(ledgerRes.data);
      setLedgerTotal(ledgerRes.pagination.total);
    } catch (err) {
      setLedgerError(err instanceof ApiError ? err.message : 'Unable to load supplier ledger.');
    } finally {
      setLedgerLoading(false);
    }
  }, []);

  const openLedger = (supplier: SupplierRow) => {
    setLedgerOpen(true);
    setLedgerSupplier(null);
    setLedgerEntries([]);
    setLedgerOffset(0);
    setLedgerNotice(null);
    setLedgerError(null);
    setTxnType('CASH_PAYMENT');
    setTxnAmount('');
    setInvoiceRefNumber('');
    setTxnNotes('');
    void loadLedgerModal(supplier.supplierId, 0);
  };

  const handlePostLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledgerSupplier) return;
    setLedgerError(null);
    setLedgerNotice(null);

    const amount = Number(txnAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setLedgerError('Enter an amount greater than zero.');
      return;
    }

    setPosting(true);
    try {
      await apiRequest(`/suppliers/${ledgerSupplier.supplierId}/ledger`, {
        method: 'POST',
        body: {
          txnType,
          amount,
          invoiceRefNumber: invoiceRefNumber.trim() || null,
          notes: txnNotes.trim() || null,
        },
      });
      setTxnAmount('');
      setInvoiceRefNumber('');
      setTxnNotes('');
      setLedgerNotice(`${humanizeLabel(txnType)} recorded.`);
      await Promise.all([
        loadLedgerModal(ledgerSupplier.supplierId, 0),
        loadSuppliers(),
      ]);
      setLedgerOffset(0);
    } catch (err) {
      setLedgerError(err instanceof ApiError ? err.message : 'Unable to record ledger entry.');
    } finally {
      setPosting(false);
    }
  };

  const openInvoices = (ledgerSupplier?.recentInvoices ?? []).filter((inv) => inv.balanceDue > 0);
  const totalPayableOnPage = rows.reduce((sum, r) => sum + r.currentPayable, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-sm text-[#525d6d]">
            Track distributors, payables, and append-only supplier Khata payments.
          </p>
          {!loading && rows.length > 0 && (
            <p className="mt-1 text-xs text-[#667085] tabular-nums">
              {total} supplier{total === 1 ? '' : 's'} · Page payable{' '}
              <span className="font-mono text-[#111827]">
                {formatMoney(totalPayableOnPage, store.currency)}
              </span>
            </p>
          )}
        </div>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Supplier
        </Button>
      </div>

      {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice(null)} />}
      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border border-[#e4e7ec] bg-white p-3.5">
        <div className="relative flex-1">
          <Search
            className="h-4 w-4 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by company, contact person, or phone..."
            aria-label="Search suppliers"
            className="pl-9"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-sm text-[#374151] whitespace-nowrap shrink-0 cursor-pointer px-1">
          <input
            type="checkbox"
            checked={hasPayableOnly}
            onChange={(e) => {
              setHasPayableOnly(e.target.checked);
              setOffset(0);
            }}
            className="h-4 w-4 rounded border-[#d0d5dd] accent-[#14532d]"
          />
          With payable only
        </label>
      </div>

      {loading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No suppliers found"
          description={
            debouncedSearch || hasPayableOnly
              ? 'Try clearing your search or payable filter to see all suppliers.'
              : 'Add your first wholesale distributor to begin recording purchase invoices.'
          }
          action={
            !debouncedSearch && !hasPayableOnly ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Supplier
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                  <th className="px-4 py-3">Company</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3 text-right">Current Payable</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3] text-sm">
                {rows.map((s) => (
                  <tr key={s.supplierId} className="hover:bg-[#f9fafb]">
                    <td className="px-4 py-3 font-medium text-[#111827]">
                      <div>{s.companyName}</div>
                      {s.address && (
                        <div className="text-xs font-normal text-[#667085] truncate max-w-[260px]">
                          {s.address}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[#374151]">{s.contactPerson || '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs text-[#374151] tabular-nums">
                      {s.phoneNumber}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums font-medium ${
                        s.currentPayable > 0 ? 'text-[#b45309]' : 'text-[#111827]'
                      }`}
                    >
                      {formatMoney(s.currentPayable, store.currency)}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#525d6d]">
                      {s.isActive ? 'Active' : 'Inactive'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <Button variant="secondary" size="sm" onClick={() => openLedger(s)}>
                          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          Khata Ledger
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEdit(s)}
                          aria-label={`Edit ${s.companyName}`}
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
            offset={offset}
            total={total}
            onPageChange={setOffset}
          />
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        open={formOpen}
        title={editing ? 'Edit Supplier' : 'Add Supplier'}
        subtitle={
          editing
            ? 'Payable balances can only be changed through Khata ledger entries.'
            : 'Optionally include an opening payable balance from your existing register.'
        }
        onClose={() => setFormOpen(false)}
      >
        <form onSubmit={handleSaveSupplier} className="space-y-4">
          {formError && <Banner tone="error" message={formError} />}

          <Field label="Company Name" htmlFor="sup-company" required>
            <Input
              id="sup-company"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="e.g. Metro Wholesale Distributors"
              required
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Contact Person" htmlFor="sup-contact">
              <Input
                id="sup-contact"
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                placeholder="e.g. Bilal Ahmed"
              />
            </Field>
            <Field label="Phone Number" htmlFor="sup-phone" required>
              <Input
                id="sup-phone"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="e.g. 0300-1234567"
                required
              />
            </Field>
          </div>

          <Field label="Address" htmlFor="sup-address">
            <Textarea
              id="sup-address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Market location or warehouse address"
            />
          </Field>

          {!editing ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-[#eef0f3] pt-4">
              <Field
                label={`Opening Payable (${store.currency})`}
                htmlFor="sup-opening"
                hint="Leave blank if no prior balance is owed."
              >
                <Input
                  id="sup-opening"
                  type="number"
                  min="0"
                  step="0.01"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  placeholder="0.00"
                  className="font-mono tabular-nums"
                />
              </Field>
              <Field label="Opening Balance Notes" htmlFor="sup-opening-notes">
                <Input
                  id="sup-opening-notes"
                  value={openingNotes}
                  onChange={(e) => setOpeningNotes(e.target.value)}
                  placeholder="Previous register balance"
                />
              </Field>
            </div>
          ) : (
            <label className="inline-flex items-center gap-2 text-sm text-[#374151] cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-[#d0d5dd] accent-[#14532d]"
              />
              Supplier is active
            </label>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Supplier'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Supplier Khata Ledger Modal */}
      <Modal
        open={ledgerOpen}
        size="xl"
        title={ledgerSupplier ? `${ledgerSupplier.companyName} — Khata Ledger` : 'Supplier Khata Ledger'}
        subtitle={
          ledgerSupplier
            ? `${ledgerSupplier.phoneNumber} · Current payable ${formatMoney(ledgerSupplier.currentPayable, store.currency)}`
            : 'Loading supplier details...'
        }
        onClose={() => setLedgerOpen(false)}
      >
        <div className="space-y-5">
          {ledgerNotice && (
            <Banner tone="success" message={ledgerNotice} onDismiss={() => setLedgerNotice(null)} />
          )}
          {ledgerError && (
            <Banner tone="error" message={ledgerError} onDismiss={() => setLedgerError(null)} />
          )}

          {ledgerSupplier && (
            <form
              onSubmit={handlePostLedger}
              className="rounded-lg border border-[#e4e7ec] bg-[#f9fafb] p-4 space-y-3"
            >
              <p className="text-sm font-semibold text-[#111827]">Record Ledger Entry</p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <Field label="Entry Type" htmlFor="sup-txn-type">
                  <Select
                    id="sup-txn-type"
                    value={txnType}
                    onChange={(e) => {
                      const next = e.target.value as SupplierTxnType;
                      setTxnType(next);
                      if (next !== 'CASH_PAYMENT' && next !== 'PURCHASE_RETURN') {
                        setInvoiceRefNumber('');
                      }
                    }}
                  >
                    <option value="CASH_PAYMENT">Cash Payment</option>
                    <option value="PURCHASE_RETURN">Purchase Return</option>
                    <option value="STOCK_PURCHASE_CREDIT">Stock Purchase Credit</option>
                    <option value="OPENING_BALANCE">Opening Balance</option>
                  </Select>
                </Field>

                <Field label={`Amount (${store.currency})`} htmlFor="sup-txn-amount" required>
                  <Input
                    id="sup-txn-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={txnAmount}
                    onChange={(e) => setTxnAmount(e.target.value)}
                    placeholder="0.00"
                    className="font-mono tabular-nums"
                    required
                  />
                </Field>

                <Field
                  label="Invoice Reference"
                  htmlFor="sup-txn-inv"
                  hint={
                    txnType === 'CASH_PAYMENT' && openInvoices.length > 0
                      ? 'Optional — updates invoice status.'
                      : 'Optional invoice number.'
                  }
                >
                  {txnType === 'CASH_PAYMENT' && openInvoices.length > 0 ? (
                    <Select
                      id="sup-txn-inv"
                      value={invoiceRefNumber}
                      onChange={(e) => {
                        const val = e.target.value;
                        setInvoiceRefNumber(val);
                        const match = openInvoices.find((i) => i.invoiceNumber === val);
                        if (match && !txnAmount) {
                          setTxnAmount(match.balanceDue.toFixed(2));
                        }
                      }}
                    >
                      <option value="">General payment (no invoice)</option>
                      {openInvoices.map((inv) => (
                        <option key={inv.invoiceId} value={inv.invoiceNumber}>
                          {inv.invoiceNumber} — Due {formatMoney(inv.balanceDue, store.currency)}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      id="sup-txn-inv"
                      value={invoiceRefNumber}
                      onChange={(e) => setInvoiceRefNumber(e.target.value)}
                      placeholder="INV-..."
                    />
                  )}
                </Field>

                <Field label="Notes" htmlFor="sup-txn-notes">
                  <Input
                    id="sup-txn-notes"
                    value={txnNotes}
                    onChange={(e) => setTxnNotes(e.target.value)}
                    placeholder="Receipt or payment note"
                  />
                </Field>
              </div>
              <div className="flex items-center justify-end">
                <Button type="submit" size="sm" disabled={posting}>
                  {posting ? 'Posting...' : 'Post Entry'}
                </Button>
              </div>
            </form>
          )}

          {ledgerSupplier && ledgerSupplier.recentInvoices.length > 0 && (
            <div>
              <h3 className="text-xs font-medium text-[#525d6d] mb-2">Recent Purchase Invoices</h3>
              <div className="rounded-lg border border-[#e4e7ec] overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[#525d6d]">
                      <th className="px-3 py-2">Invoice</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2 text-right">Paid</th>
                      <th className="px-3 py-2 text-right">Balance Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef0f3]">
                    {ledgerSupplier.recentInvoices.slice(0, 5).map((inv) => (
                      <tr key={inv.invoiceId}>
                        <td className="px-3 py-2 font-mono text-[#111827]">{inv.invoiceNumber}</td>
                        <td className="px-3 py-2 font-mono text-[#525d6d]">
                          {formatDate(inv.purchaseDate)}
                        </td>
                        <td className="px-3 py-2 text-[#374151]">
                          {humanizeLabel(inv.paymentStatus)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatMoney(inv.totalInvoiceAmount, store.currency)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[#525d6d]">
                          {formatMoney(inv.paidAmount, store.currency)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono tabular-nums font-medium ${
                            inv.balanceDue > 0 ? 'text-[#b45309]' : 'text-[#166534]'
                          }`}
                        >
                          {formatMoney(inv.balanceDue, store.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div>
            <h3 className="text-xs font-medium text-[#525d6d] mb-2">Append-Only Ledger History</h3>
            {ledgerLoading && !ledgerSupplier ? (
              <TableSkeleton rows={4} cols={5} />
            ) : ledgerEntries.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#d0d5dd] p-6 text-center text-sm text-[#525d6d]">
                No ledger entries recorded yet for this supplier.
              </p>
            ) : (
              <div className="rounded-lg border border-[#e4e7ec] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-xs font-medium text-[#525d6d]">
                        <th className="px-3 py-2.5">Date</th>
                        <th className="px-3 py-2.5">Type</th>
                        <th className="px-3 py-2.5">Invoice</th>
                        <th className="px-3 py-2.5">Notes</th>
                        <th className="px-3 py-2.5 text-right">Amount</th>
                        <th className="px-3 py-2.5 text-right">Running Payable</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef0f3]">
                      {ledgerEntries.map((entry) => {
                        const increasesPayable =
                          entry.txnType === 'STOCK_PURCHASE_CREDIT' ||
                          entry.txnType === 'OPENING_BALANCE';
                        return (
                          <tr key={entry.ledgerId}>
                            <td className="px-3 py-2.5 font-mono text-xs text-[#525d6d] whitespace-nowrap">
                              {formatDateTime(entry.createdAt)}
                            </td>
                            <td className="px-3 py-2.5 text-xs font-medium text-[#111827] whitespace-nowrap">
                              {humanizeLabel(entry.txnType)}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-xs text-[#374151]">
                              {entry.invoiceRefNumber || '—'}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-[#525d6d]">
                              {entry.notes || '—'}
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                                increasesPayable ? 'text-[#b45309]' : 'text-[#166534]'
                              }`}
                            >
                              {increasesPayable ? '+' : '−'}
                              {formatMoney(entry.amount, store.currency)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-[#111827] whitespace-nowrap">
                              {formatMoney(entry.runningBalance, store.currency)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {ledgerSupplier && (
                  <PaginationBar
                    limit={15}
                    offset={ledgerOffset}
                    total={ledgerTotal}
                    onPageChange={(next) => {
                      setLedgerOffset(next);
                      void loadLedgerModal(ledgerSupplier.supplierId, next);
                    }}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
