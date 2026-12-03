import React, { useEffect, useState } from 'react';
import { Plus, Receipt, Trash2 } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatINR, rupeesToPaise } from '../lib/format.ts';
import { ConfirmDialog, DetailDrawer, EmptyState, KpiCard, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { DashboardSummary, Expense } from '../types/domain.ts';

export function ExpensesPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [deleting, setDeleting] = useState<Expense | null>(null);

  const [category, setCategory] = useState('Tempo Diesel & Fuel');
  const [description, setDescription] = useState('');
  const [amountRupees, setAmountRupees] = useState('');
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [referenceNo, setReferenceNo] = useState('');
  const [isDelivery, setIsDelivery] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const from = `${today.slice(0, 8)}01`;
      const [expRows, dash] = await Promise.all([
        databaseService.listExpenses(),
        databaseService.getDashboardSummary(from, today, 'This Month'),
      ]);
      setExpenses(expRows);
      setSummary(dash);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load expenses';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const paise = rupeesToPaise(amountRupees);
    if (paise <= 0) {
      onToast({ type: 'error', message: 'Expense amount must be greater than zero.' });
      return;
    }
    setSubmitting(true);
    try {
      await databaseService.createExpense({
        category,
        description: description.trim() || category,
        amount_paise: paise,
        expense_date: expenseDate,
        reference_no: referenceNo.trim(),
        is_delivery_record: isDelivery,
        delivery_direction: isDelivery ? 'EXPENSE' : 'NONE',
      });
      onToast({ type: 'success', message: `Recorded ${category} expense (${formatINR(paise)}).` });
      setDrawerOpen(false);
      setDescription('');
      setAmountRupees('');
      setReferenceNo('');
      setIsDelivery(false);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await databaseService.deleteExpense(deleting.id);
      onToast({ type: 'success', message: `Deleted expense "${deleting.description}".` });
      setDeleting(null);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Delete failed' });
    }
  };

  return (
    <div>
      <PageHeader
        title="Income & Business Expenses"
        description="Distinct tracking of Paid Sales Revenue, Gross Profit, Operating Expenses, and Delivery Amounts."
        actions={
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Record Expense</span>
          </button>
        }
      />

      {loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <span>{loadError}</span>
          <button type="button" onClick={loadData} className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold">
            Retry
          </button>
        </div>
      )}

      {summary && (
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            label="Paid Sales Revenue (Month)"
            value={formatINR(summary.kpis.paidSalesRevenuePaise)}
            subtext="Excludes stock value & free items"
          />
          <KpiCard
            label="Gross Profit (Month)"
            value={formatINR(summary.kpis.grossProfitPaise)}
            subtext={`COGS: ${formatINR(summary.kpis.cogsPaise)}`}
          />
          <KpiCard
            label="Operating Expenses (Month)"
            value={formatINR(summary.kpis.businessExpensesPaise)}
            subtext="Fuel, hamali labour, godown & delivery costs"
            tone="warning"
          />
          <KpiCard
            label="Net Operating Profit (Month)"
            value={formatINR(summary.kpis.netProfitPaise)}
            subtext="Gross Profit minus Business Expenses"
            tone={summary.kpis.netProfitPaise >= 0 ? 'positive' : 'danger'}
          />
        </div>
      )}

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : expenses.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No operating expenses recorded"
          description="Record diesel, hamali labour, rent, or delivery vouchers to track net profit."
          action={
            <button type="button" onClick={() => setDrawerOpen(true)} className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white">
              Record Expense
            </button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {expenses.map((e) => (
                  <tr key={e.id} className="hover:bg-[#F4F6F8]/50">
                    <td className="px-4 py-3 text-xs text-[#667085] whitespace-nowrap">{formatDateShort(e.expense_date)}</td>
                    <td className="px-4 py-3 font-medium text-[#172033]">{e.category}</td>
                    <td className="px-4 py-3 text-[#3D4A63]">{e.description}</td>
                    <td className="px-4 py-3 font-mono text-xs text-[#667085]">{e.reference_no || '—'}</td>
                    <td className="px-4 py-3">
                      <StatusTag
                        status={e.is_delivery_record ? 'info' : 'neutral'}
                        label={e.is_delivery_record ? 'Delivery Record' : 'Operating Expense'}
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums whitespace-nowrap">
                      {formatINR(e.amount_paise)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setDeleting(e)}
                        title="Delete expense"
                        className="rounded-lg p-1.5 text-[#667085] hover:bg-[#FEF3F2] hover:text-[#B42318]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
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
        title="Record Operating Expense"
        subtitle="Expenses reduce Net Profit without affecting godown inventory or sales revenue."
        onClose={() => setDrawerOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setDrawerOpen(false)} className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium">
              Cancel
            </button>
            <button type="submit" form="expense-form" disabled={submitting} className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white">
              Save Expense
            </button>
          </>
        }
      >
        <form id="expense-form" onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Expense Category *</label>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm">
              <option value="Tempo Diesel & Fuel">Tempo Diesel & Fuel</option>
              <option value="Loading & Unloading Labour">Loading & Unloading Labour (Hamali)</option>
              <option value="Godown Rent & Utilities">Godown Rent & Utilities</option>
              <option value="Delivery Cost">Delivery Cost</option>
              <option value="Vehicle Maintenance">Vehicle Maintenance</option>
              <option value="Other Operating Expense">Other Operating Expense</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Amount (₹) *</label>
              <input type="number" step="0.01" min="0.01" required value={amountRupees} onChange={(e) => setAmountRupees(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Date *</label>
              <input type="date" required value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Description *</label>
            <input required value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Delivery vehicle diesel" className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Voucher / Reference #</label>
            <input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
          </div>
          <label className="flex items-center gap-2 text-xs text-[#3D4A63]">
            <input type="checkbox" checked={isDelivery} onChange={(e) => setIsDelivery(e.target.checked)} className="h-4 w-4 rounded" />
            <span>Tag as Delivery-Related Expense</span>
          </label>
        </form>
      </DetailDrawer>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete Expense"
        description={
          deleting
            ? `Delete expense "${deleting.description}" (${formatINR(deleting.amount_paise)})? Net Profit totals will recalculate immediately.`
            : ''
        }
        confirmLabel="Delete Expense"
        tone="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
