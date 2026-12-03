import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, Plus, Trash2, Truck } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatINR, paiseToRupeesInput, rupeesToPaise } from '../lib/format.ts';
import { ConfirmDialog, DetailDrawer, EmptyState, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { Product, Purchase, UnitType } from '../types/domain.ts';

interface PurchaseLineDraft {
  product_id: string;
  quantity: number;
  unit: UnitType;
  unit_cost_rupees: string;
}

export function PurchasesPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [viewing, setViewing] = useState<Purchase | null>(null);
  const [confirmReceive, setConfirmReceive] = useState<Purchase | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Purchase | null>(null);

  const [supplierName, setSupplierName] = useState('Hindustan Coca-Cola Beverages Pvt Ltd');
  const [referenceNo, setReferenceNo] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PurchaseLineDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [purs, prods] = await Promise.all([
        databaseService.listPurchases(),
        databaseService.listProducts(),
      ]);
      setPurchases(purs);
      setProducts(prods);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load purchases';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openNewPurchase = () => {
    const first = products[0];
    setReferenceNo('');
    setPurchaseDate(new Date().toISOString().slice(0, 10));
    setNotes('');
    setLines(
      first
        ? [{ product_id: first.id, quantity: 10, unit: 'CASE', unit_cost_rupees: paiseToRupeesInput(first.purchase_price_paise) }]
        : []
    );
    setCreateOpen(true);
  };

  const addLine = () => {
    const first = products[0];
    if (!first) return;
    setLines([...lines, { product_id: first.id, quantity: 5, unit: 'CASE', unit_cost_rupees: paiseToRupeesInput(first.purchase_price_paise) }]);
  };

  const updateLine = (idx: number, patch: Partial<PurchaseLineDraft>) => {
    setLines(
      lines.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        if (patch.product_id !== undefined || patch.unit !== undefined) {
          const prod = products.find((p) => p.id === next.product_id);
          if (prod) {
            const costPaise =
              next.unit === 'CASE'
                ? prod.purchase_price_paise
                : Math.round(prod.purchase_price_paise / Math.max(1, prod.bottles_per_case));
            next.unit_cost_rupees = paiseToRupeesInput(costPaise);
          }
        }
        return next;
      })
    );
  };

  const totalPaise = lines.reduce((acc, l) => acc + Math.max(0, l.quantity) * rupeesToPaise(l.unit_cost_rupees), 0);
  const totalCasesSummary = lines
    .filter((l) => l.unit === 'CASE')
    .reduce((acc, l) => acc + Math.max(0, l.quantity), 0);

  const submitPurchase = async (receiveImmediately: boolean) => {
    if (!supplierName.trim() || lines.length === 0) {
      onToast({ type: 'error', message: 'Supplier and at least one product line are required.' });
      return;
    }
    setSubmitting(true);
    try {
      const created = await databaseService.createPurchase({
        reference_no: referenceNo.trim() || undefined,
        supplier_name: supplierName.trim(),
        purchase_date: purchaseDate,
        receive_immediately: receiveImmediately,
        notes: notes.trim(),
        items: lines.map((l) => ({
          product_id: l.product_id,
          quantity: Math.max(1, l.quantity),
          unit: l.unit,
          unit_cost_paise: rupeesToPaise(l.unit_cost_rupees),
        })),
      });
      onToast({
        type: 'success',
        message: receiveImmediately
          ? `Purchase ${created.reference_no} received into godown stock.`
          : `Purchase ${created.reference_no} saved as draft (stock unchanged).`,
      });
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to save purchase' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkReceived = async () => {
    if (!confirmReceive) return;
    try {
      await databaseService.receivePurchase(confirmReceive.id);
      onToast({ type: 'success', message: `Marked ${confirmReceive.reference_no} as received and updated godown stock.` });
      setConfirmReceive(null);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to receive purchase' });
    }
  };

  const handleDeleteDraft = async () => {
    if (!confirmDelete) return;
    try {
      await databaseService.deleteDraftPurchase(confirmDelete.id);
      onToast({ type: 'success', message: `Deleted draft purchase ${confirmDelete.reference_no}.` });
      setConfirmDelete(null);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to delete draft' });
    }
  };

  return (
    <div>
      <PageHeader
        title="Purchases & Stock Receiving"
        description="Record company purchases. Godown stock increases only when goods are marked as received."
        actions={
          <button
            type="button"
            disabled={products.length === 0}
            onClick={openNewPurchase}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>New Purchase</span>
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

      {loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : purchases.length === 0 ? (
        <EmptyState
          icon={Truck}
          title="No purchases recorded"
          description="Record a company stock purchase or import your purchase register via the AI Excel Agent."
          action={
            <button
              type="button"
              disabled={products.length === 0}
              onClick={openNewPurchase}
              className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white disabled:opacity-50"
            >
              New Purchase
            </button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Reference #</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Company / Supplier</th>
                  <th className="px-4 py-3 text-right">Lines</th>
                  <th className="px-4 py-3 text-right">Purchase Total</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {purchases.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F4F6F8]/50">
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-[#172033]">{p.reference_no}</td>
                    <td className="px-4 py-3 text-xs text-[#667085] whitespace-nowrap">{formatDateShort(p.purchase_date)}</td>
                    <td className="px-4 py-3 font-medium text-[#172033]">{p.supplier_name}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#667085] tabular-nums">
                      {p.items?.length ?? 0}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums whitespace-nowrap">
                      {formatINR(p.total_paise)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusTag
                        status={p.status === 'RECEIVED' ? 'success' : p.status === 'DRAFT' ? 'warning' : 'danger'}
                        label={p.status === 'RECEIVED' ? 'Received' : p.status === 'DRAFT' ? 'Pending Receipt' : 'Cancelled'}
                      />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {p.status === 'DRAFT' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setConfirmReceive(p)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] px-2.5 text-xs font-medium text-[#166534] hover:bg-[#DCFCE7]"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Mark Received</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(p)}
                              title="Delete draft"
                              className="rounded-lg p-1.5 text-[#667085] hover:bg-[#FEF3F2] hover:text-[#B42318]"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setViewing(p)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D9DEE7] px-2.5 text-xs font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Details</span>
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
        open={createOpen}
        title="New Company Purchase"
        subtitle="Choose Save Draft (no stock change) or Save & Receive (adds to godown stock)."
        onClose={() => setCreateOpen(false)}
        widthClass="max-w-2xl"
        footer={
          <div className="flex flex-wrap items-center justify-between w-full gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63]"
            >
              Cancel
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitPurchase(false)}
                className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#172033] hover:bg-[#F4F6F8] disabled:opacity-50"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitPurchase(true)}
                className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
              >
                {submitting ? 'Processing…' : 'Save & Receive Stock'}
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Supplier / Company *</label>
              <input
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Purchase Date *</label>
              <input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Bill / Reference #</label>
              <input
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="Auto-generated if blank"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Notes</label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Truck / dispatch notes"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#3D4A63]">Product Lines</span>
              <button
                type="button"
                onClick={addLine}
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                + Add Product Line
              </button>
            </div>
            <div className="space-y-2.5">
              {lines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-end rounded-lg border border-[#D9DEE7] p-3 bg-[#F4F6F8]/40">
                  <div className="col-span-12 sm:col-span-5">
                    <label className="block text-[11px] text-[#667085] mb-1">Product</label>
                    <select
                      value={line.product_id}
                      onChange={(e) => updateLine(idx, { product_id: e.target.value })}
                      className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <label className="block text-[11px] text-[#667085] mb-1">Qty</label>
                    <input
                      type="number"
                      min={1}
                      value={line.quantity}
                      onChange={(e) => updateLine(idx, { quantity: parseInt(e.target.value, 10) || 1 })}
                      className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <label className="block text-[11px] text-[#667085] mb-1">Unit</label>
                    <select
                      value={line.unit}
                      onChange={(e) => updateLine(idx, { unit: e.target.value as UnitType })}
                      className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs"
                    >
                      <option value="CASE">Case</option>
                      <option value="BOTTLE">Bottle</option>
                    </select>
                  </div>
                  <div className="col-span-3 sm:col-span-2">
                    <label className="block text-[11px] text-[#667085] mb-1">Cost (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={line.unit_cost_rupees}
                      onChange={(e) => updateLine(idx, { unit_cost_rupees: e.target.value })}
                      className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div className="col-span-1 flex justify-end">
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
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#D9DEE7] bg-[#F4F6F8] p-4 space-y-1.5 text-xs">
            <div className="flex justify-between font-semibold text-[#172033] text-sm">
              <span>Purchase Subtotal</span>
              <span className="font-mono tabular-nums">{formatINR(totalPaise)}</span>
            </div>
            <p className="text-[#3D4A63]">
              <strong>Save & Receive Stock:</strong> This will add {totalCasesSummary} case(s) (plus any loose bottle lines) to current godown stock immediately.
            </p>
            <p className="text-[#667085]">
              <strong>Save Draft:</strong> Stock will not change until this purchase is marked as received.
            </p>
          </div>
        </div>
      </DetailDrawer>

      <DetailDrawer
        open={!!viewing}
        title={viewing ? `Purchase ${viewing.reference_no}` : ''}
        subtitle={viewing ? `${viewing.supplier_name} · ${formatDateShort(viewing.purchase_date)}` : ''}
        onClose={() => setViewing(null)}
      >
        {viewing && (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#D9DEE7] pb-3">
              <StatusTag
                status={viewing.status === 'RECEIVED' ? 'success' : 'warning'}
                label={viewing.status === 'RECEIVED' ? 'Received into Godown' : 'Draft — Pending Receipt'}
              />
              <span className="font-mono text-lg font-semibold text-[#172033] tabular-nums">
                {formatINR(viewing.total_paise)}
              </span>
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D9DEE7] text-[#667085]">
                  <th className="py-2">Product</th>
                  <th className="py-2 text-right">Qty</th>
                  <th className="py-2 text-right">Unit Cost</th>
                  <th className="py-2 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/60">
                {(viewing.items ?? []).map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 font-medium text-[#172033]">{item.product_name}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{item.quantity} {item.unit}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formatINR(item.unit_cost_paise)}</td>
                    <td className="py-2.5 text-right font-mono font-semibold tabular-nums">{formatINR(item.line_total_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {viewing.notes && (
              <div className="rounded-lg bg-[#F4F6F8] p-3 text-xs text-[#3D4A63]">
                <strong>Notes:</strong> {viewing.notes}
              </div>
            )}
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={!!confirmReceive}
        title="Confirm Stock Receipt"
        description={
          confirmReceive
            ? `Receiving ${confirmReceive.reference_no} (${formatINR(confirmReceive.total_paise)}) will add all ${confirmReceive.items?.length ?? 0} line items to current godown stock and write purchase receipt ledger entries.`
            : ''
        }
        confirmLabel="Confirm & Receive Stock"
        onConfirm={handleMarkReceived}
        onCancel={() => setConfirmReceive(null)}
      />

      <ConfirmDialog
        open={!!confirmDelete}
        title="Delete Draft Purchase"
        description={
          confirmDelete
            ? `Delete draft purchase ${confirmDelete.reference_no}? Drafts have not affected godown stock.`
            : ''
        }
        confirmLabel="Delete Draft"
        tone="danger"
        onConfirm={handleDeleteDraft}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
