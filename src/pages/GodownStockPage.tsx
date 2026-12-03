import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Search, SlidersHorizontal } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatINR, formatNumber, formatStockQty } from '../lib/format.ts';
import { DetailDrawer, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { Product, StockMovement, UnitType } from '../types/domain.ts';

export function GodownStockPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [tab, setTab] = useState<'balances' | 'ledger'>('balances');
  const [products, setProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [adjOpen, setAdjOpen] = useState(false);
  const [adjProductId, setAdjProductId] = useState<string>('');
  const [adjDirection, setAdjDirection] = useState<'INBOUND' | 'OUTBOUND' | 'OPENING_BALANCE'>('OUTBOUND');
  const [adjQty, setAdjQty] = useState('1');
  const [adjUnit, setAdjUnit] = useState<UnitType>('CASE');
  const [adjType, setAdjType] = useState<'ADJUSTMENT' | 'DAMAGE' | 'OPENING_BALANCE'>('DAMAGE');
  const [adjReason, setAdjReason] = useState('');
  const [adjDate, setAdjDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [prods, movs] = await Promise.all([
        databaseService.listProducts(),
        databaseService.listStockMovements(),
      ]);
      setProducts(prods);
      setMovements(movs);
      if (prods.length > 0 && !adjProductId) setAdjProductId(prods[0].id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load stock data';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(
      (p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
    );
  }, [products, search]);

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return movements.filter(
      (m) =>
        !q ||
        (m.product_name ?? '').toLowerCase().includes(q) ||
        m.movement_type.toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q)
    );
  }, [movements, search]);

  const selectedProduct = products.find((p) => p.id === adjProductId);
  const previewDeltaBottles = useMemo(() => {
    if (!selectedProduct) return 0;
    const qty = Math.max(0, parseInt(adjQty, 10) || 0);
    const bottles = adjUnit === 'CASE' ? qty * selectedProduct.bottles_per_case : qty;
    return adjDirection === 'OUTBOUND' ? -bottles : bottles;
  }, [selectedProduct, adjQty, adjUnit, adjDirection]);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjProductId) {
      onToast({ type: 'error', message: 'Please create or select a product first.' });
      return;
    }
    if (!adjReason.trim()) {
      onToast({ type: 'error', message: 'An explicit reason is required for every stock adjustment.' });
      return;
    }
    setSubmitting(true);
    try {
      await databaseService.recordStockAdjustment({
        product_id: adjProductId,
        direction: adjDirection,
        quantity: Math.max(1, parseInt(adjQty, 10) || 1),
        unit: adjUnit,
        movement_type: adjDirection === 'OPENING_BALANCE' ? 'OPENING_BALANCE' : adjType,
        movement_date: adjDate,
        reason: adjReason.trim(),
      });
      onToast({ type: 'success', message: 'Stock adjustment recorded in godown ledger.' });
      setAdjOpen(false);
      setAdjReason('');
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Adjustment failed' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Godown Stock & Ledger"
        description="Every quantity change is backed by an immutable stock movement with reason and source transaction."
        actions={
          <button
            type="button"
            disabled={products.length === 0}
            onClick={() => setAdjOpen(true)}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50 whitespace-nowrap"
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span>Record Stock Adjustment</span>
          </button>
        }
        tabs={
          <div className="inline-flex items-center gap-1 rounded-lg border border-[#D9DEE7] bg-white p-1">
            <button
              type="button"
              onClick={() => setTab('balances')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === 'balances' ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              Current Balances ({products.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === 'ledger' ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              Immutable Stock Ledger ({movements.length})
            </button>
          </div>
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

      <div className="mb-4 relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={tab === 'balances' ? 'Search stock by product or SKU…' : 'Search ledger movements, reasons…'}
          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white pl-9 pr-3 text-sm text-[#172033]"
        />
      </div>

      {loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : tab === 'balances' ? (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3 text-right">Pack Size</th>
                  <th className="px-4 py-3 text-right">Total Bottles</th>
                  <th className="px-4 py-3 text-right">Cases + Loose</th>
                  <th className="px-4 py-3 text-right">Avg Cost / Bottle</th>
                  <th className="px-4 py-3 text-right">Stock Value</th>
                  <th className="px-4 py-3">Stock State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {filteredProducts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#667085]">
                      No products found in godown balances.
                    </td>
                  </tr>
                ) : (
                  filteredProducts.map((p) => {
                    const bottles = p.current_bottles ?? 0;
                    const casesEq = bottles / Math.max(1, p.bottles_per_case);
                    const isLow = casesEq <= p.low_stock_threshold_cases;
                    return (
                      <tr key={p.id} className="hover:bg-[#F4F6F8]/50">
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#172033]">{p.name}</div>
                          <div className="text-xs text-[#667085]">{p.sku} · {p.category}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs text-[#667085] tabular-nums">
                          {p.bottles_per_case} Btl
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs text-[#3D4A63] tabular-nums">
                          {formatNumber(bottles)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums whitespace-nowrap">
                          {formatStockQty(bottles, p.bottles_per_case)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs text-[#667085] tabular-nums">
                          {formatINR(p.avg_cost_per_bottle_paise ?? 0)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums">
                          {formatINR(p.stock_value_paise ?? 0)}
                        </td>
                        <td className="px-4 py-3">
                          {bottles <= 0 ? (
                            <StatusTag status="danger" label="Out of Stock" />
                          ) : isLow ? (
                            <StatusTag status="warning" label={`Low (≤ ${p.low_stock_threshold_cases} Cases)`} />
                          ) : (
                            <StatusTag status="success" label="Healthy" />
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Movement Type</th>
                  <th className="px-4 py-3">Reason / Reference</th>
                  <th className="px-4 py-3 text-right">Input Qty</th>
                  <th className="px-4 py-3 text-right">Delta (Bottles)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {filteredMovements.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#667085]">
                      No stock ledger movements recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredMovements.map((m) => {
                    const inbound = m.delta_bottles >= 0;
                    return (
                      <tr key={m.id} className="hover:bg-[#F4F6F8]/50">
                        <td className="px-4 py-3 text-xs text-[#667085] whitespace-nowrap">
                          {formatDateShort(m.movement_date)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#172033]">{m.product_name}</div>
                          <div className="text-xs text-[#667085]">{m.product_sku}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#3D4A63]">
                            {inbound ? (
                              <ArrowDownLeft className="h-3.5 w-3.5 text-[#166534]" />
                            ) : (
                              <ArrowUpRight className="h-3.5 w-3.5 text-[#B42318]" />
                            )}
                            <span>{m.movement_type.replace(/_/g, ' ')}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-[#3D4A63] max-w-xs truncate" title={m.reason}>
                          {m.reason || m.source_type}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs text-[#667085] tabular-nums whitespace-nowrap">
                          {m.quantity_input} {m.unit_input}
                        </td>
                        <td className={`px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${inbound ? 'text-[#166534]' : 'text-[#B42318]'}`}>
                          {inbound ? '+' : ''}{m.delta_bottles} Btl
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <DetailDrawer
        open={adjOpen}
        title="Record Authorised Stock Adjustment"
        subtitle="Adjustments always require a reason and write an immutable movement."
        onClose={() => setAdjOpen(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setAdjOpen(false)}
              className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63]"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="adj-form"
              disabled={submitting}
              className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
            >
              {submitting ? 'Recording…' : 'Confirm Adjustment'}
            </button>
          </>
        }
      >
        <form id="adj-form" onSubmit={handleAdjust} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Product *</label>
            <select
              value={adjProductId}
              onChange={(e) => setAdjProductId(e.target.value)}
              className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (Current: {formatStockQty(p.current_bottles ?? 0, p.bottles_per_case)})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Direction *</label>
              <select
                value={adjDirection}
                onChange={(e) => setAdjDirection(e.target.value as 'INBOUND' | 'OUTBOUND' | 'OPENING_BALANCE')}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
              >
                <option value="OUTBOUND">Remove Stock (Damage / Loss)</option>
                <option value="INBOUND">Add Stock (Found / Audit +)</option>
                <option value="OPENING_BALANCE">Opening Balance Entry</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Date *</label>
              <input
                type="date"
                required
                value={adjDate}
                onChange={(e) => setAdjDate(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Quantity *</label>
              <input
                type="number"
                min={1}
                required
                value={adjQty}
                onChange={(e) => setAdjQty(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Unit *</label>
              <select
                value={adjUnit}
                onChange={(e) => setAdjUnit(e.target.value as UnitType)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
              >
                <option value="CASE">Cases</option>
                <option value="BOTTLE">Bottles</option>
              </select>
            </div>
          </div>

          {adjDirection !== 'OPENING_BALANCE' && (
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Movement Classification</label>
              <select
                value={adjType}
                onChange={(e) => setAdjType(e.target.value as 'ADJUSTMENT' | 'DAMAGE')}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
              >
                <option value="DAMAGE">Breakage / Leakage / Expired Damage</option>
                <option value="ADJUSTMENT">Physical Audit Reconciliation</option>
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Reason & Reference Note *</label>
            <textarea
              required
              rows={3}
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="Explain why stock is being adjusted (e.g. 2 PET bottles leaked during unloading)"
              className="w-full rounded-lg border border-[#D9DEE7] p-3 text-sm"
            />
          </div>

          {selectedProduct && (
            <div className="rounded-xl border border-[#D9DEE7] bg-[#F4F6F8] p-4 text-xs space-y-1">
              <div className="font-semibold text-[#172033]">Stock Impact Preview</div>
              <div className="flex justify-between text-[#3D4A63]">
                <span>Current stock:</span>
                <span className="font-mono tabular-nums">{formatStockQty(selectedProduct.current_bottles ?? 0, selectedProduct.bottles_per_case)}</span>
              </div>
              <div className="flex justify-between text-[#3D4A63]">
                <span>Adjustment:</span>
                <span className="font-mono tabular-nums">{previewDeltaBottles >= 0 ? '+' : ''}{previewDeltaBottles} Bottles</span>
              </div>
              <div className="flex justify-between font-semibold text-[#172033] border-t border-[#D9DEE7] pt-1">
                <span>Expected post-adjustment stock:</span>
                <span className="font-mono tabular-nums">
                  {formatStockQty((selectedProduct.current_bottles ?? 0) + previewDeltaBottles, selectedProduct.bottles_per_case)}
                </span>
              </div>
            </div>
          )}
        </form>
      </DetailDrawer>
    </div>
  );
}
