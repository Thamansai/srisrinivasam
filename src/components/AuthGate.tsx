import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Lock, Mail, RefreshCw, ShieldCheck } from 'lucide-react';
import { checkSupabaseConnection } from '../lib/supabase.ts';

interface AuthGateProps {
  configured: boolean;
  configError: string | null;
  passwordRecoveryMode: boolean;
  onSignIn: (email: string, password: string) => Promise<void>;
  onSendReset: (email: string) => Promise<void>;
  onUpdatePassword: (newPassword: string) => Promise<void>;
  onClearRecovery: () => void;
}

export function AuthGate({
  configured,
  configError,
  passwordRecoveryMode,
  onSignIn,
  onSendReset,
  onUpdatePassword,
  onClearRecovery,
}: AuthGateProps) {
  const [mode, setMode] = useState<'signin' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [connStatus, setConnStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [checkingConn, setCheckingConn] = useState(false);

  const handleTestConnection = async () => {
    setCheckingConn(true);
    try {
      const res = await checkSupabaseConnection();
      setConnStatus(res);
    } finally {
      setCheckingConn(false);
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      await onSignIn(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Check your credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      await onSendReset(email);
      setNotice('If this email is registered in your distributor workspace, a password reset link has been sent.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdatePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await onUpdatePassword(newPassword);
      setNotice('Password updated successfully.');
      onClearRecovery();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F8] flex flex-col justify-center px-4 py-12 text-[#172033]">
      <div className="mx-auto w-full max-w-md space-y-5">
        <div className="text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#1D4ED8] text-white shadow-sm">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#172033]">Sri Srinivasam Enterprises</h1>
          <p className="mt-1 text-sm text-[#667085]">
            Beverage Distribution Inventory, Billing & Ledger System
          </p>
        </div>

        {!configured ? (
          <div className="rounded-xl border border-[#FDE68A] bg-white p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 shrink-0 text-[#92400E] mt-0.5" />
              <div className="space-y-1.5 text-sm">
                <h2 className="font-semibold text-[#172033]">Supabase Environment Setup Required</h2>
                <p className="text-xs text-[#3D4A63] leading-relaxed">
                  {configError || 'Configure your Vite Supabase environment variables before signing in.'}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-[#D9DEE7] bg-[#F4F6F8] p-3.5 text-xs font-mono text-[#172033] space-y-1">
              <div>VITE_SUPABASE_URL=https://&lt;your-project-ref&gt;.supabase.co</div>
              <div>VITE_SUPABASE_ANON_KEY=&lt;your-publishable-or-anon-key&gt;</div>
            </div>

            <p className="text-xs text-[#667085] leading-relaxed">
              Add these keys in AI Studio Secrets or your local <code className="font-mono">.env</code> file, then restart the server and run the SQL migrations in <code className="font-mono">supabase/migrations/</code>.
            </p>
          </div>
        ) : passwordRecoveryMode ? (
          <div className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-[#172033]">Set New Password</h2>
              <p className="mt-1 text-xs text-[#667085]">Choose a strong password for your Sri Srinivasam Enterprises account.</p>
            </div>

            {error && (
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF3F2] px-3.5 py-2.5 text-xs text-[#B42318]">
                {error}
              </div>
            )}

            <form onSubmit={handleUpdatePasswordSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#3D4A63] mb-1">New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#3D4A63] mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="h-11 w-full rounded-lg bg-[#1D4ED8] text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
              >
                {submitting ? 'Updating Password…' : 'Save New Password'}
              </button>
            </form>
          </div>
        ) : (
          <div className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-[#172033]">
                {mode === 'signin' ? 'Distributor Sign In' : 'Reset Password'}
              </h2>
              <p className="mt-1 text-xs text-[#667085]">
                {mode === 'signin'
                  ? 'Invitation-only portal. Sign in with your authorized distributor credentials.'
                  : 'Enter your registered email address to receive a password recovery link.'}
              </p>
            </div>

            {error && (
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF3F2] px-3.5 py-2.5 text-xs text-[#B42318]">
                {error}
              </div>
            )}

            {notice && (
              <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-xs text-[#166534]">
                {notice}
              </div>
            )}

            {mode === 'signin' ? (
              <form onSubmit={handleSignInSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Work Email</label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@distributor.com"
                      className="h-11 w-full rounded-lg border border-[#D9DEE7] pl-9 pr-3 text-sm focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Password</label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="h-11 w-full rounded-lg border border-[#D9DEE7] pl-9 pr-3 text-sm focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setError(null);
                      setNotice(null);
                    }}
                    className="text-xs font-medium text-[#1D4ED8] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="h-11 w-full rounded-lg bg-[#1D4ED8] text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
                >
                  {submitting ? 'Signing In…' : 'Sign In to Workspace'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleResetSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Registered Email</label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@distributor.com"
                      className="h-11 w-full rounded-lg border border-[#D9DEE7] pl-9 pr-3 text-sm focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="h-11 w-full rounded-lg bg-[#1D4ED8] text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
                >
                  {submitting ? 'Sending Recovery Link…' : 'Send Password Reset Link'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                    setNotice(null);
                  }}
                  className="w-full text-center text-xs font-medium text-[#3D4A63] hover:text-[#172033]"
                >
                  Back to Sign In
                </button>
              </form>
            )}

            <div className="border-t border-[#D9DEE7] pt-4 flex items-center justify-between gap-2 text-xs text-[#667085]">
              <span>Public signup is disabled.</span>
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={checkingConn}
                className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
              >
                <RefreshCw className={`h-3 w-3 ${checkingConn ? 'animate-spin' : ''}`} />
                <span>Verify Connection</span>
              </button>
            </div>

            {connStatus && (
              <div
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                  connStatus.ok
                    ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                    : 'border-[#FECACA] bg-[#FEF3F2] text-[#B42318]'
                }`}
              >
                {connStatus.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
                <span>{connStatus.message}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
