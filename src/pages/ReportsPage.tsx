import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { apiDownload } from '../lib/api.ts';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatINR, formatNumber, formatStockQty } from '../lib/format.ts';
import { KpiCard, PageHeader } from '../components/ui/Primitives.tsx';
import type { DashboardSummary, Product, Purchase, Sale } from '../types/domain.ts';

export function ReportsPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [reportType, setReportType] = useState<'sales' | 'stock' | 'purchases' | 'expenses'>('sales');
  const [from, setFrom] = useState(() => `${new Date().toISOString().slice(0, 8)}01`);
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'csv' | 'xlsx' | null>(null);

  const loadReport = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [dash, prods, purs, sls] = await Promise.all([
        databaseService.getDashboardSummary(from, to, `${from} to ${to}`),
        databaseService.listProducts(),
        databaseService.listPurchases(),
        databaseService.listSales(),
      ]);
      setSummary(dash);
      setProducts(prods);
      setPurchases(purs.filter((p) => p.purchase_date >= from && p.purchase_date <= to));
      setSales(sls.filter((s) => s.sale_date >= from && s.sale_date <= to));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load reports';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, [from, to]);

  const downloadExport = async (format: 'xlsx' | 'csv') => {
    setExporting(format);
    try {
      const q = new URLSearchParams({ type: reportType, format, from, to });
      await apiDownload(`/api/reports/export?${q.toString()}`, `Sri_Srinivasam_Enterprises_${reportType}_${from}_to_${to}.${format}`);
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Export failed' });
    } finally {
      setExporting(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Reports & Analytics"
        description="Reconciled financial, sales, purchase, and stock valuation reports with Excel/CSV export."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => downloadExport('csv')}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-sm font-medium text-[#172033] hover:bg-[#F4F6F8] disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              <span>{exporting === 'csv' ? 'Exporting…' : 'Export CSV'}</span>
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => downloadExport('xlsx')}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>{exporting === 'xlsx' ? 'Exporting…' : 'Export Excel (.xlsx)'}</span>
            </button>
          </div>
        }
      />

      {loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <span>{loadError}</span>
          <button type="button" onClick={loadReport} className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold">
            Retry
          </button>
        </div>
      )}

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#D9DEE7] bg-white p-4">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#D9DEE7] bg-[#F4F6F8] p-1">
          {(
            [
              ['sales', 'Sales & Gross Profit'],
              ['stock', 'Godown Stock Valuation'],
              ['purchases', 'Company Purchases'],
              ['expenses', 'P&L & Expenses'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setReportType(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                reportType === id ? 'bg-white text-[#172033] shadow-sm' : 'text-[#3D4A63] hover:text-[#172033]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-[#3D4A63]">
          <label>
            From
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="ml-2 h-9 rounded-lg border border-[#D9DEE7] px-2.5 text-sm" />
          </label>
          <label>
            To
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="ml-2 h-9 rounded-lg border border-[#D9DEE7] px-2.5 text-sm" />
          </label>
        </div>
      </div>

      {summary && (
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard label="Paid Sales Revenue" value={formatINR(summary.kpis.paidSalesRevenuePaise)} subtext={`${from} to ${to}`} />
          <KpiCard label="Gross Profit" value={formatINR(summary.kpis.grossProfitPaise)} subtext={`COGS: ${formatINR(summary.kpis.cogsPaise)}`} tone={summary.kpis.grossProfitPaise >= 0 ? 'positive' : 'danger'} />
          <KpiCard label="Purchase Expenditure" value={formatINR(summary.kpis.purchaseExpenditurePaise)} subtext="Received stock only" />
          <KpiCard label="Net Operating Profit" value={formatINR(summary.kpis.netProfitPaise)} subtext={`Expenses: ${formatINR(summary.kpis.businessExpensesPaise)}`} tone={summary.kpis.netProfitPaise >= 0 ? 'positive' : 'danger'} />
        </div>
      )}

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : reportType === 'stock' ? (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3 text-right">Total Bottles</th>
                <th className="px-4 py-3 text-right">Cases + Loose</th>
                <th className="px-4 py-3 text-right">Avg Cost / Bottle</th>
                <th className="px-4 py-3 text-right">Stock Valuation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D9DEE7]/70">
              {products.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#667085]">
                    No products available for valuation.
                  </td>
                </tr>
              ) : (
                products.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-medium text-[#172033]">{p.name} <span className="text-xs text-[#667085]">({p.sku})</span></td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{formatNumber(p.current_bottles ?? 0)}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{formatStockQty(p.current_bottles ?? 0, p.bottles_per_case)}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{formatINR(p.avg_cost_per_bottle_paise ?? 0)}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">{formatINR(p.stock_value_paise ?? 0)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : reportType === 'purchases' ? (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Reference</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D9DEE7]/70">
              {purchases.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#667085]">
                    No purchases found in this date range.
                  </td>
                </tr>
              ) : (
                purchases.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 text-xs text-[#667085]">{formatDateShort(p.purchase_date)}</td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold">{p.reference_no}</td>
                    <td className="px-4 py-3">{p.supplier_name}</td>
                    <td className="px-4 py-3 text-xs">{p.status}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">{formatINR(p.total_paise)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3 text-right">Paid Revenue</th>
                <th className="px-4 py-3 text-right">COGS</th>
                <th className="px-4 py-3 text-right">Gross Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D9DEE7]/70">
              {sales.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#667085]">
                    No sales invoices found in this date range.
                  </td>
                </tr>
              ) : (
                sales.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 text-xs text-[#667085]">{formatDateShort(s.sale_date)}</td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold">{s.invoice_no}</td>
                    <td className="px-4 py-3">{s.customer_name_snapshot}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">{formatINR(s.total_revenue_paise)}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#667085] tabular-nums">{formatINR(s.cogs_paise)}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#166534] tabular-nums">{formatINR(s.total_revenue_paise - s.cogs_paise)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
