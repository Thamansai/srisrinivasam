import React, { useEffect, useState } from 'react';
import { Gift, Plus, Trash2 } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatNumber } from '../lib/format.ts';
import { DetailDrawer, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { Product, Scheme, SchemeDirection, SchemeFulfilment, UnitType } from '../types/domain.ts';

export function SchemesPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [tab, setTab] = useState<'schemes' | 'fulfilments'>('schemes');
  const [schemes, setSchemes] = useState<Scheme[]>([]);
  const [fulfilments, setFulfilments] = useState<SchemeFulfilment[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [schemeOpen, setSchemeOpen] = useState(false);
  const [fulOpen, setFulOpen] = useState(false);

  const [name, setName] = useState('');
  const [direction, setDirection] = useState<SchemeDirection>('DISTRIBUTOR_TO_CUSTOMER');
  const [productId, setProductId] = useState('');
  const [buyQty, setBuyQty] = useState('10');
  const [buyUnit, setBuyUnit] = useState<UnitType>('CASE');
  const [freeQty, setFreeQty] = useState('1');
  const [freeUnit, setFreeUnit] = useState<UnitType>('CASE');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });

  const [fulDir, setFulDir] = useState<SchemeDirection>('COMPANY_TO_DISTRIBUTOR');
  const [partyName, setPartyName] = useState('Hindustan Coca-Cola Beverages Pvt Ltd');
  const [fulProdId, setFulProdId] = useState('');
  const [fulQty, setFulQty] = useState('2');
  const [fulUnit, setFulUnit] = useState<UnitType>('CASE');
  const [fulDate, setFulDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [fulNotes, setFulNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [schRes, prodRes] = await Promise.all([
        databaseService.listSchemesAndFulfilments(),
        databaseService.listProducts(),
      ]);
      setSchemes(schRes.schemes);
      setFulfilments(schRes.fulfilments);
      setProducts(prodRes);
      if (prodRes.length > 0) {
        if (!productId) setProductId(prodRes[0].id);
        if (!fulProdId) setFulProdId(prodRes[0].id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load schemes';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreateScheme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId) {
      onToast({ type: 'error', message: 'Please select a product.' });
      return;
    }
    setSubmitting(true);
    try {
      await databaseService.createScheme({
        name: name.trim(),
        direction,
        product_id: productId,
        buy_qty: parseInt(buyQty, 10) || 10,
        buy_unit: buyUnit,
        free_qty: parseInt(freeQty, 10) || 1,
        free_unit: freeUnit,
        free_product_id: productId,
        start_date: startDate,
        end_date: endDate,
      });
      onToast({ type: 'success', message: `Created promotional scheme "${name}".` });
      setSchemeOpen(false);
      setName('');
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to save scheme' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (s: Scheme) => {
    const next = s.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    try {
      await databaseService.updateSchemeStatus(s.id, next);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to update scheme' });
    }
  };

  const handleDeleteScheme = async (s: Scheme) => {
    try {
      await databaseService.deleteScheme(s.id);
      onToast({ type: 'success', message: `Deleted scheme "${s.name}".` });
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to delete scheme' });
    }
  };

  const handleCreateFulfilment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fulProdId) {
      onToast({ type: 'error', message: 'Please select a product.' });
      return;
    }
    setSubmitting(true);
    try {
      await databaseService.createSchemeFulfilment({
        direction: fulDir,
        party_name: partyName.trim(),
        product_id: fulProdId,
        quantity: parseInt(fulQty, 10) || 1,
        unit: fulUnit,
        fulfilment_date: fulDate,
        notes: fulNotes.trim(),
      });
      onToast({
        type: 'success',
        message:
          fulDir === 'COMPANY_TO_DISTRIBUTOR'
            ? 'Company promotional free stock added to godown ledger.'
            : 'Customer free stock issued (no paid revenue recorded).',
      });
      setFulOpen(false);
      setFulNotes('');
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to record fulfilment' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Promotional Schemes & Free Products"
        description="Separate Company → Distributor promotional receipts (inbound) from Distributor → Customer free items (outbound, zero paid revenue)."
        actions={
          <>
            <button
              type="button"
              disabled={products.length === 0}
              onClick={() => setFulOpen(true)}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-sm font-medium text-[#172033] hover:bg-[#F4F6F8] disabled:opacity-50 whitespace-nowrap"
            >
              <Gift className="h-4 w-4 text-[#1D4ED8]" />
              <span>Record Free Stock</span>
            </button>
            <button
              type="button"
              disabled={products.length === 0}
              onClick={() => setSchemeOpen(true)}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>New Scheme Rule</span>
            </button>
          </>
        }
        tabs={
          <div className="inline-flex items-center gap-1 rounded-lg border border-[#D9DEE7] bg-white p-1">
            <button
              type="button"
              onClick={() => setTab('schemes')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === 'schemes' ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              Configured Schemes ({schemes.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('fulfilments')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === 'fulfilments' ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              Free Stock Fulfilments ({fulfilments.length})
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
        <div className="h-56 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : tab === 'schemes' ? (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Scheme Name</th>
                  <th className="px-4 py-3">Direction</th>
                  <th className="px-4 py-3">Rule</th>
                  <th className="px-4 py-3">Validity</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {schemes.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#667085]">
                      No promotional schemes configured yet.
                    </td>
                  </tr>
                ) : (
                  schemes.map((s) => (
                    <tr key={s.id} className="hover:bg-[#F4F6F8]/50">
                      <td className="px-4 py-3 font-medium text-[#172033]">{s.name}</td>
                      <td className="px-4 py-3 text-xs text-[#3D4A63]">
                        {s.direction === 'COMPANY_TO_DISTRIBUTOR' ? 'Company → Distributor' : 'Distributor → Customer'}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-[#172033]">
                        Buy {s.buy_qty} {s.buy_unit} → {s.free_qty} {s.free_unit} Free ({s.product_name})
                      </td>
                      <td className="px-4 py-3 text-xs text-[#667085]">
                        {formatDateShort(s.start_date)} – {formatDateShort(s.end_date)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusTag status={s.status === 'ACTIVE' ? 'success' : 'neutral'} label={s.status} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(s)}
                            className="text-xs font-medium text-[#1D4ED8] hover:underline"
                          >
                            {s.status === 'ACTIVE' ? 'Pause' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteScheme(s)}
                            title="Delete scheme"
                            className="rounded-lg p-1 text-[#667085] hover:bg-[#FEF3F2] hover:text-[#B42318]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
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
                  <th className="px-4 py-3">Direction</th>
                  <th className="px-4 py-3">Company / Customer</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3 text-right">Free Qty</th>
                  <th className="px-4 py-3">Revenue / Cost Treatment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {fulfilments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#667085]">
                      No free stock fulfilments recorded yet.
                    </td>
                  </tr>
                ) : (
                  fulfilments.map((f) => (
                    <tr key={f.id} className="hover:bg-[#F4F6F8]/50">
                      <td className="px-4 py-3 text-xs text-[#667085]">{formatDateShort(f.fulfilment_date)}</td>
                      <td className="px-4 py-3">
                        <StatusTag
                          status={f.direction === 'COMPANY_TO_DISTRIBUTOR' ? 'success' : 'info'}
                          label={f.direction === 'COMPANY_TO_DISTRIBUTOR' ? 'Company → Distributor (+)' : 'Distributor → Customer (-)'}
                        />
                      </td>
                      <td className="px-4 py-3 font-medium text-[#172033]">{f.party_name}</td>
                      <td className="px-4 py-3 text-[#3D4A63]">{f.product_name}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                        {f.quantity} {f.unit} ({formatNumber(f.normalized_bottles)} Btl)
                      </td>
                      <td className="px-4 py-3 text-xs text-[#667085]">
                        {f.direction === 'DISTRIBUTOR_TO_CUSTOMER' ? 'No paid revenue' : f.cost_treatment.replace(/_/g, ' ')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <DetailDrawer
        open={schemeOpen}
        title="New Promotional Scheme"
        onClose={() => setSchemeOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setSchemeOpen(false)} className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium">
              Cancel
            </button>
            <button type="submit" form="scheme-form" disabled={submitting} className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white">
              Create Scheme
            </button>
          </>
        }
      >
        <form id="scheme-form" onSubmit={handleCreateScheme} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Scheme Name *</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Buy 10 Cases Get 1 Free" className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Scheme Direction *</label>
            <select value={direction} onChange={(e) => setDirection(e.target.value as SchemeDirection)} className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm">
              <option value="DISTRIBUTOR_TO_CUSTOMER">Distributor → Customer (Outbound free items)</option>
              <option value="COMPANY_TO_DISTRIBUTOR">Company → Distributor (Inbound promo stock)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Eligible Product *</label>
            <select value={productId} onChange={(e) => setProductId(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm">
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Buy Qty</label>
              <input type="number" min={1} value={buyQty} onChange={(e) => setBuyQty(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Buy Unit</label>
              <select value={buyUnit} onChange={(e) => setBuyUnit(e.target.value as UnitType)} className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm">
                <option value="CASE">Case</option>
                <option value="BOTTLE">Bottle</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Free Qty</label>
              <input type="number" min={1} value={freeQty} onChange={(e) => setFreeQty(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Free Unit</label>
              <select value={freeUnit} onChange={(e) => setFreeUnit(e.target.value as UnitType)} className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm">
                <option value="BOTTLE">Bottle</option>
                <option value="CASE">Case</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Start Date</label>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">End Date</label>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
            </div>
          </div>
        </form>
      </DetailDrawer>

      <DetailDrawer
        open={fulOpen}
        title="Record Free Stock Fulfilment"
        subtitle="Company receipts increase stock; customer issues deduct stock with zero paid revenue."
        onClose={() => setFulOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setFulOpen(false)} className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium">
              Cancel
            </button>
            <button type="submit" form="ful-form" disabled={submitting} className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white">
              Save Fulfilment
            </button>
          </>
        }
      >
        <form id="ful-form" onSubmit={handleCreateFulfilment} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Direction *</label>
            <select
              value={fulDir}
              onChange={(e) => {
                const d = e.target.value as SchemeDirection;
                setFulDir(d);
                setPartyName(d === 'COMPANY_TO_DISTRIBUTOR' ? 'Hindustan Coca-Cola Beverages Pvt Ltd' : 'Sri Balaji Super Market');
              }}
              className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
            >
              <option value="COMPANY_TO_DISTRIBUTOR">Company → Distributor (Adds Stock)</option>
              <option value="DISTRIBUTOR_TO_CUSTOMER">Distributor → Customer (Deducts Stock · No Paid Revenue)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">
              {fulDir === 'COMPANY_TO_DISTRIBUTOR' ? 'Supplier / Company Name *' : 'Customer / Retailer Name *'}
            </label>
            <input required value={partyName} onChange={(e) => setPartyName(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Product *</label>
            <select value={fulProdId} onChange={(e) => setFulProdId(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm">
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Free Qty *</label>
              <input type="number" min={1} value={fulQty} onChange={(e) => setFulQty(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Unit</label>
              <select value={fulUnit} onChange={(e) => setFulUnit(e.target.value as UnitType)} className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm">
                <option value="CASE">Case</option>
                <option value="BOTTLE">Bottle</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Date</label>
              <input type="date" value={fulDate} onChange={(e) => setFulDate(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Notes</label>
            <input value={fulNotes} onChange={(e) => setFulNotes(e.target.value)} placeholder="Scheme reference or promo memo" className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
          </div>
        </form>
      </DetailDrawer>
    </div>
  );
}
