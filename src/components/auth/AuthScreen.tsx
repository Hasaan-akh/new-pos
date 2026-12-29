import React, { useState } from 'react';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';
import { Banner, Button, Field, Input } from '../ui/Primitives';

export function AuthScreen() {
  const { store, bootstrapStatus, initError, refreshBootstrap, login, bootstrapAdmin } = useAuth();
  const isBootstrap = Boolean(bootstrapStatus?.needsBootstrap);

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [bootstrapPasscode, setBootstrapPasscode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (isBootstrap) {
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
        setError('Password must be at least 8 characters and include both letters and numbers.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (isBootstrap) {
        await bootstrapAdmin({
          fullName: fullName.trim(),
          username: username.trim(),
          password,
          bootstrapPasscode: bootstrapStatus?.passcodeRequired ? bootstrapPasscode : undefined,
        });
      } else {
        await login(username.trim(), password);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f7f8fa] lg:grid lg:grid-cols-12">
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-[#14532d] text-white p-12">
        <div>
          <p className="text-lg font-semibold tracking-tight">{store.storeName}</p>
          <p className="mt-1 text-sm text-[#d1fae5]">Point of Sale and Daily Ledger</p>
        </div>

        <div className="max-w-md space-y-6">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight text-white">
            Fast counter billing, FIFO batch stock, and exact khata balances.
          </h1>
          <div className="space-y-4 border-t border-white/15 pt-6 text-sm text-[#dcfce7]">
            <div>
              <p className="font-medium text-white">Role-scoped access</p>
              <p className="mt-0.5 text-[#bbf7d0]">
                Separate permissions protect wholesale costs, supplier accounts, expenses, and cash register closes.
              </p>
            </div>
            <div>
              <p className="font-medium text-white">Audit-safe ledgers</p>
              <p className="mt-0.5 text-[#bbf7d0]">
                Stock deductions, customer credit limits, supplier payables, and closed days are enforced directly by PostgreSQL triggers.
              </p>
            </div>
          </div>
        </div>

        <p className="text-xs text-[#bbf7d0]">
          Session credentials stay in memory for counter security.
        </p>
      </aside>

      <main className="flex min-h-screen lg:col-span-7 items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="mb-6 lg:hidden">
            <p className="text-lg font-semibold tracking-tight text-[#111827]">{store.storeName}</p>
            <p className="text-xs text-[#525d6d]">Point of Sale and Daily Ledger</p>
          </div>

          <div className="rounded-lg border border-[#e4e7ec] bg-white p-6 sm:p-8">
            <div className="mb-6">
              {isBootstrap && (
                <div className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-[#14532d]">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>One-time initial setup</span>
                </div>
              )}
              <h2 className="text-xl font-semibold tracking-tight text-[#111827]">
                {isBootstrap ? 'Create store owner account' : 'Sign in to counter'}
              </h2>
              <p className="mt-1 text-sm text-[#525d6d]">
                {isBootstrap
                  ? 'No accounts exist yet. Create the first administrator login to lock setup and open the store.'
                  : 'Enter your assigned username and password to access your POS workspace.'}
              </p>
            </div>

            {initError && (
              <div className="mb-4 space-y-2">
                <Banner tone="error" message={initError} />
                <Button variant="secondary" size="sm" onClick={() => void refreshBootstrap()}>
                  Retry connection
                </Button>
              </div>
            )}

            {error && (
              <div className="mb-4">
                <Banner tone="error" message={error} onDismiss={() => setError(null)} />
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {isBootstrap && (
                <Field label="Full name" htmlFor="auth-full-name" required>
                  <Input
                    id="auth-full-name"
                    name="fullName"
                    autoComplete="name"
                    placeholder="e.g. Store Owner"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    minLength={2}
                    maxLength={150}
                  />
                </Field>
              )}

              <Field
                label="Username"
                htmlFor="auth-username"
                required
                hint={isBootstrap ? '3–50 characters: letters, numbers, dot, underscore, or hyphen.' : undefined}
              >
                <Input
                  id="auth-username"
                  name="username"
                  autoComplete="username"
                  placeholder={isBootstrap ? 'e.g. owner' : 'Enter username'}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  maxLength={50}
                />
              </Field>

              <Field
                label="Password"
                htmlFor="auth-password"
                required
                hint={isBootstrap ? 'At least 8 characters with letters and numbers.' : undefined}
              >
                <div className="relative">
                  <Input
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isBootstrap ? 'new-password' : 'current-password'}
                    placeholder="Enter password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    maxLength={128}
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#525d6d] hover:text-[#111827] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </Field>

              {isBootstrap && (
                <Field label="Confirm password" htmlFor="auth-confirm-password" required>
                  <Input
                    id="auth-confirm-password"
                    name="confirmPassword"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    maxLength={128}
                  />
                </Field>
              )}

              {isBootstrap && bootstrapStatus?.passcodeRequired && (
                <Field label="Setup passcode" htmlFor="auth-passcode" required>
                  <Input
                    id="auth-passcode"
                    name="bootstrapPasscode"
                    type="password"
                    placeholder="Enter configured setup passcode"
                    value={bootstrapPasscode}
                    onChange={(e) => setBootstrapPasscode(e.target.value)}
                    required
                  />
                </Field>
              )}

              <Button type="submit" size="lg" className="w-full mt-2" disabled={submitting}>
                {submitting
                  ? isBootstrap
                    ? 'Creating account...'
                    : 'Signing in...'
                  : isBootstrap
                    ? 'Create admin account'
                    : 'Sign in'}
              </Button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
