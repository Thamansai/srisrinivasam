import React, { useEffect, useMemo, useState } from 'react';
import { Gift, RefreshCw, Search } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { FREE_BOTTLE_CHARGE_PAISE, formatDateShort, formatINR, formatNumber } from '../lib/format.ts';
import { EmptyState, KpiCard, PageHeader } from '../components/ui/Primitives.tsx';
import type { Product, Sale } from '../types/domain.ts';

type PresetRange = 'today' | 'week' | 'month' | 'year' | 'custom';

function computeRange(preset: Exclude<PresetRange, 'custom'>): { from: string; to: string; label: string } {
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  if (preset === 'today') return { from: to, to, label: 'Today' };
  if (preset === 'week') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    return { from: d.toISOString().slice(0, 10), to, label: 'This Week' };
  }
  if (preset === 'year') {
    return { from: `${to.slice(0, 4)}-01-01`, to, label: `Year ${to.slice(0, 4)}` };
  }
  return { from: `${to.slice(0, 8)}01`, to, label: 'This Month' };
}

interface FreeBottleReportRow {
  rowKey: string;
  saleId: string;
  invoiceNo: string;
  saleDate: string;
  vehicleCustomerName: string;
  productId: string;
  productName: string;
  freeLoadedBottles: number;
  freeReturnedBottles: number;
  freeSoldBottles: number;
  serviceRatePaise: number;
  actualPerBottleRatePaise: number;
  valueGivenFreePaise: number;
  serviceChargeCollectedPaise: number;
}

export function SchemesPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [sales, setSales] = useState<Sale[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [preset, setPreset] = useState<PresetRange>('today');
  const [customFrom, setCustomFrom] = useState(() => `${new Date().toISOString().slice(0, 8)}01`);
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [sList, pList] = await Promise.all([
        databaseService.listSales(),
        databaseService.listProducts(),
      ]);
      setSales(sList);
      setProducts(pList);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load free bottles report';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const productMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const rows = useMemo<FreeBottleReportRow[]>(() => {
    const result: FreeBottleReportRow[] = [];

    for (const sale of sales) {
      if (sale.status === 'CANCELLED') continue;
      // Exclude unsettled 'Vehicle Loaded' invoices until returns & settlement are confirmed
      if (sale.payment_status === 'LOADED' || sale.payment_method === 'LOADED') continue;

      const byProduct = new Map<
        string,
        {
          productName: string;
          bottlesPerCase: number;
          freeLoaded: number;
          freeReturned: number;
          fallbackUnitPricePerBottlePaise: number;
        }
      >();

      for (const item of sale.items ?? []) {
        const prod = productMap.get(item.product_id);
        const bpc = Math.max(1, Number(prod?.bottles_per_case ?? item.bottles_per_case ?? 24));
        const freeLoaded = Math.max(0, Number(item.free_bottles ?? 0));
        const freeReturned = Math.max(0, Number(item.returned_free_bottles ?? 0));
        const paidBottles = Math.max(0, Number(item.paid_bottles ?? 0));

        let fallbackBottlePrice = 0;
        if (paidBottles > 0 && Number(item.unit_price_paise ?? 0) > 0) {
          fallbackBottlePrice =
            item.paid_unit === 'BOTTLE'
              ? Number(item.unit_price_paise)
              : Math.round(Number(item.unit_price_paise) / bpc);
        }

        const existing = byProduct.get(item.product_id);
        if (existing) {
          existing.freeLoaded += freeLoaded;
          existing.freeReturned += freeReturned;
          if (existing.fallbackUnitPricePerBottlePaise === 0 && fallbackBottlePrice > 0) {
            existing.fallbackUnitPricePerBottlePaise = fallbackBottlePrice;
          }
        } else {
          byProduct.set(item.product_id, {
            productName: prod?.name || item.product_name || 'Unknown Product',
            bottlesPerCase: bpc,
            freeLoaded,
            freeReturned,
            fallbackUnitPricePerBottlePaise: fallbackBottlePrice,
          });
        }
      }

      for (const [productId, agg] of byProduct.entries()) {
        if (agg.freeLoaded <= 0) continue;
        const prod = productMap.get(productId);
        const freeSold = Math.max(0, agg.freeLoaded - agg.freeReturned);
        const exactPerBottleRatePaise =
          prod && prod.selling_price_paise > 0
            ? prod.selling_price_paise / agg.bottlesPerCase
            : agg.fallbackUnitPricePerBottlePaise;
        const actualPerBottleRatePaise = Math.round(exactPerBottleRatePaise);

        const valueGivenFreePaise = Math.round(freeSold * exactPerBottleRatePaise);
        const serviceChargeCollectedPaise = freeSold * FREE_BOTTLE_CHARGE_PAISE;

        result.push({
          rowKey: `${sale.id}__${productId}`,
          saleId: sale.id,
          invoiceNo: sale.invoice_no,
          saleDate: sale.sale_date,
          vehicleCustomerName: sale.customer_name_snapshot || 'Walk-in',
          productId,
          productName: agg.productName,
          freeLoadedBottles: agg.freeLoaded,
          freeReturnedBottles: agg.freeReturned,
          freeSoldBottles: freeSold,
          serviceRatePaise: FREE_BOTTLE_CHARGE_PAISE,
          actualPerBottleRatePaise,
          valueGivenFreePaise,
          serviceChargeCollectedPaise,
        });
      }
    }

    return result;
  }, [sales, productMap]);

  const activeRange = useMemo(() => {
    if (preset === 'custom') {
      const label =
        customFrom && customTo
          ? `${formatDateShort(customFrom)} – ${formatDateShort(customTo)}`
          : 'Custom Range';
      return { from: customFrom, to: customTo, label };
    }
    return computeRange(preset);
  }, [preset, customFrom, customTo]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (activeRange.from && r.saleDate < activeRange.from) return false;
      if (activeRange.to && r.saleDate > activeRange.to) return false;
      if (!q) return true;
      return (
        r.invoiceNo.toLowerCase().includes(q) ||
        r.vehicleCustomerName.toLowerCase().includes(q) ||
        r.productName.toLowerCase().includes(q)
      );
    });
  }, [rows, search, activeRange]);

  const totals = useMemo(() => {
    let freeSoldBottles = 0;
    let valueGivenFreePaise = 0;
    let serviceChargeCollectedPaise = 0;
    for (const r of filteredRows) {
      freeSoldBottles += r.freeSoldBottles;
      valueGivenFreePaise += r.valueGivenFreePaise;
      serviceChargeCollectedPaise += r.serviceChargeCollectedPaise;
    }
    return {
      freeSoldBottles,
      valueGivenFreePaise,
      serviceChargeCollectedPaise,
    };
  }, [filteredRows]);

  return (
    <div>
      <PageHeader
        title="Free Bottles Report"
        description={`Confirmed free bottles sold after returns (${activeRange.label}), valued at each product's actual per-bottle selling rate.`}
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
              onClick={loadData}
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

      {loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={loadData}
            className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard
          label="Free Qty Sold"
          value={`${formatNumber(totals.freeSoldBottles)} Btl`}
          subtext={`Across ${filteredRows.length} confirmed ${filteredRows.length === 1 ? 'line' : 'lines'}`}
          tone="neutral"
        />
        <KpiCard
          label="Value Given Free"
          value={formatINR(totals.valueGivenFreePaise)}
          subtext="Free Qty Sold × Actual Product Rate"
          tone="warning"
        />
        <KpiCard
          label="Service Charge Collected"
          value={formatINR(totals.serviceChargeCollectedPaise)}
          subtext="Free Qty Sold × ₹1.00/bottle"
          tone="positive"
        />
      </div>

      <div className="mb-4 relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search date, vehicle / customer, invoice #, or product…"
          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white pl-9 pr-3 text-sm"
        />
      </div>

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : filteredRows.length === 0 ? (
        <EmptyState
          icon={Gift}
          title={rows.length === 0 ? 'No confirmed free bottle sales yet' : 'No matching entries for selected period'}
          description={
            rows.length === 0
              ? 'Free bottle lines from settled invoices (after return confirmation) will appear here.'
              : 'Try selecting a different date range or adjusting your search query.'
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Vehicle / Customer</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3 text-right">Free Qty Sold</th>
                  <th className="px-4 py-3 text-right">Service Rate Charged</th>
                  <th className="px-4 py-3 text-right">Actual Product Rate</th>
                  <th className="px-4 py-3 text-right">Value Given Free</th>
                  <th className="px-4 py-3 text-right">Service Charge Collected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {filteredRows.map((r) => (
                  <tr key={r.rowKey} className="hover:bg-[#F4F6F8]/50">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="text-xs font-medium text-[#172033]">{formatDateShort(r.saleDate)}</div>
                      <div className="font-mono text-[11px] text-[#667085]">{r.invoiceNo}</div>
                    </td>
                    <td className="px-4 py-3 font-medium text-[#172033]">{r.vehicleCustomerName}</td>
                    <td className="px-4 py-3 text-[#172033]">{r.productName}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold text-[#172033] tabular-nums">
                        {formatNumber(r.freeSoldBottles)} Btl
                      </div>
                      {r.freeReturnedBottles > 0 && (
                        <div className="text-[11px] text-[#667085] tabular-nums">
                          {formatNumber(r.freeLoadedBottles)} loaded − {formatNumber(r.freeReturnedBottles)} ret
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#667085] tabular-nums whitespace-nowrap">
                      {formatINR(r.serviceRatePaise)}/btl
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#3D4A63] tabular-nums whitespace-nowrap">
                      {formatINR(r.actualPerBottleRatePaise)}/btl
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#92400E] tabular-nums whitespace-nowrap">
                      {formatINR(r.valueGivenFreePaise)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#166534] tabular-nums whitespace-nowrap">
                      {formatINR(r.serviceChargeCollectedPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[#D9DEE7] bg-[#F4F6F8]/80 text-xs font-semibold text-[#172033]">
                  <td colSpan={3} className="px-4 py-3">
                    Totals
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatNumber(totals.freeSoldBottles)} Btl
                  </td>
                  <td className="px-4 py-3" />
                  <td className="px-4 py-3" />
                  <td className="px-4 py-3 text-right font-mono text-[#92400E] tabular-nums whitespace-nowrap">
                    {formatINR(totals.valueGivenFreePaise)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[#166534] tabular-nums whitespace-nowrap">
                    {formatINR(totals.serviceChargeCollectedPaise)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
