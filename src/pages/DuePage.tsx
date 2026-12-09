import React, { useEffect, useMemo, useState } from 'react';
import { Search, Wallet, X } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatINR, paiseToRupeesInput, rupeesToPaise } from '../lib/format.ts';
import { EmptyState, KpiCard, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { Sale } from '../types/domain.ts';

interface DueLedgerRow {
  rowKey: string;
  sale: Sale;
  dueId: string | null;
  customerName: string;
  customerPhone: string;
  invoiceNo: string;
  vehicleName: string;
  saleDate: string;
  totalDuePaise: number;
  collectedPaise: number;
  remainingPaise: number;
  status: 'UNPAID' | 'PARTIAL' | 'PAID';
  collectedDate: string | null;
}

type StatusFilter = 'all' | 'pending' | 'collected';

export function DuePage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [sales, setSales] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [dueModalTarget, setDueModalTarget] = useState<DueLedgerRow | null>(null);
  const [dueCollectRupees, setDueCollectRupees] = useState('');
  const [dueCollectDate, setDueCollectDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [savingDueCollect, setSavingDueCollect] = useState(false);

  const loadSales = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setSales(await databaseService.listSales());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load dues';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSales();
  }, []);

  const dueRows = useMemo<DueLedgerRow[]>(() => {
    const rows: DueLedgerRow[] = [];

    for (const sale of sales) {
      if (sale.status === 'CANCELLED') continue;
      if (sale.payment_method === 'LOADED' || sale.payment_status === 'LOADED') continue;

      const entries = sale.due_entries ?? [];
      if (entries.length > 0) {
        for (const d of entries) {
          const totalDue = Math.max(0, Number(d.due_amount_paise ?? 0));
          const collected = Math.max(0, Number(d.paid_amount_paise ?? 0));
          const remaining = Math.max(0, totalDue - collected);
          const status: 'UNPAID' | 'PARTIAL' | 'PAID' =
            remaining === 0 ? 'PAID' : collected > 0 ? 'PARTIAL' : 'UNPAID';
          rows.push({
            rowKey: d.id,
            sale,
            dueId: d.id,
            customerName: d.customer_name || sale.customer_name_snapshot,
            customerPhone: d.customer_phone || '',
            invoiceNo: sale.invoice_no,
            vehicleName: sale.customer_name_snapshot,
            saleDate: sale.sale_date,
            totalDuePaise: totalDue,
            collectedPaise: collected,
            remainingPaise: remaining,
            status,
            collectedDate: d.collected_date ?? null,
          });
        }
      } else {
        const cash = Number(sale.paid_cash_paise ?? 0);
        const upi = Number(sale.paid_upi_paise ?? 0);
        const total = Number(sale.total_revenue_paise ?? 0);
        const paid = cash + upi;
        const remaining = Math.max(0, total - paid);
        if (remaining > 0) {
          rows.push({
            rowKey: `legacy-${sale.id}`,
            sale,
            dueId: null,
            customerName: sale.customer_name_snapshot,
            customerPhone: sale.customer_phone_snapshot ?? '',
            invoiceNo: sale.invoice_no,
            vehicleName: sale.customer_name_snapshot,
            saleDate: sale.sale_date,
            totalDuePaise: remaining,
            collectedPaise: 0,
            remainingPaise: remaining,
            status: paid > 0 ? 'PARTIAL' : 'UNPAID',
            collectedDate: null,
          });
        }
      }
    }

    rows.sort((a, b) => {
      const aPending = a.remainingPaise > 0 ? 0 : 1;
      const bPending = b.remainingPaise > 0 ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return b.saleDate.localeCompare(a.saleDate);
    });

    return rows;
  }, [sales]);

  const summary = useMemo(() => {
    let totalOutstandingPaise = 0;
    let totalCollectedPaise = 0;
    let totalDuePaise = 0;
    let pendingCount = 0;
    let collectedCount = 0;
    const invoiceIds = new Set<string>();

    for (const r of dueRows) {
      totalDuePaise += r.totalDuePaise;
      totalCollectedPaise += r.collectedPaise;
      totalOutstandingPaise += r.remainingPaise;
      invoiceIds.add(r.sale.id);
      if (r.remainingPaise > 0) pendingCount += 1;
      else collectedCount += 1;
    }

    return {
      totalOutstandingPaise,
      totalCollectedPaise,
      totalDuePaise,
      pendingCount,
      collectedCount,
      invoiceCount: invoiceIds.size,
    };
  }, [dueRows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dueRows.filter((r) => {
      if (statusFilter === 'pending' && r.remainingPaise <= 0) return false;
      if (statusFilter === 'collected' && r.remainingPaise > 0) return false;
      if (!q) return true;
      return (
        r.customerName.toLowerCase().includes(q) ||
        r.customerPhone.toLowerCase().includes(q) ||
        r.invoiceNo.toLowerCase().includes(q) ||
        r.vehicleName.toLowerCase().includes(q)
      );
    });
  }, [dueRows, search, statusFilter]);

  const openDueCollectionModal = (row: DueLedgerRow) => {
    if (row.remainingPaise <= 0) return;
    setDueModalTarget(row);
    setDueCollectRupees(paiseToRupeesInput(row.remainingPaise));
    setDueCollectDate(new Date().toISOString().slice(0, 10));
  };

  const dueCollectPaise = Math.max(0, rupeesToPaise(dueCollectRupees));

  const handleDueCollectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dueModalTarget) return;
    if (dueCollectPaise <= 0) {
      onToast({ type: 'error', message: 'Enter an amount greater than ₹0.00.' });
      return;
    }
    if (dueCollectPaise > dueModalTarget.remainingPaise) {
      onToast({
        type: 'error',
        message: `Collected amount cannot exceed remaining due (${formatINR(dueModalTarget.remainingPaise)}).`,
      });
      return;
    }
    setSavingDueCollect(true);
    try {
      const updated = await databaseService.recordDueCollection({
        sale_id: dueModalTarget.sale.id,
        due_id: dueModalTarget.dueId,
        collected_paise: dueCollectPaise,
        collected_date: dueCollectDate || new Date().toISOString().slice(0, 10),
      });
      const remAfter = dueModalTarget.remainingPaise - dueCollectPaise;
      onToast({
        type: 'success',
        message:
          remAfter === 0
            ? `Marked ${dueModalTarget.customerName}'s due on ${updated.invoice_no} as collected.`
            : `Recorded ${formatINR(dueCollectPaise)} collection for ${dueModalTarget.customerName}. Remaining due: ${formatINR(remAfter)}.`,
      });
      setDueModalTarget(null);
      await loadSales();
    } catch (err) {
      onToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to record due collection',
      });
    } finally {
      setSavingDueCollect(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Due"
        description="Track pending and collected customer dues across all vehicle loads and invoices."
      />

      {loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <span>{loadError}</span>
          <button type="button" onClick={loadSales} className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold">
            Retry
          </button>
        </div>
      )}

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard
          label="Total Outstanding Due"
          value={formatINR(summary.totalOutstandingPaise)}
          subtext={`${summary.pendingCount} pending ${summary.pendingCount === 1 ? 'entry' : 'entries'}`}
          tone={summary.totalOutstandingPaise > 0 ? 'danger' : 'positive'}
        />
        <KpiCard
          label="Total Collected"
          value={formatINR(summary.totalCollectedPaise)}
          subtext={`${summary.collectedCount} settled ${summary.collectedCount === 1 ? 'entry' : 'entries'}`}
          tone="positive"
        />
        <KpiCard
          label="Total Due Recorded"
          value={formatINR(summary.totalDuePaise)}
          subtext={`Across ${summary.invoiceCount} ${summary.invoiceCount === 1 ? 'invoice' : 'invoices'}`}
          tone="neutral"
        />
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer, mobile number, invoice #, or vehicle…"
            className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white pl-9 pr-3 text-sm"
          />
        </div>
        <div className="inline-flex items-center gap-1 rounded-lg border border-[#D9DEE7] bg-white p-1 self-start">
          {(
            [
              { id: 'all', label: `All (${dueRows.length})` },
              { id: 'pending', label: `Pending (${summary.pendingCount})` },
              { id: 'collected', label: `Collected (${summary.collectedCount})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                statusFilter === item.id ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title={dueRows.length === 0 ? 'No dues recorded' : 'No matching due entries'}
          description={
            dueRows.length === 0
              ? 'Customer credit dues recorded during invoice confirmation will appear here.'
              : 'Try adjusting your search or filter.'
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Invoice / Vehicle</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Due Amount</th>
                  <th className="px-4 py-3 text-right">Collected</th>
                  <th className="px-4 py-3 text-right">Remaining</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {filtered.map((r) => (
                  <tr key={r.rowKey} className="hover:bg-[#F4F6F8]/50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#172033]">{r.customerName}</div>
                      {r.customerPhone && (
                        <div className="font-mono text-xs text-[#667085]">{r.customerPhone}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-semibold text-[#172033]">{r.invoiceNo}</div>
                      <div className="text-xs text-[#667085]">{r.vehicleName}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#667085] whitespace-nowrap">
                      {formatDateShort(r.saleDate)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#3D4A63] tabular-nums whitespace-nowrap">
                      {formatINR(r.totalDuePaise)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#166534] tabular-nums whitespace-nowrap">
                      {formatINR(r.collectedPaise)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                        r.remainingPaise > 0 ? 'text-[#B42318]' : 'text-[#166534]'
                      }`}
                    >
                      {formatINR(r.remainingPaise)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusTag
                        status={r.status === 'PAID' ? 'success' : r.status === 'PARTIAL' ? 'warning' : 'danger'}
                        label={
                          r.status === 'PAID'
                            ? 'Collected'
                            : r.status === 'PARTIAL'
                              ? 'Partial'
                              : 'Pending'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {r.remainingPaise > 0 ? (
                        <button
                          type="button"
                          onClick={() => openDueCollectionModal(r)}
                          className="inline-flex h-8 items-center rounded-lg border border-[#D9DEE7] bg-white px-3 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                        >
                          Update
                        </button>
                      ) : (
                        <span className="text-xs font-medium text-[#166534]">
                          Collected on {formatDateShort(r.collectedDate || r.saleDate)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {dueModalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-[#172033]/50"
            onClick={() => !savingDueCollect && setDueModalTarget(null)}
          />
          <form
            onSubmit={handleDueCollectionSubmit}
            className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-[#D9DEE7] bg-white shadow-xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#D9DEE7] px-6 py-4">
              <div>
                <h2 className="text-lg font-semibold text-[#172033]">Update Due Collection</h2>
                <p className="mt-0.5 text-xs text-[#667085]">
                  {dueModalTarget.invoiceNo} · {dueModalTarget.customerName}
                  {dueModalTarget.customerPhone ? ` (${dueModalTarget.customerPhone})` : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={savingDueCollect}
                onClick={() => setDueModalTarget(null)}
                aria-label="Close modal"
                className="rounded-lg p-2 text-[#667085] hover:bg-[#F4F6F8] hover:text-[#172033]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs">
                <span className="font-medium text-[#92400E]">Current Remaining Due</span>
                <span className="font-mono text-sm font-semibold text-[#B42318] tabular-nums">
                  {formatINR(dueModalTarget.remainingPaise)}
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#3D4A63] mb-1">
                  Amount Collected (₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0.01}
                  max={dueModalTarget.remainingPaise / 100}
                  required
                  value={dueCollectRupees}
                  onChange={(e) => setDueCollectRupees(e.target.value)}
                  className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#3D4A63] mb-1">
                  Collection Date *
                </label>
                <input
                  type="date"
                  required
                  value={dueCollectDate}
                  onChange={(e) => setDueCollectDate(e.target.value)}
                  className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
                />
              </div>

              {dueCollectPaise > 0 && dueCollectPaise <= dueModalTarget.remainingPaise && (
                <div className="rounded-lg border border-[#D9DEE7] bg-[#F4F6F8] px-3.5 py-2.5 text-xs flex items-center justify-between">
                  <span className="text-[#3D4A63]">After Collection</span>
                  {dueModalTarget.remainingPaise - dueCollectPaise === 0 ? (
                    <span className="font-medium text-[#166534]">
                      Collected on {formatDateShort(dueCollectDate)}
                    </span>
                  ) : (
                    <span className="font-mono font-semibold text-[#B42318] tabular-nums">
                      Due {formatINR(dueModalTarget.remainingPaise - dueCollectPaise)} remaining
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-[#D9DEE7] bg-[#F4F6F8]/60 px-6 py-4">
              <button
                type="button"
                disabled={savingDueCollect}
                onClick={() => setDueModalTarget(null)}
                className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  savingDueCollect ||
                  dueCollectPaise <= 0 ||
                  dueCollectPaise > dueModalTarget.remainingPaise
                }
                className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
              >
                {savingDueCollect ? 'Saving…' : 'Save Collection'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
