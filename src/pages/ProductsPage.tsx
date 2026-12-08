import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownAZ, ArrowUpZA, Edit3, History, Package, Plus, Search, Trash2 } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateShort, formatINR, formatStockQty, paiseToRupeesInput, rupeesToPaise } from '../lib/format.ts';
import { ConfirmDialog, DetailDrawer, EmptyState, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { Product, StockMovement } from '../types/domain.ts';

export function ProductsPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [brandSortDir, setBrandSortDir] = useState<'asc' | 'desc'>('asc');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState<Product | null>(null);
  const [historyProduct, setHistoryProduct] = useState<Product | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);

  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState('RGB');
  const [bottlesPerCase, setBottlesPerCase] = useState('24');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [threshold, setThreshold] = useState('15');
  const [isActive, setIsActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadProducts = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await databaseService.listProducts();
      setProducts(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load products';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProducts();
  }, []);

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category || 'Cool Drinks'));
    return ['ALL', ...Array.from(set)];
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      );
    });
    const dir = brandSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const aBrand = (a.brand || '').trim();
      const bBrand = (b.brand || '').trim();
      if (!aBrand && bBrand) return 1;
      if (aBrand && !bBrand) return -1;
      const cmp = aBrand.localeCompare(bBrand, undefined, { sensitivity: 'base' });
      if (cmp !== 0) return cmp * dir;
      return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
    });
  }, [products, search, categoryFilter, brandSortDir]);

  const openCreate = () => {
    setEditing(null);
    setSku('');
    setBarcode('');
    setName('');
    setBrand('');
    setCategory('RGB');
    setBottlesPerCase('24');
    setPurchasePrice('');
    setSellingPrice('');
    setThreshold('15');
    setIsActive(true);
    setDrawerOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setSku(p.sku);
    setBarcode(p.barcode);
    setName(p.name);
    setBrand(p.brand);
    setCategory(['RGB', 'Tin', 'Glass'].includes(p.category) ? p.category : 'RGB');
    setBottlesPerCase(String(p.bottles_per_case));
    setPurchasePrice(paiseToRupeesInput(p.purchase_price_paise));
    setSellingPrice(paiseToRupeesInput(p.selling_price_paise));
    setThreshold(String(p.low_stock_threshold_cases));
    setIsActive(Boolean(p.is_active));
    setDrawerOpen(true);
  };

  const openHistory = async (p: Product) => {
    setHistoryProduct(p);
    try {
      const rows = await databaseService.listStockMovements(p.id);
      setMovements(rows);
    } catch {
      setMovements([]);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !sku.trim()) {
      onToast({ type: 'error', message: 'Product Name and SKU are required.' });
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        sku: sku.trim(),
        barcode: barcode.trim(),
        name: name.trim(),
        brand: brand.trim(),
        category,
        bottles_per_case: Math.max(1, parseInt(bottlesPerCase, 10) || 24),
        purchase_price_paise: rupeesToPaise(purchasePrice),
        selling_price_paise: rupeesToPaise(sellingPrice),
        low_stock_threshold_cases: Math.max(0, parseInt(threshold, 10) || 10),
        is_active: isActive,
      };
      if (editing) {
        await databaseService.updateProduct(editing.id, payload);
        onToast({ type: 'success', message: `Updated ${payload.name}` });
      } else {
        await databaseService.createProduct(payload);
        onToast({ type: 'success', message: `Added ${payload.name} to catalogue` });
      }
      setDrawerOpen(false);
      await loadProducts();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await databaseService.deleteProduct(deleting.id);
      onToast({ type: 'success', message: `Removed or deactivated ${deleting.name}` });
      setDeleting(null);
      await loadProducts();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Delete failed' });
    }
  };

  return (
    <div>
      <PageHeader
        title="Products & Pricing Catalogue"
        description="Manage beverage SKUs, product-specific case pack sizes, separate purchase costs, and selling prices."
        actions={
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Add Product</span>
          </button>
        }
      />

      {loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <span>{loadError}</span>
          <button type="button" onClick={loadProducts} className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold">
            Retry
          </button>
        </div>
      )}

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by product name, SKU, brand, or barcode…"
            className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white pl-9 pr-3 text-sm text-[#172033] placeholder:text-[#667085] focus:border-[#2563EB] focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#D9DEE7] bg-white p-1">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                categoryFilter === cat ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              {cat === 'ALL' ? 'All Categories' : cat}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Package}
          title="No matching products"
          description="Add a new beverage SKU or clear your search filter."
          action={
            <button
              type="button"
              onClick={openCreate}
              className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB]"
            >
              Add Product
            </button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Product & SKU</th>
                  <th className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setBrandSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                      className="inline-flex items-center gap-1 font-semibold text-[#667085] hover:text-[#172033]"
                      title={`Sort by Brand (${brandSortDir === 'asc' ? 'A–Z' : 'Z–A'})`}
                    >
                      <span>Brand</span>
                      {brandSortDir === 'asc' ? (
                        <ArrowDownAZ className="h-3.5 w-3.5 text-[#1D4ED8]" />
                      ) : (
                        <ArrowUpZA className="h-3.5 w-3.5 text-[#1D4ED8]" />
                      )}
                    </button>
                  </th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Pack Size</th>
                  <th className="px-4 py-3 text-right">Purchase / Case</th>
                  <th className="px-4 py-3 text-right">Selling / Case</th>
                  <th className="px-4 py-3 text-right">Current Stock</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {filtered.map((p) => {
                  const active = Boolean(p.is_active);
                  const casesEq = (p.current_bottles ?? 0) / Math.max(1, p.bottles_per_case);
                  const isLow = casesEq <= p.low_stock_threshold_cases && active;
                  return (
                    <tr key={p.id} className="hover:bg-[#F4F6F8]/50">
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#172033]">{p.name}</div>
                        <div className="text-xs text-[#667085]">
                          {p.sku}{p.barcode ? ` · ${p.barcode}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[#3D4A63]">{p.brand || '—'}</td>
                      <td className="px-4 py-3 text-[#3D4A63]">{p.category}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-[#3D4A63] tabular-nums whitespace-nowrap">
                        {p.bottles_per_case} Btl/Case
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-[#3D4A63] tabular-nums whitespace-nowrap">
                        {formatINR(p.purchase_price_paise)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums whitespace-nowrap">
                        {formatINR(p.selling_price_paise)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className={isLow ? 'font-semibold text-[#92400E]' : 'text-[#172033]'}>
                          {formatStockQty(p.current_bottles ?? 0, p.bottles_per_case)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {!active ? (
                          <StatusTag status="neutral" label="Inactive" />
                        ) : isLow ? (
                          <StatusTag status="warning" label="Low Stock" />
                        ) : (
                          <StatusTag status="success" label="Active" />
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openHistory(p)}
                            title="View stock history"
                            className="rounded-lg p-1.5 text-[#667085] hover:bg-[#F4F6F8] hover:text-[#1D4ED8]"
                          >
                            <History className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            title="Edit product"
                            className="rounded-lg p-1.5 text-[#667085] hover:bg-[#F4F6F8] hover:text-[#1D4ED8]"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleting(p)}
                            title="Delete or deactivate product"
                            className="rounded-lg p-1.5 text-[#667085] hover:bg-[#FEF3F2] hover:text-[#B42318]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <DetailDrawer
        open={drawerOpen}
        title={editing ? `Edit ${editing.name}` : 'Add Beverage Product'}
        subtitle="Catalogue changes never alter godown stock balances silently."
        onClose={() => setDrawerOpen(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="product-form"
              disabled={submitting}
              className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
            >
              {submitting ? 'Saving…' : editing ? 'Save Changes' : 'Create Product'}
            </button>
          </>
        }
      >
        <form id="product-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">SKU Code *</label>
              <input
                required
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="e.g. CD-TU-750"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Barcode</label>
              <input
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                placeholder="EAN / UPC"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Product Name *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Thums Up 750ml PET"
              className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Brand</label>
              <input
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. Thums Up"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
              >
                <option value="RGB">RGB</option>
                <option value="Tin">Tin</option>
                <option value="Glass">Glass</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Bottles per Case *</label>
              <input
                type="number"
                min={1}
                required
                value={bottlesPerCase}
                onChange={(e) => setBottlesPerCase(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Low-Stock Threshold (Cases)</label>
              <input
                type="number"
                min={0}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Purchase Cost / Case (₹)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                required
                value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)}
                placeholder="620.00"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Selling Price / Case (₹)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                required
                value={sellingPrice}
                onChange={(e) => setSellingPrice(e.target.value)}
                placeholder="740.00"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          {editing && (
            <label className="flex items-center gap-2.5 pt-2 text-sm text-[#3D4A63]">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-[#D9DEE7]"
              />
              <span>Product is active for purchases and sales</span>
            </label>
          )}
        </form>
      </DetailDrawer>

      <DetailDrawer
        open={!!historyProduct}
        title={historyProduct ? `${historyProduct.name} — Stock History` : 'Stock History'}
        subtitle={historyProduct ? `${historyProduct.sku} · ${historyProduct.bottles_per_case} bottles/case` : ''}
        onClose={() => setHistoryProduct(null)}
      >
        {movements.length === 0 ? (
          <p className="text-sm text-[#667085]">No stock movements recorded yet for this product.</p>
        ) : (
          <div className="divide-y divide-[#D9DEE7]">
            {movements.map((m) => (
              <div key={m.id} className="py-3 flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-[#172033]">{m.movement_type.replace(/_/g, ' ')}</div>
                  <div className="text-xs text-[#667085] mt-0.5">{m.reason || m.source_type}</div>
                  <div className="text-xs text-[#667085] mt-0.5">{formatDateShort(m.movement_date)} · {m.actor}</div>
                </div>
                <div className={`font-mono text-sm font-semibold tabular-nums whitespace-nowrap ${m.delta_bottles >= 0 ? 'text-[#166534]' : 'text-[#B42318]'}`}>
                  {m.delta_bottles >= 0 ? '+' : ''}{m.delta_bottles} Btl
                </div>
              </div>
            ))}
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={!!deleting}
        title="Remove Product"
        description={
          deleting
            ? `Delete "${deleting.name}" from your catalogue? If this product has existing purchases, sales, or stock movements, it will be safely marked Inactive instead to protect ledger integrity.`
            : ''
        }
        confirmLabel="Remove Product"
        tone="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
