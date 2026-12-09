import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Plus, Search, Trash2, Truck } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatINR, formatNumber } from '../lib/format.ts';
import { ConfirmDialog, DetailDrawer, EmptyState, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { Customer } from '../types/domain.ts';

function formatCasesSent(wholeCases: number, looseBottles: number): string {
  if (wholeCases > 0 && looseBottles > 0) {
    return `${formatNumber(wholeCases)} ${wholeCases === 1 ? 'Case' : 'Cases'} + ${formatNumber(looseBottles)} Btl`;
  }
  if (wholeCases > 0) {
    return `${formatNumber(wholeCases)} ${wholeCases === 1 ? 'Case' : 'Cases'}`;
  }
  if (looseBottles > 0) {
    return `${formatNumber(looseBottles)} Btl`;
  }
  return '0 Cases';
}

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

  const [vehicleName, setVehicleName] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [driverName, setDriverName] = useState('');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadCustomers = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setCustomers(await databaseService.listCustomers());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load vehicles';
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
        c.gst_number.toLowerCase().includes(q) ||
        c.notes.toLowerCase().includes(q)
    );
  }, [customers, search]);

  const openCreate = () => {
    setEditing(null);
    setVehicleName('');
    setVehicleNumber('');
    setDriverName('');
    setNotes('');
    setIsActive(true);
    setDrawerOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setVehicleName(c.shop_name || c.name);
    setVehicleNumber(c.gst_number || '');
    setDriverName(c.shop_name && c.name !== c.shop_name ? c.name : '');
    setNotes(c.notes || '');
    setIsActive(Boolean(c.is_active));
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedVehicleName = vehicleName.trim();
    if (!trimmedVehicleName) {
      onToast({ type: 'error', message: 'Vehicle Name is required.' });
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        name: driverName.trim() || trimmedVehicleName,
        shop_name: trimmedVehicleName,
        phone: '',
        area: '',
        gst_number: vehicleNumber.trim(),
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
        message: err instanceof Error ? err.message : 'Could not delete vehicle (may have existing loads). Try marking Inactive instead.',
      });
    }
  };

  return (
    <div>
      <PageHeader
        title="Vehicles"
        description="Track vehicles used to distribute stock, their latest load dates, cases sent, free bottles, and net amounts."
        actions={
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Add Vehicle</span>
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
          placeholder="Search vehicle name, vehicle number, or driver…"
          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white pl-9 pr-3 text-sm"
        />
      </div>

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Truck}
          title="No matching vehicles"
          description="Add a vehicle to start tracking stock loads and route deliveries."
          action={
            <button type="button" onClick={openCreate} className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white">
              Add Vehicle
            </button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Vehicle Name</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Cases Sent</th>
                  <th className="px-4 py-3 text-right">Free Bottles</th>
                  <th className="px-4 py-3 text-right">Net Amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-[#F4F6F8]/50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#172033]">{c.shop_name || c.name}</div>
                      {(c.gst_number || (c.name && c.shop_name && c.name !== c.shop_name)) && (
                        <div className="text-xs text-[#667085]">
                          {[
                            c.gst_number,
                            c.name && c.shop_name && c.name !== c.shop_name ? c.name : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#3D4A63] whitespace-nowrap">
                      {c.latest_load_date ? formatDateShort(c.latest_load_date) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {c.latest_load_date
                        ? formatCasesSent(c.latest_load_cases_whole ?? 0, c.latest_load_loose_bottles ?? 0)
                        : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#667085] tabular-nums whitespace-nowrap">
                      {formatNumber(c.latest_load_free_bottles ?? 0)} Btl
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums whitespace-nowrap">
                      {formatINR(c.latest_load_net_amount_paise ?? 0)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusTag status={c.is_active ? 'success' : 'neutral'} label={c.is_active ? 'Active' : 'Inactive'} />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          title="Edit vehicle"
                          className="rounded-lg p-1.5 text-[#667085] hover:bg-[#F4F6F8] hover:text-[#1D4ED8]"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(c)}
                          title="Delete vehicle"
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
        title={editing ? `Edit ${editing.shop_name || editing.name}` : 'Add Vehicle'}
        onClose={() => setDrawerOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setDrawerOpen(false)} className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium">
              Cancel
            </button>
            <button type="submit" form="customer-form" disabled={submitting} className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white">
              {submitting ? 'Saving…' : 'Save Vehicle'}
            </button>
          </>
        }
      >
        <form id="customer-form" onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Vehicle Name *</label>
            <input
              required
              value={vehicleName}
              onChange={(e) => setVehicleName(e.target.value)}
              placeholder="e.g. Van 1"
              className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Vehicle Number</label>
            <input
              value={vehicleNumber}
              onChange={(e) => setVehicleNumber(e.target.value)}
              placeholder="e.g. AP 39 XX 1234"
              className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Driver / Contact Name</label>
            <input
              value={driverName}
              onChange={(e) => setDriverName(e.target.value)}
              placeholder="Driver or contact person"
              className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Note</label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes"
              className="w-full rounded-lg border border-[#D9DEE7] p-3 text-sm"
            />
          </div>
          {editing && (
            <label className="flex items-center gap-2 text-xs text-[#3D4A63]">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              <span>Vehicle is active</span>
            </label>
          )}
        </form>
      </DetailDrawer>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete Vehicle"
        description={
          deleting
            ? `Permanently delete ${deleting.shop_name || deleting.name}? If this vehicle has historical loads, mark it Inactive from the Edit drawer instead.`
            : ''
        }
        confirmLabel="Delete Vehicle"
        tone="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
