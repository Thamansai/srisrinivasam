import React, { useEffect, useState } from 'react';
import { Database, Download, KeyRound, Save, Trash2, UserCheck } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { BusinessSettings, ImportTemplate } from '../types/domain.ts';
import type { UserProfile } from '../types/database.types.ts';

export function SettingsPage({
  onToast,
  onSettingsUpdated,
  profile,
  onUpdateProfile,
  onUpdatePassword,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
  onSettingsUpdated: (name: string) => void;
  profile: UserProfile | null;
  onUpdateProfile: (patch: { full_name?: string; phone?: string; organization_name?: string }) => Promise<UserProfile>;
  onUpdatePassword: (newPassword: string) => Promise<void>;
}) {
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [templates, setTemplates] = useState<ImportTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [organizationName, setOrganizationName] = useState(profile?.organization_name ?? '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    setFullName(profile?.full_name ?? '');
    setPhone(profile?.phone ?? '');
    setOrganizationName(profile?.organization_name ?? '');
  }, [profile]);

  const loadSettings = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await databaseService.getSettingsAndTemplates();
      setSettings(res.settings);
      setTemplates(res.templates);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load settings';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      const updated = await databaseService.updateSettings(settings);
      setSettings(updated);
      onSettingsUpdated(updated.business_name);
      onToast({ type: 'success', message: 'Business policies and configuration saved.' });
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setSaving(false);
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await onUpdateProfile({
        full_name: fullName.trim(),
        phone: phone.trim(),
        organization_name: organizationName.trim(),
      });
      onToast({ type: 'success', message: 'User profile updated.' });
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to update profile' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      onToast({ type: 'error', message: 'New password must be at least 8 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      onToast({ type: 'error', message: 'Passwords do not match.' });
      return;
    }
    setSavingPassword(true);
    try {
      await onUpdatePassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      onToast({ type: 'success', message: 'Password updated successfully.' });
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to update password' });
    } finally {
      setSavingPassword(false);
    }
  };

  const deleteTemplate = async (id: string) => {
    try {
      await databaseService.deleteTemplate(id);
      setTemplates(templates.filter((t) => t.id !== id));
      onToast({ type: 'success', message: 'Removed saved import template.' });
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to remove template' });
    }
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    try {
      const count = await databaseService.seedDemoData();
      if (count > 0) {
        onToast({ type: 'success', message: `Loaded ${count} starter beverage SKUs, customers, purchases, sales, and schemes.` });
      } else {
        onToast({ type: 'warning', message: 'Starter dataset skipped because your product catalogue already contains records.' });
      }
      await loadSettings();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to load starter dataset' });
    } finally {
      setSeeding(false);
    }
  };

  if (loading) {
    return <div className="h-64 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />;
  }

  return (
    <div>
      <PageHeader
        title="Business Settings & Accounting Policies"
        description="Configure costing, delivery accounting, negative-stock enforcement, user profile, and saved Excel import templates."
      />

      {loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <span>{loadError}</span>
          <button type="button" onClick={loadSettings} className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold">
            Retry
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          {settings && (
            <form onSubmit={handleSave} className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-5">
              <div>
                <h2 className="text-sm font-semibold text-[#172033]">Distributor Policies</h2>
                <p className="text-xs text-[#667085]">Controls stock valuation, invoice delivery rules, and ledger enforcement.</p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#3D4A63] mb-1">Distributor / Agency Name</label>
                <input
                  value={settings.business_name}
                  onChange={(e) => setSettings({ ...settings, business_name: e.target.value })}
                  className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Inventory Costing Policy</label>
                  <select
                    value={settings.costing_policy}
                    onChange={(e) => setSettings({ ...settings, costing_policy: e.target.value as BusinessSettings['costing_policy'] })}
                    className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
                  >
                    <option value="WEIGHTED_AVERAGE">Weighted Average Cost</option>
                    <option value="LAST_PURCHASE_COST">Last Purchase Cost</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Delivery Amount Treatment</label>
                  <select
                    value={settings.delivery_policy}
                    onChange={(e) => setSettings({ ...settings, delivery_policy: e.target.value as BusinessSettings['delivery_policy'] })}
                    className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
                  >
                    <option value="CUSTOMER_CHARGE">Collected from Customer (Adds to Invoice)</option>
                    <option value="DISTRIBUTOR_EXPENSE">Paid by Distributor (Logs Expense)</option>
                    <option value="DISABLED">Hidden / Not Used</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Negative Stock Policy</label>
                  <select
                    value={settings.negative_stock_policy}
                    onChange={(e) => setSettings({ ...settings, negative_stock_policy: e.target.value as BusinessSettings['negative_stock_policy'] })}
                    className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
                  >
                    <option value="BLOCK">Block Sale if Stock Insufficient</option>
                    <option value="ALLOW_WITH_WARNING">Allow with Warning</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Company Free Stock Cost Policy</label>
                  <select
                    value={settings.company_free_cost_policy}
                    onChange={(e) => setSettings({ ...settings, company_free_cost_policy: e.target.value as BusinessSettings['company_free_cost_policy'] })}
                    className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
                  >
                    <option value="ZERO_COST">Zero Acquisition Cost (Dilutes Weighted Avg)</option>
                    <option value="ALLOCATED">Keep Existing Weighted Cost</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  <span>{saving ? 'Saving…' : 'Save Configuration'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Account Profile & Security */}
          <div className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[#1D4ED8]" />
                <h2 className="text-sm font-semibold text-[#172033]">Account Profile & Security</h2>
              </div>
              {profile && (
                <StatusTag status="info" label={`${profile.role.toUpperCase()} ACCESS`} />
              )}
            </div>

            <form onSubmit={handleProfileSave} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Full Name</label>
                  <input
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your full name"
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Phone</label>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 ..."
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Organization / Depot Name</label>
                  <input
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    placeholder="Sri Srinivasam Enterprises"
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Authorized Email</label>
                  <input
                    value={profile?.email ?? ''}
                    disabled
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-[#F4F6F8] px-3 text-sm text-[#667085]"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-4 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5 text-[#1D4ED8]" />
                  <span>{savingProfile ? 'Updating…' : 'Update Profile'}</span>
                </button>
              </div>
            </form>

            <form onSubmit={handlePasswordChange} className="border-t border-[#D9DEE7] pt-5 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#3D4A63]">
                <KeyRound className="h-3.5 w-3.5 text-[#667085]" />
                <span>Change Password</span>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">New Password</label>
                  <input
                    type="password"
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min. 8 characters"
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#3D4A63] mb-1">Confirm New Password</label>
                  <input
                    type="password"
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingPassword || !newPassword}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-4 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8] disabled:opacity-50"
                >
                  <span>{savingPassword ? 'Updating Password…' : 'Update Password'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>

        <div className="space-y-5 lg:col-span-5">
          <div className="rounded-xl border border-[#D9DEE7] bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#172033]">Downloadable Import Templates</h2>
            <p className="text-xs text-[#667085]">Use these Excel templates or upload your existing distributor registers directly in AI Excel Agent.</p>
            <div className="flex flex-col gap-2">
              <a href="/api/excel/sample/multi" className="inline-flex h-9 items-center justify-between rounded-lg border border-[#D9DEE7] px-3 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8]">
                <span>Multi-Sheet Distributor Workbook (.xlsx)</span>
                <Download className="h-3.5 w-3.5 text-[#1D4ED8]" />
              </a>
              <a href="/api/excel/sample/sales" className="inline-flex h-9 items-center justify-between rounded-lg border border-[#D9DEE7] px-3 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8]">
                <span>Sales Register Template (.xlsx)</span>
                <Download className="h-3.5 w-3.5 text-[#1D4ED8]" />
              </a>
              <a href="/api/excel/sample/opening" className="inline-flex h-9 items-center justify-between rounded-lg border border-[#D9DEE7] px-3 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8]">
                <span>Opening Stock Balance Template (.xlsx)</span>
                <Download className="h-3.5 w-3.5 text-[#1D4ED8]" />
              </a>
            </div>
          </div>

          <div className="rounded-xl border border-[#D9DEE7] bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#172033]">Saved Mapping Templates ({templates.length})</h2>
            {templates.length === 0 ? (
              <p className="text-xs text-[#667085]">No saved mapping templates yet. You can save any reviewed workbook mapping in Step 5 of the AI Excel Agent.</p>
            ) : (
              <div className="divide-y divide-[#D9DEE7]/70">
                {templates.map((t) => (
                  <div key={t.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-medium text-[#172033]">{t.name}</div>
                      <div className="text-[#667085]">{t.destination_category}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusTag status="success" label="Approved" />
                      <button type="button" onClick={() => deleteTemplate(t.id)} className="p-1 text-[#667085] hover:text-[#B42318]">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[#D9DEE7] bg-white p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#172033]">
              <Database className="h-4 w-4 text-[#1D4ED8]" />
              <span>Workspace Bootstrap</span>
            </div>
            <p className="text-xs text-[#667085]">
              Load a clean starter dataset (6 beverage SKUs, 3 retail buyers, opening stock, sample purchase, sale, and scheme) if your product catalogue is currently empty.
            </p>
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedDemo}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8] disabled:opacity-50"
            >
              <span>{seeding ? 'Loading Starter Data…' : 'Load Starter Beverage Data'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
