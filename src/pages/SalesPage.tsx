import React, { useEffect, useState } from 'react';
import { Eye, Plus, Printer, RotateCcw, ShoppingCart, Trash2 } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatINR, formatStockQty, paiseToRupeesInput, rupeesToPaise } from '../lib/format.ts';
import { ConfirmDialog, DetailDrawer, EmptyState, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { BusinessSettings, Customer, Product, Sale, SalesReturn, Scheme, UnitType } from '../types/domain.ts';

interface SaleLineDraft {
  product_id: string;
  paid_qty: number;
  paid_unit: UnitType;
  free_qty: number;
  free_unit: UnitType;
  unit_price_rupees: string;
  discount_rupees: string;
  scheme_id: string | null;
}

export function SalesPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [tab, setTab] = useState<'sales' | 'returns'>('sales');
  const [sales, setSales] = useState<Sale[]>([]);
  const [returns, setReturns] = useState<SalesReturn[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [schemes, setSchemes] = useState<Scheme[]>([]);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [viewing, setViewing] = useState<Sale | null>(null);
  const [returnOpen, setReturnOpen] = useState(false);

  const [customerId, setCustomerId] = useState<string>('');
  const [saleDate, setSaleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [invoiceNo, setInvoiceNo] = useState('');
  const [deliveryRupees, setDeliveryRupees] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<SaleLineDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const [retCustomerId, setRetCustomerId] = useState<string>('');
  const [retProductId, setRetProductId] = useState<string>('');
  const [retQty, setRetQty] = useState('1');
  const [retUnit, setRetUnit] = useState<UnitType>('CASE');
  const [retCondition, setRetCondition] = useState<'RESALABLE' | 'DAMAGED'>('RESALABLE');
  const [retRefund, setRetRefund] = useState('0');
  const [retReason, setRetReason] = useState('');

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [sList, rList, pList, cList, schData, setRes] = await Promise.all([
        databaseService.listSales(),
        databaseService.listReturns(),
        databaseService.listProducts(),
        databaseService.listCustomers(),
        databaseService.listSchemesAndFulfilments(),
        databaseService.getSettingsAndTemplates(),
      ]);
      setSales(sList);
      setReturns(rList);
      setProducts(pList);
      setCustomers(cList);
      setSchemes(schData.schemes);
      setSettings(setRes.settings);
      if (pList.length > 0 && !retProductId) setRetProductId(pList[0].id);
      if (cList.length > 0 && !retCustomerId) setRetCustomerId(cList[0].id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load sales';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openNewSale = () => {
    const first = products[0];
    setCustomerId(customers[0]?.id ?? '');
    setSaleDate(new Date().toISOString().slice(0, 10));
    setInvoiceNo('');
    setDeliveryRupees('0');
    setNotes('');
    setLines(
      first
        ? [
            {
              product_id: first.id,
              paid_qty: 5,
              paid_unit: 'CASE',
              free_qty: 0,
              free_unit: 'BOTTLE',
              unit_price_rupees: paiseToRupeesInput(first.selling_price_paise),
              discount_rupees: '0',
              scheme_id: null,
            },
          ]
        : []
    );
    setCreateOpen(true);
  };

  const addLine = () => {
    const first = products[0];
    if (!first) return;
    setLines([
      ...lines,
      {
        product_id: first.id,
        paid_qty: 1,
        paid_unit: 'CASE',
        free_qty: 0,
        free_unit: 'BOTTLE',
        unit_price_rupees: paiseToRupeesInput(first.selling_price_paise),
        discount_rupees: '0',
        scheme_id: null,
      },
    ]);
  };

  const updateLine = (idx: number, patch: Partial<SaleLineDraft>) => {
    setLines(
      lines.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        if (patch.product_id !== undefined || patch.paid_unit !== undefined) {
          const prod = products.find((p) => p.id === next.product_id);
          if (prod) {
            const p =
              next.paid_unit === 'CASE'
                ? prod.selling_price_paise
                : Math.round(prod.selling_price_paise / Math.max(1, prod.bottles_per_case));
            next.unit_price_rupees = paiseToRupeesInput(p);
          }
        }
        return next;
      })
    );
  };

  const applySchemeToLine = (idx: number, scheme: Scheme) => {
    const l = lines[idx];
    const mult = Math.floor(l.paid_qty / scheme.buy_qty);
    if (mult > 0) {
      updateLine(idx, {
        free_qty: mult * scheme.free_qty,
        free_unit: scheme.free_unit,
        scheme_id: scheme.id,
      });
    }
  };

  const subtotalPaise = lines.reduce(
    (acc, l) => acc + Math.max(0, l.paid_qty) * rupeesToPaise(l.unit_price_rupees),
    0
  );
  const totalDiscountPaise = lines.reduce((acc, l) => acc + rupeesToPaise(l.discount_rupees), 0);
  const deliveryPaise = settings?.delivery_policy === 'DISABLED' ? 0 : rupeesToPaise(deliveryRupees);
  const totalRevenuePaise =
    Math.max(0, subtotalPaise - totalDiscountPaise) +
    (settings?.delivery_policy === 'CUSTOMER_CHARGE' ? deliveryPaise : 0);

  const stockCheck = lines.map((l) => {
    const prod = products.find((p) => p.id === l.product_id);
    if (!prod) return { ok: true, outflowBottles: 0, remainingBottles: 0, name: '' };
    const paidB = l.paid_unit === 'CASE' ? l.paid_qty * prod.bottles_per_case : l.paid_qty;
    const freeB = l.free_unit === 'CASE' ? l.free_qty * prod.bottles_per_case : l.free_qty;
    const outflow = paidB + freeB;
    const current = prod.current_bottles ?? 0;
    const remaining = current - outflow;
    return {
      ok: remaining >= 0 || settings?.negative_stock_policy === 'ALLOW_WITH_WARNING',
      outflowBottles: outflow,
      remainingBottles: remaining,
      bottlesPerCase: prod.bottles_per_case,
      name: prod.name,
    };
  });

  const hasStockBlock = stockCheck.some((c) => !c.ok);

  const handleConfirmSale = async () => {
    setSubmitting(true);
    try {
      const created = await databaseService.createSale({
        invoice_no: invoiceNo.trim() || undefined,
        customer_id: customerId || null,
        sale_date: saleDate,
        delivery_amount_paise: deliveryPaise,
        notes: notes.trim(),
        items: lines.map((l) => ({
          product_id: l.product_id,
          paid_qty: l.paid_qty,
          paid_unit: l.paid_unit,
          free_qty: l.free_qty,
          free_unit: l.free_unit,
          unit_price_paise: rupeesToPaise(l.unit_price_rupees),
          discount_paise: rupeesToPaise(l.discount_rupees),
          scheme_id: l.scheme_id,
        })),
      });
      onToast({ type: 'success', message: `Recorded invoice ${created.invoice_no} (${formatINR(created.total_revenue_paise)}).` });
      setConfirmOpen(false);
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to record sale' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retProductId) {
      onToast({ type: 'error', message: 'Please select a product.' });
      return;
    }
    setSubmitting(true);
    try {
      await databaseService.createSalesReturn({
        customer_id: retCustomerId || null,
        product_id: retProductId,
        quantity: Math.max(1, parseInt(retQty, 10) || 1),
        unit: retUnit,
        condition: retCondition,
        refund_paise: rupeesToPaise(retRefund),
        reason: retReason.trim() || 'Customer return',
      });
      onToast({
        type: 'success',
        message:
          retCondition === 'RESALABLE'
            ? 'Resalable return recorded and added back to godown stock.'
            : 'Damaged return logged (excluded from resalable godown stock).',
      });
      setReturnOpen(false);
      setRetReason('');
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Return failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const totalOutflowSummary = stockCheck.reduce((acc, s) => acc + s.outflowBottles, 0);

  return (
    <div>
      <PageHeader
        title="Sales & Retailer Billing"
        description="Paid quantities generate sales revenue; promotional free items reduce stock with zero paid revenue."
        actions={
          <>
            <button
              type="button"
              disabled={products.length === 0}
              onClick={() => setReturnOpen(true)}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-sm font-medium text-[#3D4A63] hover:bg-[#F4F6F8] disabled:opacity-50 whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Record Return</span>
            </button>
            <button
              type="button"
              disabled={products.length === 0}
              onClick={openNewSale}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>Create Sale</span>
            </button>
          </>
        }
        tabs={
          <div className="inline-flex items-center gap-1 rounded-lg border border-[#D9DEE7] bg-white p-1">
            <button
              type="button"
              onClick={() => setTab('sales')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === 'sales' ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              Sales Invoices ({sales.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('returns')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === 'returns' ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              Sales Returns ({returns.length})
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

      {loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : tab === 'sales' ? (
        sales.length === 0 ? (
          <EmptyState
            icon={ShoppingCart}
            title="No sales recorded yet"
            description="Create a customer invoice or import your sales register using the AI Excel Agent."
            action={
              <button
                type="button"
                disabled={products.length === 0}
                onClick={openNewSale}
                className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white disabled:opacity-50"
              >
                Create Sale
              </button>
            }
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                    <th className="px-4 py-3">Invoice #</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Customer / Retailer</th>
                    <th className="px-4 py-3 text-right">Paid Revenue</th>
                    <th className="px-4 py-3 text-right">Gross Profit</th>
                    <th className="px-4 py-3">Mode</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D9DEE7]/70">
                  {sales.map((s) => (
                    <tr key={s.id} className="hover:bg-[#F4F6F8]/50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-[#172033]">{s.invoice_no}</td>
                      <td className="px-4 py-3 text-xs text-[#667085] whitespace-nowrap">{formatDateShort(s.sale_date)}</td>
                      <td className="px-4 py-3 font-medium text-[#172033]">{s.customer_name_snapshot}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums whitespace-nowrap">
                        {formatINR(s.total_revenue_paise)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-[#166534] tabular-nums whitespace-nowrap">
                        {formatINR(s.total_revenue_paise - s.cogs_paise)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusTag
                          status={s.status === 'COMPLETED' ? 'success' : s.status === 'REPORTING_ONLY' ? 'info' : 'danger'}
                          label={s.status === 'COMPLETED' ? 'Stock Deducted' : s.status === 'REPORTING_ONLY' ? 'Reporting Only' : 'Cancelled'}
                        />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setViewing(s)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D9DEE7] px-2.5 text-xs font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Invoice</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Return #</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3 text-right">Quantity</th>
                  <th className="px-4 py-3">Condition</th>
                  <th className="px-4 py-3 text-right">Refund</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {returns.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#667085]">
                      No sales returns recorded.
                    </td>
                  </tr>
                ) : (
                  returns.map((r) => (
                    <tr key={r.id} className="hover:bg-[#F4F6F8]/50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold">{r.return_no}</td>
                      <td className="px-4 py-3 text-xs text-[#667085]">{formatDateShort(r.return_date)}</td>
                      <td className="px-4 py-3">{r.customer_name}</td>
                      <td className="px-4 py-3 font-medium">{r.product_name}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs">{r.quantity} {r.unit}</td>
                      <td className="px-4 py-3">
                        <StatusTag
                          status={r.condition === 'RESALABLE' ? 'success' : 'warning'}
                          label={r.condition === 'RESALABLE' ? 'Resalable (Restocked)' : 'Damaged'}
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{formatINR(r.refund_paise)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <DetailDrawer
        open={createOpen}
        title="Create Customer Sale"
        subtitle="Paid quantity contributes to sales revenue; free quantity deducts stock with ₹0 revenue."
        onClose={() => setCreateOpen(false)}
        widthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={hasStockBlock || lines.length === 0}
              onClick={() => setConfirmOpen(true)}
              className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
            >
              Review & Submit Sale
            </button>
          </>
        }
      >
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Customer / Retailer</label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
              >
                <option value="">Walk-in Retailer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.shop_name ? `${c.shop_name} (${c.name})` : c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Sale Date *</label>
              <input
                type="date"
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Invoice #</label>
              <input
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
                placeholder="Auto-generated if blank"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
            {settings?.delivery_policy !== 'DISABLED' && (
              <div>
                <label className="block text-xs font-medium text-[#3D4A63] mb-1">
                  Delivery Amount (₹) · {settings?.delivery_policy === 'CUSTOMER_CHARGE' ? 'Charged to Customer' : 'Distributor Expense'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={deliveryRupees}
                  onChange={(e) => setDeliveryRupees(e.target.value)}
                  className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
                />
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#3D4A63]">Sale Lines (Paid & Free Separated)</span>
              <button type="button" onClick={addLine} className="text-xs font-medium text-[#1D4ED8] hover:underline">
                + Add Line
              </button>
            </div>
            <div className="space-y-3">
              {lines.map((line, idx) => {
                const prod = products.find((p) => p.id === line.product_id);
                const chk = stockCheck[idx];
                const matchingScheme = schemes.find(
                  (s) =>
                    s.status === 'ACTIVE' &&
                    s.direction === 'DISTRIBUTOR_TO_CUSTOMER' &&
                    s.product_id === line.product_id &&
                    line.paid_unit === s.buy_unit &&
                    line.paid_qty >= s.buy_qty
                );

                return (
                  <div key={idx} className="rounded-xl border border-[#D9DEE7] p-3.5 bg-[#F4F6F8]/40 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={line.product_id}
                        onChange={(e) => updateLine(idx, { product_id: e.target.value })}
                        className="h-10 flex-1 rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-sm font-medium"
                      >
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} (Avail: {formatStockQty(p.current_bottles ?? 0, p.bottles_per_case)})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={lines.length === 1}
                        onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                        className="p-2 text-[#667085] hover:text-[#B42318] disabled:opacity-30"
                        aria-label="Remove line"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
                      <div>
                        <label className="block text-[11px] text-[#667085] mb-1">Paid Qty</label>
                        <input
                          type="number"
                          min={0}
                          value={line.paid_qty}
                          onChange={(e) => updateLine(idx, { paid_qty: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#667085] mb-1">Paid Unit</label>
                        <select
                          value={line.paid_unit}
                          onChange={(e) => updateLine(idx, { paid_unit: e.target.value as UnitType })}
                          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs"
                        >
                          <option value="CASE">Case</option>
                          <option value="BOTTLE">Bottle</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#667085] mb-1">Free Qty</label>
                        <input
                          type="number"
                          min={0}
                          value={line.free_qty}
                          onChange={(e) => updateLine(idx, { free_qty: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#667085] mb-1">Free Unit</label>
                        <select
                          value={line.free_unit}
                          onChange={(e) => updateLine(idx, { free_unit: e.target.value as UnitType })}
                          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs"
                        >
                          <option value="BOTTLE">Bottle</option>
                          <option value="CASE">Case</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#667085] mb-1">Price (₹)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={line.unit_price_rupees}
                          onChange={(e) => updateLine(idx, { unit_price_rupees: e.target.value })}
                          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#667085] mb-1">Discount (₹)</label>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          value={line.discount_rupees}
                          onChange={(e) => updateLine(idx, { discount_rupees: e.target.value })}
                          className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className={chk && !chk.ok ? 'font-semibold text-[#B42318]' : 'text-[#667085]'}>
                        {prod
                          ? `Post-sale stock: ${formatStockQty(chk.remainingBottles, prod.bottles_per_case)}${!chk.ok ? ' (Insufficient stock!)' : ''}`
                          : ''}
                      </span>
                      {matchingScheme && (
                        <button
                          type="button"
                          onClick={() => applySchemeToLine(idx, matchingScheme)}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline"
                        >
                          Apply Scheme: {matchingScheme.name}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-[#D9DEE7] bg-[#F4F6F8] p-4 space-y-1.5 text-xs">
            <div className="flex justify-between text-[#3D4A63]">
              <span>Paid Subtotal</span>
              <span className="font-mono tabular-nums">{formatINR(subtotalPaise)}</span>
            </div>
            <div className="flex justify-between text-[#3D4A63]">
              <span>Discounts</span>
              <span className="font-mono tabular-nums">-{formatINR(totalDiscountPaise)}</span>
            </div>
            {settings?.delivery_policy === 'CUSTOMER_CHARGE' && deliveryPaise > 0 && (
              <div className="flex justify-between text-[#3D4A63]">
                <span>Delivery Charge</span>
                <span className="font-mono tabular-nums">{formatINR(deliveryPaise)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-[#D9DEE7] pt-2 text-sm font-semibold text-[#172033]">
              <span>Paid Sales Revenue</span>
              <span className="font-mono tabular-nums">{formatINR(totalRevenuePaise)}</span>
            </div>
            <div className="text-[#667085]">
              Total stock outflow: {totalOutflowSummary} bottles (includes paid + free scheme items).
            </div>
          </div>
        </div>
      </DetailDrawer>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm Sale Transaction"
        description={`This sale will record ${formatINR(totalRevenuePaise)} paid sales revenue and remove ${totalOutflowSummary} total bottles (paid + free) from godown stock.`}
        confirmLabel={submitting ? 'Submitting…' : 'Confirm & Record Sale'}
        disabled={submitting}
        onConfirm={handleConfirmSale}
        onCancel={() => setConfirmOpen(false)}
      />

      <DetailDrawer
        open={!!viewing}
        title={viewing ? `Invoice ${viewing.invoice_no}` : ''}
        subtitle={viewing ? `${viewing.customer_name_snapshot} · ${formatDateShort(viewing.sale_date)}` : ''}
        onClose={() => setViewing(null)}
        footer={
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#172033] hover:bg-[#F4F6F8]"
          >
            <Printer className="h-4 w-4" />
            <span>Print Invoice</span>
          </button>
        }
      >
        {viewing && (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#D9DEE7] pb-3">
              <StatusTag
                status={viewing.status === 'COMPLETED' ? 'success' : 'info'}
                label={viewing.status === 'COMPLETED' ? 'Stock Deducted' : 'Historical Reporting-Only'}
              />
              <span className="font-mono text-lg font-semibold text-[#172033] tabular-nums">
                {formatINR(viewing.total_revenue_paise)}
              </span>
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D9DEE7] text-[#667085]">
                  <th className="py-2">Product</th>
                  <th className="py-2 text-right">Paid Qty</th>
                  <th className="py-2 text-right">Free Qty</th>
                  <th className="py-2 text-right">Paid Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/60">
                {(viewing.items ?? []).map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 font-medium text-[#172033]">{item.product_name}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{item.paid_qty} {item.paid_unit}</td>
                    <td className="py-2.5 text-right font-mono text-[#667085] tabular-nums">
                      {item.free_qty > 0 ? `${item.free_qty} ${item.free_unit} (Free)` : '—'}
                    </td>
                    <td className="py-2.5 text-right font-mono font-semibold tabular-nums">{formatINR(item.line_revenue_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="rounded-lg bg-[#F4F6F8] p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#667085]">Cost of Goods Sold (Paid + Free)</span>
                <span className="font-mono tabular-nums">{formatINR(viewing.cogs_paise)}</span>
              </div>
              <div className="flex justify-between font-semibold text-[#166534]">
                <span>Gross Profit on Invoice</span>
                <span className="font-mono tabular-nums">{formatINR(viewing.total_revenue_paise - viewing.cogs_paise)}</span>
              </div>
            </div>
          </div>
        )}
      </DetailDrawer>

      <DetailDrawer
        open={returnOpen}
        title="Record Sales Return"
        subtitle="Only Resalable returns are added back to current godown stock."
        onClose={() => setReturnOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setReturnOpen(false)} className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium">
              Cancel
            </button>
            <button type="submit" form="return-form" disabled={submitting} className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white">
              {submitting ? 'Saving…' : 'Record Return'}
            </button>
          </>
        }
      >
        <form id="return-form" onSubmit={handleCreateReturn} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Customer</label>
            <select
              value={retCustomerId}
              onChange={(e) => setRetCustomerId(e.target.value)}
              className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
            >
              <option value="">Walk-in</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.shop_name || c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Product *</label>
            <select
              value={retProductId}
              onChange={(e) => setRetProductId(e.target.value)}
              className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Quantity *</label>
              <input type="number" min={1} value={retQty} onChange={(e) => setRetQty(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Unit *</label>
              <select value={retUnit} onChange={(e) => setRetUnit(e.target.value as UnitType)} className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm">
                <option value="CASE">Case</option>
                <option value="BOTTLE">Bottle</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Condition *</label>
              <select value={retCondition} onChange={(e) => setRetCondition(e.target.value as 'RESALABLE' | 'DAMAGED')} className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm">
                <option value="RESALABLE">Resalable (Restore Stock)</option>
                <option value="DAMAGED">Damaged (Do Not Restock)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Refund Amount (₹)</label>
              <input type="number" step="0.01" min={0} value={retRefund} onChange={(e) => setRetRefund(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Reason *</label>
            <input required value={retReason} onChange={(e) => setRetReason(e.target.value)} placeholder="e.g. Unopened stock returned by retailer" className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
          </div>
        </form>
      </DetailDrawer>
    </div>
  );
}
