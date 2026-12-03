import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Plus, Search, Trash2, Users } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatINR, formatNumber } from '../lib/format.ts';
import { ConfirmDialog, DetailDrawer, EmptyState, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { Customer } from '../types/domain.ts';

export function CustomersPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [deleting, setDeleting] = useState<Customer | null>(null);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [shopName, setShopName] = useState('');
  const [phone, setPhone] = useState('');
  const [area, setArea] = useState('');
  const [gstNumber, setGstNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadCustomers = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setCustomers(await databaseService.listCustomers());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load customers';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCustomers();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.shop_name.toLowerCase().includes(q) ||
        c.area.toLowerCase().includes(q) ||
        c.phone.includes(q)
    );
  }, [customers, search]);

  const openCreate = () => {
    setEditing(null);
    setCode('');
    setName('');
    setShopName('');
    setPhone('');
    setArea('');
    setGstNumber('');
    setNotes('');
    setIsActive(true);
    setDrawerOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setCode(c.code);
    setName(c.name);
    setShopName(c.shop_name);
    setPhone(c.phone);
    setArea(c.area);
    setGstNumber(c.gst_number);
    setNotes(c.notes);
    setIsActive(Boolean(c.is_active));
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onToast({ type: 'error', message: 'Owner / Contact Name is required.' });
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        code: code.trim() || undefined,
        name: name.trim(),
        shop_name: shopName.trim(),
        phone: phone.trim(),
        area: area.trim(),
        gst_number: gstNumber.trim(),
        notes: notes.trim(),
        is_active: isActive,
      };
      if (editing) {
        await databaseService.updateCustomer(editing.id, payload);
        onToast({ type: 'success', message: `Updated ${payload.shop_name || payload.name}` });
      } else {
        await databaseService.createCustomer(payload);
        onToast({ type: 'success', message: `Added ${payload.shop_name || payload.name}` });
      }
      setDrawerOpen(false);
      await loadCustomers();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await databaseService.deleteCustomer(deleting.id);
      onToast({ type: 'success', message: `Deleted ${deleting.shop_name || deleting.name}.` });
      setDeleting(null);
      await loadCustomers();
    } catch (err) {
      onToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not delete customer (may have existing sales). Try marking Inactive instead.',
      });
    }
  };

  return (
    <div>
      <PageHeader
        title="Customers & Retailers"
        description="Retail shops, hotels, and kirana buyers with paid sales volume and scheme free-bottle totals."
        actions={
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Add Retailer</span>
          </button>
        }
      />

      {loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <span>{loadError}</span>
          <button type="button" onClick={loadCustomers} className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold">
            Retry
          </button>
        </div>
      )}

      <div className="mb-4 relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search shop name, owner, area, or phone…"
          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white pl-9 pr-3 text-sm"
        />
      </div>

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No matching retailers"
          description="Add a customer or import your retailer directory via Excel."
          action={
            <button type="button" onClick={openCreate} className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white">
              Add Retailer
            </button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Shop / Retailer</th>
                  <th className="px-4 py-3">Area & Phone</th>
                  <th className="px-4 py-3 text-right">Orders</th>
                  <th className="px-4 py-3 text-right">Free Bottles</th>
                  <th className="px-4 py-3 text-right">Total Paid Sales</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-[#F4F6F8]/50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#172033]">{c.shop_name || c.name}</div>
                      <div className="text-xs text-[#667085]">{c.code} · {c.name}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#3D4A63]">
                      <div>{c.area || '—'}</div>
                      <div className="text-[#667085]">{c.phone}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{c.order_count ?? 0}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#667085] tabular-nums">
                      {formatNumber(c.free_bottles_received ?? 0)} Btl
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums">
                      {formatINR(c.total_sales_paise ?? 0)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusTag status={c.is_active ? 'success' : 'neutral'} label={c.is_active ? 'Active' : 'Inactive'} />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          title="Edit customer"
                          className="rounded-lg p-1.5 text-[#667085] hover:bg-[#F4F6F8] hover:text-[#1D4ED8]"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(c)}
                          title="Delete customer"
                          className="rounded-lg p-1.5 text-[#667085] hover:bg-[#FEF3F2] hover:text-[#B42318]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <DetailDrawer
        open={drawerOpen}
        title={editing ? `Edit ${editing.shop_name || editing.name}` : 'Add Customer / Retailer'}
        onClose={() => setDrawerOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setDrawerOpen(false)} className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium">
              Cancel
            </button>
            <button type="submit" form="customer-form" disabled={submitting} className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white">
              {submitting ? 'Saving…' : 'Save Retailer'}
            </button>
          </>
        }
      >
        <form id="customer-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Owner / Contact Name *</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Customer Code</label>
              <input
                value={code}
                disabled={Boolean(editing)}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Auto if blank"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm disabled:bg-[#F4F6F8] disabled:text-[#667085]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Shop / Outlet Name</label>
            <input value={shopName} onChange={(e) => setShopName(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Phone</label>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Area / Delivery Route</label>
              <input value={area} onChange={(e) => setArea(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">GSTIN (Optional)</label>
            <input value={gstNumber} onChange={(e) => setGstNumber(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Notes</label>
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border border-[#D9DEE7] p-3 text-sm" />
          </div>
          {editing && (
            <label className="flex items-center gap-2 text-xs text-[#3D4A63]">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              <span>Retailer account is active</span>
            </label>
          )}
        </form>
      </DetailDrawer>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete Retailer"
        description={
          deleting
            ? `Permanently delete ${deleting.shop_name || deleting.name}? If this customer has historical sales invoices, mark them Inactive from the Edit drawer instead.`
            : ''
        }
        confirmLabel="Delete Retailer"
        tone="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
