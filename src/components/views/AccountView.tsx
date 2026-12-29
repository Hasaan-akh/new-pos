import React, { useState } from 'react';
import { LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { humanizeLabel } from '../../lib/format';
import { Banner, Button, Field, Input } from '../ui/Primitives';

export function AccountView() {
  const { user, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!user) return null;

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setSaving(true);
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice('Your password has been updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-4xl">
      <div className="rounded-lg border border-[#e4e7ec] bg-white p-6 space-y-5 h-fit">
        <div>
          <h2 className="text-base font-semibold text-[#111827]">{user.fullName}</h2>
          <p className="text-sm text-[#525d6d] mt-0.5">
            <span className="font-mono">{user.username}</span> ·{' '}
            {user.role === 'ADMIN' ? 'Store Owner (Admin)' : 'Cashier'}
          </p>
        </div>

        <div className="border-t border-[#eef0f3] pt-4">
          <h3 className="text-xs font-medium text-[#525d6d] mb-2">Role Permissions</h3>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-y-1.5 gap-x-4 text-xs text-[#374151]">
            {user.capabilities.map((cap) => (
              <li key={cap}>{humanizeLabel(cap.replace(':', ' '))}</li>
            ))}
          </ul>
        </div>

        <div className="border-t border-[#eef0f3] pt-4">
          <Button variant="secondary" onClick={() => void logout()}>
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign Out
          </Button>
        </div>
      </div>

      <div className="rounded-lg border border-[#e4e7ec] bg-white p-6 space-y-4 h-fit">
        <div>
          <h2 className="text-base font-semibold text-[#111827]">Change Password</h2>
          <p className="text-xs text-[#525d6d] mt-0.5">
            Use at least 8 characters including letters and numbers.
          </p>
        </div>

        {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice(null)} />}
        {error && <Banner tone="error" message={error} onDismiss={() => setError(null)} />}

        <form onSubmit={handleChangePassword} className="space-y-4">
          <Field label="Current Password" htmlFor="cp-current" required>
            <Input
              id="cp-current"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
          </Field>
          <Field label="New Password" htmlFor="cp-new" required>
            <Input
              id="cp-new"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              minLength={8}
              required
            />
          </Field>
          <Field label="Confirm New Password" htmlFor="cp-confirm" required>
            <Input
              id="cp-confirm"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              minLength={8}
              required
            />
          </Field>
          <Button type="submit" disabled={saving}>
            {saving ? 'Updating...' : 'Update Password'}
          </Button>
        </form>
      </div>
    </div>
  );
}
