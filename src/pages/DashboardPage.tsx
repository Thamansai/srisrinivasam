import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Database,
  Package,
  RefreshCw,
} from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatINR, formatNumber, formatStockQty } from '../lib/format.ts';
import { KpiCard, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { DashboardSummary } from '../types/domain.ts';

export type NavRoute =
  | 'dashboard'
  | 'products'
  | 'stock'
  | 'purchases'
  | 'sales'
  | 'schemes'
  | 'customers'
  | 'due'
  | 'expenses'
  | 'reports'
  | 'excel-agent'
  | 'imports'
  | 'settings';

type PresetRange = 'today' | 'week' | 'month' | 'year' | 'custom';

function computeRange(preset: PresetRange): { from: string; to: string; label: string } {
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  if (preset === 'today') return { from: to, to, label: 'Today' };
  if (preset === 'week') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    return { from: d.toISOString().slice(0, 10), to, label: 'Last 7 Days' };
  }
  if (preset === 'year') {
    return { from: `${to.slice(0, 4)}-01-01`, to, label: `Year ${to.slice(0, 4)}` };
  }
  return { from: `${to.slice(0, 8)}01`, to, label: 'This Month' };
}

export function DashboardPage({
  onNavigate,
  businessName,
  onToast,
}: {
  onNavigate: (route: NavRoute) => void;
  businessName: string;
  onToast?: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [preset, setPreset] = useState<PresetRange>('month');
  const [customFrom, setCustomFrom] = useState(() => `${new Date().toISOString().slice(0, 8)}01`);
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const range =
        preset === 'custom'
          ? { from: customFrom, to: customTo, label: `${formatDateShort(customFrom)} – ${formatDateShort(customTo)}` }
          : computeRange(preset);
      const res = await databaseService.getDashboardSummary(range.from, range.to, range.label);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard summary');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [preset, customFrom, customTo]);

  const handleLoadSampleData = async () => {
    setSeeding(true);
    try {
      const count = await databaseService.seedDemoData();
      if (count > 0) {
        onToast?.({ type: 'success', message: `Loaded ${count} starter beverage products and initial godown ledger.` });
      } else {
        onToast?.({ type: 'warning', message: 'Your catalogue already contains products.' });
      }
      await loadDashboard();
    } catch (err) {
      onToast?.({ type: 'error', message: err instanceof Error ? err.message : 'Failed to load starter dataset' });
    } finally {
      setSeeding(false);
    }
  };

  const maxTrendVal = Math.max(
    1,
    ...(data?.salesTrend.map((t) => Math.max(t.paidRevenuePaise, t.purchasePaise, t.expensePaise)) ?? [1])
  );

  const isCompletelyEmpty =
    data &&
    data.kpis.totalStockBottles === 0 &&
    data.recentSales.length === 0 &&
    data.recentPurchases.length === 0 &&
    data.lowStockProducts.length === 0;

  return (
    <div>
      <PageHeader
        title="Operations Dashboard"
        description={`${businessName} · Active period: ${data?.range.label ?? 'Loading…'}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-lg border border-[#D9DEE7] bg-white p-1">
              {(
                [
                  ['today', 'Today'],
                  ['week', 'This Week'],
                  ['month', 'This Month'],
                  ['year', 'This Year'],
                  ['custom', 'Custom'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPreset(key)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    preset === key ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={loadDashboard}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D9DEE7] bg-white px-3 text-xs font-medium text-[#3D4A63] hover:bg-[#F4F6F8] whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        }
      />

      {preset === 'custom' && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-[#D9DEE7] bg-white px-4 py-3">
          <label className="text-xs font-medium text-[#3D4A63]">
            From
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="ml-2 h-9 rounded-lg border border-[#D9DEE7] px-2.5 text-sm text-[#172033]"
            />
          </label>
          <label className="text-xs font-medium text-[#3D4A63]">
            To
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="ml-2 h-9 rounded-lg border border-[#D9DEE7] px-2.5 text-sm text-[#172033]"
            />
          </label>
        </div>
      )}

      {error && (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadDashboard}
            className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold text-[#B42318] hover:bg-[#FEE2E2]"
          >
            Retry
          </button>
        </div>
      )}

      {isCompletelyEmpty && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-5 py-4">
          <div className="flex items-start gap-3">
            <Database className="h-5 w-5 text-[#1D4ED8] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-[#172033]">Empty Distributor Workspace</h2>
              <p className="text-xs text-[#3D4A63] mt-0.5">
                Start by adding products, uploading an Excel register via the AI Excel Agent, or loading a starter beverage dataset.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={seeding}
              onClick={handleLoadSampleData}
              className="h-9 rounded-lg bg-[#1D4ED8] px-3.5 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-50 whitespace-nowrap"
            >
              {seeding ? 'Loading Sample Data…' : 'Load Starter Dataset'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('excel-agent')}
              className="h-9 rounded-lg border border-[#BFDBFE] bg-white px-3.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap"
            >
              Upload Excel
            </button>
          </div>
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-32 animate-pulse rounded-xl border border-[#D9DEE7] bg-white p-5" />
          ))}
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label="Paid Sales Revenue"
              value={formatINR(data.kpis.paidSalesRevenuePaise)}
              subtext={`Period ${data.range.label} · Excludes free scheme items`}
              tooltip="Sum of paid quantities × applicable selling prices minus discounts. Free quantities contribute ₹0.00."
              onDrillDown={() => onNavigate('sales')}
              drillDownLabel="Open Sales"
            />
            <KpiCard
              label="Gross Profit"
              value={formatINR(data.kpis.grossProfitPaise)}
              subtext={`COGS: ${formatINR(data.kpis.cogsPaise)}`}
              tooltip="Paid sales revenue minus cost of goods sold (including cost of issued free scheme items)."
              tone={data.kpis.grossProfitPaise >= 0 ? 'positive' : 'danger'}
              onDrillDown={() => onNavigate('reports')}
              drillDownLabel="P&L Breakdown"
            />
            <KpiCard
              label="Current Godown Stock Value"
              value={formatINR(data.kpis.stockValuePaise)}
              subtext={`${formatNumber(data.kpis.totalStockCasesEquivalent)} cases eq. (${formatNumber(data.kpis.totalStockBottles)} bottles)`}
              tooltip="Current ledger balance across all active products valued using configured costing method."
              onDrillDown={() => onNavigate('stock')}
              drillDownLabel="Inspect Stock Ledger"
            />
            <KpiCard
              label="Purchase Expenditure"
              value={formatINR(data.kpis.purchaseExpenditurePaise)}
              subtext={`Received purchases in ${data.range.label}`}
              tooltip="Total value of received company stock purchases in the selected period."
              onDrillDown={() => onNavigate('purchases')}
              drillDownLabel="Open Purchases"
            />
            <KpiCard
              label="Business Expenses"
              value={formatINR(data.kpis.businessExpensesPaise)}
              subtext={`Delivery cost in expenses: ${formatINR(data.kpis.deliveryExpensePaise)}`}
              tooltip="Recorded operating expenses (fuel, hamali labour, godown utilities, delivery costs)."
              onDrillDown={() => onNavigate('expenses')}
              drillDownLabel="Manage Expenses"
            />
            <KpiCard
              label="Net Operating Profit"
              value={formatINR(data.kpis.netProfitPaise)}
              subtext="Gross profit minus recorded business expenses"
              tooltip="Gross profit minus recorded expenses in the selected period."
              tone={data.kpis.netProfitPaise >= 0 ? 'positive' : 'danger'}
              onDrillDown={() => onNavigate('expenses')}
              drillDownLabel="Financial Summary"
            />
            <KpiCard
              label="Customer Free Qty Issued"
              value={`${formatNumber(data.kpis.customerFreeBottles)} Bottles`}
              subtext="Zero paid revenue · Deducted from stock"
              tooltip="Free bottles/cases issued to customers under promotional schemes."
              onDrillDown={() => onNavigate('schemes')}
              drillDownLabel="Scheme History"
            />
            <KpiCard
              label="Low-Stock Products"
              value={String(data.kpis.lowStockCount)}
              subtext={`Company free received: ${formatNumber(data.kpis.companyFreeBottlesReceived)} btls`}
              tooltip="Active products at or below their configured reorder threshold."
              tone={data.kpis.lowStockCount > 0 ? 'warning' : 'positive'}
              onDrillDown={() => onNavigate('stock')}
              drillDownLabel="Review Low Stock"
            />
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D9DEE7] bg-white px-5 py-3">
            <div className="flex items-center gap-2.5 text-sm text-[#3D4A63]">
              {data.reconciliation.isBalanced ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-[#166534]" />
                  <span>
                    <strong className="font-medium text-[#172033]">Inventory Ledger Reconciled:</strong> Current godown balances match the immutable sum of all stock movements.
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-4 w-4 text-[#92400E]" />
                  <span>{data.reconciliation.discrepancyCount} product balance discrepancy detected.</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('excel-agent')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#EFF6FF] px-3 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap"
            >
              <span>Import Excel via AI Agent</span>
            </button>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-xl border border-[#D9DEE7] bg-white p-5 lg:col-span-7">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#172033]">Period Cash & Revenue Trend</h2>
                  <p className="text-xs text-[#667085]">Daily paid sales revenue vs purchases & expenses</p>
                </div>
                <div className="flex items-center gap-4 text-xs text-[#667085]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#1D4ED8]" /> Paid Sales
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#94A3B8]" /> Purchases
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#D97706]" /> Expenses
                  </span>
                </div>
              </div>

              {data.salesTrend.length === 0 ? (
                <div className="flex h-52 items-center justify-center text-sm text-[#667085]">
                  No transactions recorded in {data.range.label}.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex h-52 items-end gap-2 border-b border-[#D9DEE7] pb-2 overflow-x-auto">
                    {data.salesTrend.map((day) => {
                      const sPct = Math.round((day.paidRevenuePaise / maxTrendVal) * 100);
                      const pPct = Math.round((day.purchasePaise / maxTrendVal) * 100);
                      const ePct = Math.round((day.expensePaise / maxTrendVal) * 100);
                      return (
                        <div key={day.date} className="flex min-w-[52px] flex-1 flex-col items-center gap-1.5 h-full justify-end">
                          <div className="flex w-full items-end justify-center gap-1 h-44">
                            <div
                              title={`Paid Sales: ${formatINR(day.paidRevenuePaise)}`}
                              style={{ height: `${Math.max(day.paidRevenuePaise > 0 ? 4 : 0, sPct)}%` }}
                              className="w-3 rounded-t bg-[#1D4ED8]"
                            />
                            <div
                              title={`Purchases: ${formatINR(day.purchasePaise)}`}
                              style={{ height: `${Math.max(day.purchasePaise > 0 ? 4 : 0, pPct)}%` }}
                              className="w-3 rounded-t bg-[#94A3B8]"
                            />
                            <div
                              title={`Expenses: ${formatINR(day.expensePaise)}`}
                              style={{ height: `${Math.max(day.expensePaise > 0 ? 4 : 0, ePct)}%` }}
                              className="w-3 rounded-t bg-[#D97706]"
                            />
                          </div>
                          <span className="text-[11px] font-mono text-[#667085] whitespace-nowrap">
                            {day.date.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#D9DEE7] bg-white p-5 lg:col-span-5">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#172033]">Low-Stock & Reorder Alerts</h2>
                  <p className="text-xs text-[#667085]">Products at or below configured case threshold</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('purchases')}
                  className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                >
                  Restock
                </button>
              </div>

              {data.lowStockProducts.length === 0 ? (
                <div className="flex h-44 flex-col items-center justify-center text-center text-sm text-[#667085]">
                  <Package className="h-6 w-6 text-[#166534] mb-2" />
                  All active products are above their low-stock threshold.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#D9DEE7] text-xs font-semibold text-[#667085]">
                        <th className="py-2 pr-3">Product</th>
                        <th className="py-2 px-2 text-right">Current</th>
                        <th className="py-2 pl-2 text-right">Threshold</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D9DEE7]/60">
                      {data.lowStockProducts.map((p) => (
                        <tr key={p.id} className="hover:bg-[#F4F6F8]/60">
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-[#172033]">{p.name}</div>
                            <div className="text-xs text-[#667085]">{p.sku} · {p.bottles_per_case} btl/case</div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-xs font-semibold text-[#92400E] tabular-nums whitespace-nowrap">
                            {formatStockQty(p.current_bottles ?? 0, p.bottles_per_case)}
                          </td>
                          <td className="py-2.5 pl-2 text-right font-mono text-xs text-[#667085] tabular-nums whitespace-nowrap">
                            {p.low_stock_threshold_cases} Cases
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-xl border border-[#D9DEE7] bg-white p-5 lg:col-span-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#172033]">Product-wise Sales Breakdown</h2>
                  <p className="text-xs text-[#667085]">Paid quantity separated from free scheme bottles</p>
                </div>
                <BarChart3 className="h-4 w-4 text-[#667085]" />
              </div>

              {data.productWiseSales.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#667085]">No product sales in selected range.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#D9DEE7] text-xs font-semibold text-[#667085]">
                        <th className="py-2 pr-3">Product</th>
                        <th className="py-2 px-2 text-right">Paid Qty</th>
                        <th className="py-2 px-2 text-right">Free Qty</th>
                        <th className="py-2 pl-2 text-right">Paid Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D9DEE7]/60">
                      {data.productWiseSales.map((item) => (
                        <tr key={item.productId} className="hover:bg-[#F4F6F8]/60">
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-[#172033]">{item.name}</div>
                            <div className="text-xs text-[#667085]">{item.sku}</div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-xs text-[#172033] tabular-nums whitespace-nowrap">
                            {formatStockQty(item.paidBottles, item.bottlesPerCase)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-xs text-[#667085] tabular-nums whitespace-nowrap">
                            {item.freeBottles > 0 ? formatStockQty(item.freeBottles, item.bottlesPerCase) : '—'}
                          </td>
                          <td className="py-2.5 pl-2 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums whitespace-nowrap">
                            {formatINR(item.paidRevenuePaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#D9DEE7] bg-white p-5 lg:col-span-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#172033]">Recent Purchases & Sales</h2>
                  <p className="text-xs text-[#667085]">Latest committed godown activity</p>
                </div>
                <div className="flex items-center gap-3">
                  <button type="button" onClick={() => onNavigate('purchases')} className="text-xs font-medium text-[#1D4ED8] hover:underline">
                    Purchases
                  </button>
                  <button type="button" onClick={() => onNavigate('sales')} className="text-xs font-medium text-[#1D4ED8] hover:underline">
                    Sales
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[#D9DEE7]/70">
                {data.recentSales.map((s) => (
                  <div key={`s-${s.id}`} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[#172033]">
                          {s.invoice_no} · {s.customer_name_snapshot}
                        </div>
                        <div className="text-xs text-[#667085]">{formatDateShort(s.sale_date)} · Sale</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <StatusTag status={s.status === 'COMPLETED' ? 'success' : 'info'} label={s.status === 'COMPLETED' ? 'Completed' : 'Reporting'} />
                      <span className="font-mono text-sm font-semibold text-[#172033] tabular-nums">
                        {formatINR(s.total_revenue_paise)}
                      </span>
                    </div>
                  </div>
                ))}
                {data.recentPurchases.map((p) => (
                  <div key={`p-${p.id}`} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ArrowDownRight className="h-4 w-4 shrink-0 text-[#166534]" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[#172033]">
                          {p.reference_no} · {p.supplier_name}
                        </div>
                        <div className="text-xs text-[#667085]">{formatDateShort(p.purchase_date)} · Purchase</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <StatusTag status={p.status === 'RECEIVED' ? 'success' : 'warning'} label={p.status === 'RECEIVED' ? 'Received' : 'Draft'} />
                      <span className="font-mono text-sm font-semibold text-[#172033] tabular-nums">
                        {formatINR(p.total_paise)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
