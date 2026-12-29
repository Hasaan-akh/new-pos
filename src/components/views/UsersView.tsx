import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Pencil, Plus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { formatDate } from '../../lib/format';
import type { AppRole, AppUserRow, PaginatedResponse } from '../../types/pos';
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

const PAGE_SIZE = 25;

export function UsersView() {
  const { user: currentUser } = useAuth();
  const [rows, setRows] = useState<AppUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create user modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<AppRole>('CASHIER');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Edit user modal
  const [editing, setEditing] = useState<AppUserRow | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<AppRole>('CASHIER');
  const [editActive, setEditActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<AppUserRow | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PaginatedResponse<AppUserRow>>('/users', {
        query: { limit: PAGE_SIZE, offset },
      });
      setRows(res.data);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load staff accounts.');
    } finally {
      setLoading(false);
    }
  }, [offset]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      await apiRequest('/users', {
        method: 'POST',
        body: {
          username: newUsername.trim(),
          fullName: newFullName.trim(),
          role: newRole,
          password: newPassword,
        },
      });
      setCreateOpen(false);
      setNewUsername('');
      setNewFullName('');
      setNewRole('CASHIER');
      setNewPassword('');
      setNotice('Staff account created.');
      await loadUsers();
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : 'Unable to create account.');
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (row: AppUserRow) => {
    setEditing(row);
    setEditFullName(row.fullName);
    setEditRole(row.role);
    setEditActive(row.isActive);
    setEditError(null);
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditError(null);
    setSaving(true);
    try {
      await apiRequest(`/users/${editing.userId}`, {
        method: 'PATCH',
        body: {
          fullName: editFullName.trim(),
          role: editRole,
          isActive: editActive,
        },
      });
      setEditing(null);
      setNotice('Staff account updated.');
      await loadUsers();
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Unable to update account.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError(null);
    setResetting(true);
    try {
      await apiRequest(`/users/${resetTarget.userId}/reset-password`, {
        method: 'POST',
        body: { newPassword: resetPassword },
      });
      setResetTarget(null);
      setResetPassword('');
      setNotice(`Password reset for ${resetTarget.username}.`);
    } catch (err) {
      setResetError(err instanceof ApiError ? err.message : 'Unable to reset password.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <p className="text-sm text-[#525d6d]">
          Manage Admin and Cashier sign-in accounts. Cashiers are restricted to Checkout, Products,
          Customers, and Sales.
        </p>
        <Button
          onClick={() => {
            setCreateError(null);
            setCreateOpen(true);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Staff Account
        </Button>
      </div>

      {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice(null)} />}
      {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

      {loading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No staff accounts"
          description="Create cashier or additional owner accounts to manage access."
        />
      ) : (
        <div className="rounded-lg border border-[#e4e7ec] bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#e4e7ec] bg-[#f9fafb] text-[12px] font-medium text-[#525d6d]">
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Username</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3]">
                {rows.map((row) => (
                  <tr key={row.userId} className="hover:bg-[#f9fafb]">
                    <td className="px-4 py-3 font-medium text-[#111827]">
                      {row.fullName}
                      {row.userId === currentUser?.userId && (
                        <span className="ml-2 text-xs font-normal text-[#667085]">(You)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#374151]">{row.username}</td>
                    <td className="px-4 py-3 text-xs font-medium text-[#111827]">
                      {row.role === 'ADMIN' ? 'Admin' : 'Cashier'}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#525d6d]">
                      {row.isActive ? 'Active' : 'Inactive'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#525d6d]">
                      {formatDate(row.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => openEdit(row)}>
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setResetTarget(row);
                            setResetPassword('');
                            setResetError(null);
                          }}
                        >
                          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                          Reset Password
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

      {/* Create Staff Modal */}
      <Modal
        open={createOpen}
        title="Add Staff Account"
        subtitle="Password must be at least 8 characters and include letters and numbers."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {createError && <Banner tone="error" message={createError} />}
          <Field label="Full Name" htmlFor="nu-name" required>
            <Input
              id="nu-name"
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder="e.g. Hassan Ali"
              required
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Username" htmlFor="nu-user" required>
              <Input
                id="nu-user"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="e.g. cashier1"
                className="font-mono"
                required
              />
            </Field>
            <Field label="Role" htmlFor="nu-role" required>
              <Select
                id="nu-role"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as AppRole)}
              >
                <option value="CASHIER">Cashier (Counter only)</option>
                <option value="ADMIN">Admin (Full access)</option>
              </Select>
            </Field>
          </div>
          <Field label="Temporary Password" htmlFor="nu-pass" required>
            <Input
              id="nu-pass"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              minLength={8}
              required
            />
          </Field>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? 'Creating...' : 'Create Account'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Staff Modal */}
      <Modal
        open={Boolean(editing)}
        title={editing ? `Edit Account — ${editing.username}` : 'Edit Account'}
        onClose={() => setEditing(null)}
      >
        <form onSubmit={handleEdit} className="space-y-4">
          {editError && <Banner tone="error" message={editError} />}
          <Field label="Full Name" htmlFor="eu-name" required>
            <Input
              id="eu-name"
              value={editFullName}
              onChange={(e) => setEditFullName(e.target.value)}
              required
            />
          </Field>
          <Field label="Role" htmlFor="eu-role" required>
            <Select
              id="eu-role"
              value={editRole}
              onChange={(e) => setEditRole(e.target.value as AppRole)}
            >
              <option value="CASHIER">Cashier</option>
              <option value="ADMIN">Admin</option>
            </Select>
          </Field>
          <label className="inline-flex items-center gap-2 text-sm text-[#374151] cursor-pointer">
            <input
              type="checkbox"
              checked={editActive}
              disabled={editing?.userId === currentUser?.userId}
              onChange={(e) => setEditActive(e.target.checked)}
              className="h-4 w-4 rounded border-[#d0d5dd] accent-[#14532d]"
            />
            Account is active
          </label>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setEditing(null)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        title={resetTarget ? `Reset Password — ${resetTarget.username}` : 'Reset Password'}
        subtitle="Minimum 8 characters including both letters and numbers."
        onClose={() => setResetTarget(null)}
        size="sm"
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          {resetError && <Banner tone="error" message={resetError} />}
          <Field label="New Password" htmlFor="rp-pass" required>
            <Input
              id="rp-pass"
              type="password"
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              minLength={8}
              required
            />
          </Field>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => setResetTarget(null)}
              disabled={resetting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={resetting}>
              {resetting ? 'Updating...' : 'Set New Password'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
