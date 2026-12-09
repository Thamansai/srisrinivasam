import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Check,
  CheckCircle2,
  Eye,
  Plus,
  Printer,
  RotateCcw,
  ShoppingCart,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import {
  FREE_BOTTLE_CHARGE_PAISE,
  formatDateShort,
  formatINR,
  formatStockQty,
  paiseToRupeesInput,
  rupeesToPaise,
} from '../lib/format.ts';
import { ConfirmDialog, DetailDrawer, EmptyState, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type {
  BusinessSettings,
  Customer,
  PaymentMethod,
  Product,
  Sale,
  SaleItem,
  SalesReturn,
  Scheme,
  UnitType,
} from '../types/domain.ts';

interface PaidLineDraft {
  brand: string;
  product_id: string;
  case_qty: number;
  bottle_qty: number;
  unit_price_rupees: string;
  scheme_id: string | null;
}

interface FreeLineDraft {
  brand: string;
  product_id: string;
  case_qty: number;
  bottle_qty: number;
  scheme_id: string | null;
}

interface ConfirmReturnLineDraft {
  sale_item_id: string;
  product_name: string;
  bottles_per_case: number;
  paid_unit: UnitType;
  max_paid_qty: number;
  max_paid_bottles: number;
  return_paid_qty: number;
  return_paid_bottles: number;
  free_unit: UnitType;
  max_free_qty: number;
  max_free_bottles: number;
  return_free_qty: number;
  return_free_bottles: number;
  unit_price_paise: number;
}

function computeConfirmLineReturnedValuePaise(l: ConfirmReturnLineDraft): number {
  const bpc = Math.max(1, l.bottles_per_case);
  const paidVal =
    l.paid_unit === 'CASE'
      ? Math.max(0, l.return_paid_qty) * l.unit_price_paise +
        Math.round((l.unit_price_paise * Math.max(0, l.return_paid_bottles)) / bpc)
      : (Math.max(0, l.return_paid_qty) + Math.max(0, l.return_paid_bottles)) * l.unit_price_paise;

  const returnedFreeBottles =
    (l.free_unit === 'CASE' ? Math.max(0, l.return_free_qty) * bpc : Math.max(0, l.return_free_qty)) +
    Math.max(0, l.return_free_bottles);
  const freeChargeCredit = returnedFreeBottles * FREE_BOTTLE_CHARGE_PAISE;

  return paidVal + freeChargeCredit;
}

interface ConfirmDueRowDraft {
  row_id: string;
  customer_name: string;
  customer_phone: string;
  due_amount_rupees: string;
}

function extractProductBrand(product: Product): string {
  let raw = (product.name || '').trim();
  // Strip parenthetical pack/size/price details e.g. (12 PACK), (20RS), (330ml Can)
  raw = raw.replace(/\([^)]*\)/g, ' ');
  // Strip volume/quantity tokens like 1 L, 250 ML, 1LTR, 2.25 ML, 1.75, 300
  raw = raw.replace(/\b\d+(?:\.\d+)?\s*(?:ml|l|ltr|litre|litres|rs|p|pack)?\b/gi, ' ');
  // Strip container/packaging descriptors when brand words remain
  const withoutPkg = raw
    .replace(/\b(?:rgb|sl|can|cans|tin|tins|pet|tetra|energy|drinking|water)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let candidate = (withoutPkg || raw.replace(/\s+/g, ' ').trim() || product.brand || '').trim();
  if (!candidate) return 'Other';

  const compact = candidate.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact === 'THUMS' || compact === 'THUMSUP' || compact === 'THUMPSUP') return 'Thums Up';
  if (compact === 'MAZA' || compact === 'MAZZA') return 'Maza';
  if (compact === 'PULPY' || compact === 'MMPULPY') return 'MM Pulpy';
  if (candidate.toUpperCase() === 'RIM-ZIM' || candidate.toUpperCase() === 'DT') {
    return candidate.toUpperCase();
  }

  return candidate
    .toLowerCase()
    .replace(/(^|\s|-)([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

type ReturnDeductMethod = 'AUTO' | 'CASH' | 'UPI' | 'DUE_ADJUSTMENT';

function getSalePaymentSummary(sale: Sale) {
  const cash = Number(sale.paid_cash_paise ?? 0);
  const upi = Number(sale.paid_upi_paise ?? 0);
  const total = Number(sale.total_revenue_paise ?? 0);
  const paid = cash + upi;
  const due = Math.max(0, total - paid);
  const status = sale.payment_status ?? (total === 0 || paid >= total ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID');
  const method = sale.payment_method ?? (cash > 0 && upi > 0 ? 'CASH_AND_UPI' : upi > 0 ? 'UPI' : cash > 0 ? 'CASH' : 'UNPAID');
  return { cash, upi, total, paid, due, status, method };
}

function formatPaymentMethodLabel(method: PaymentMethod): string {
  switch (method) {
    case 'CASH':
      return 'Cash';
    case 'UPI':
      return 'UPI';
    case 'CASH_AND_UPI':
      return 'Cash + UPI';
    case 'UNPAID':
      return 'Unpaid / Credit';
    case 'LOADED':
      return 'Vehicle Loaded';
  }
}

function formatRefundMethodLabel(method?: string): string {
  switch (method) {
    case 'CASH':
      return 'Cash Deducted';
    case 'UPI':
      return 'UPI Deducted';
    case 'DUE_ADJUSTMENT':
      return 'Due Reduced';
    default:
      return '—';
  }
}

function suggestItemRefundPaise(item: SaleItem | undefined, qty: number, unit: UnitType): number {
  if (!item || qty <= 0) return 0;
  const bpc = Math.max(1, item.bottles_per_case ?? 24);
  const retBottles = unit === 'CASE' ? qty * bpc : qty;
  const remainingItemRev = Math.max(0, item.line_revenue_paise - Number(item.returned_amount_paise ?? 0));
  if (item.paid_bottles <= 0 || remainingItemRev <= 0) return 0;
  const perBottlePaise = item.line_revenue_paise / Math.max(1, item.paid_bottles);
  return Math.min(remainingItemRev, Math.round(perBottlePaise * retBottles));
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

  // Create Sale state
  const [customerId, setCustomerId] = useState<string>('');
  const [saleDate, setSaleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [invoiceNo, setInvoiceNo] = useState('');
  const [deliveryRupees, setDeliveryRupees] = useState('0');
  const [discountRupees, setDiscountRupees] = useState('0');
  const [notes, setNotes] = useState('');
  const [paidLines, setPaidLines] = useState<PaidLineDraft[]>([]);
  const [freeLines, setFreeLines] = useState<FreeLineDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Confirm Loaded Invoice Modal state
  const [confirmModalSale, setConfirmModalSale] = useState<Sale | null>(null);
  const [confirmReturnLines, setConfirmReturnLines] = useState<ConfirmReturnLineDraft[]>([]);
  const [confirmPayMode, setConfirmPayMode] = useState<'CASH' | 'UPI' | 'CASH_AND_UPI'>('CASH');
  const [confirmCashRupees, setConfirmCashRupees] = useState('0');
  const [confirmUpiRupees, setConfirmUpiRupees] = useState('0');
  const [confirmPayTouched, setConfirmPayTouched] = useState(false);
  const [confirmDueRows, setConfirmDueRows] = useState<ConfirmDueRowDraft[]>([
    { row_id: 'due-1', customer_name: '', customer_phone: '', due_amount_rupees: '' },
  ]);
  const [confirmingInvoice, setConfirmingInvoice] = useState(false);

  // Per-Customer Due Collection Modal state
  const [dueModalTarget, setDueModalTarget] = useState<{
    sale: Sale;
    dueId: string | null;
    customerName: string;
    customerPhone: string;
    remainingPaise: number;
  } | null>(null);
  const [dueCollectRupees, setDueCollectRupees] = useState('');
  const [dueCollectDate, setDueCollectDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [savingDueCollect, setSavingDueCollect] = useState(false);

  // Standalone Record Return Drawer state
  const [retCustomerId, setRetCustomerId] = useState<string>('');
  const [retSaleId, setRetSaleId] = useState<string>('');
  const [retProductId, setRetProductId] = useState<string>('');
  const [retQty, setRetQty] = useState('1');
  const [retUnit, setRetUnit] = useState<UnitType>('CASE');
  const [retCondition, setRetCondition] = useState<'RESALABLE' | 'DAMAGED'>('RESALABLE');
  const [retRefund, setRetRefund] = useState('0');
  const [retRefundMethod, setRetRefundMethod] = useState<ReturnDeductMethod>('AUTO');
  const [retReason, setRetReason] = useState('');

  const loadData = async (refreshViewingSaleId?: string) => {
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
      if (refreshViewingSaleId) {
        const updatedSale = sList.find((s) => s.id === refreshViewingSaleId) ?? null;
        setViewing(updatedSale);
      }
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

  const openInvoiceDrawer = (sale: Sale) => {
    setViewing(sale);
  };

  const openNewSale = () => {
    setCustomerId(customers[0]?.id ?? '');
    setSaleDate(new Date().toISOString().slice(0, 10));
    setInvoiceNo('');
    setDeliveryRupees('0');
    setDiscountRupees('0');
    setNotes('');
    setPaidLines(
      products.length > 0
        ? [
            {
              brand: '',
              product_id: '',
              case_qty: 5,
              bottle_qty: 0,
              unit_price_rupees: '0',
              scheme_id: null,
            },
          ]
        : []
    );
    setFreeLines([]);
    setCreateOpen(true);
  };

  const addPaidLine = () => {
    if (products.length === 0) return;
    setPaidLines((prev) => [
      ...prev,
      {
        brand: '',
        product_id: '',
        case_qty: 1,
        bottle_qty: 0,
        unit_price_rupees: '0',
        scheme_id: null,
      },
    ]);
  };

  const updatePaidLine = (idx: number, patch: Partial<PaidLineDraft>) => {
    setPaidLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        if (patch.brand !== undefined && patch.brand !== l.brand) {
          next.product_id = '';
          next.unit_price_rupees = '0';
          next.scheme_id = null;
        }
        if (patch.product_id !== undefined) {
          const prod = products.find((p) => p.id === next.product_id);
          next.unit_price_rupees = prod ? paiseToRupeesInput(prod.selling_price_paise) : '0';
        }
        return next;
      })
    );
  };

  const addFreeLine = () => {
    if (products.length === 0) return;
    setFreeLines((prev) => [
      ...prev,
      {
        brand: '',
        product_id: '',
        case_qty: 0,
        bottle_qty: 1,
        scheme_id: null,
      },
    ]);
  };

  const updateFreeLine = (idx: number, patch: Partial<FreeLineDraft>) => {
    setFreeLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        if (patch.brand !== undefined && patch.brand !== l.brand) {
          next.product_id = '';
          next.scheme_id = null;
        }
        return next;
      })
    );
  };

  const applySchemeToPaidLine = (idx: number, scheme: Scheme) => {
    const l = paidLines[idx];
    if (!l) return;
    const paidProd = products.find((p) => p.id === l.product_id);
    if (!paidProd) return;
    const bpc = Math.max(1, paidProd.bottles_per_case);
    const buyBaseQty =
      scheme.buy_unit === 'CASE' ? l.case_qty : l.case_qty * bpc + l.bottle_qty;
    const mult = Math.floor(buyBaseQty / Math.max(1, scheme.buy_qty));
    if (mult <= 0) return;

    const targetProductId = scheme.free_product_id || l.product_id;
    const targetProd = products.find((p) => p.id === targetProductId) ?? paidProd;
    const targetBrand = extractProductBrand(targetProd);
    const totalFreeQty = mult * scheme.free_qty;
    const freeCases = scheme.free_unit === 'CASE' ? totalFreeQty : 0;
    const freeBottles = scheme.free_unit === 'BOTTLE' ? totalFreeQty : 0;

    setFreeLines((prev) => {
      const existingIdx = prev.findIndex((fl) => fl.product_id === targetProductId);
      if (existingIdx >= 0) {
        return prev.map((fl, i) =>
          i === existingIdx
            ? {
                ...fl,
                brand: targetBrand,
                case_qty: freeCases,
                bottle_qty: freeBottles,
                scheme_id: scheme.id,
              }
            : fl
        );
      }
      return [
        ...prev,
        {
          brand: targetBrand,
          product_id: targetProductId,
          case_qty: freeCases,
          bottle_qty: freeBottles,
          scheme_id: scheme.id,
        },
      ];
    });
  };

  const subtotalPaise = paidLines.reduce((acc, l) => {
    const prod = products.find((p) => p.id === l.product_id);
    const bpc = Math.max(1, prod?.bottles_per_case ?? 24);
    const casePricePaise = Math.max(0, rupeesToPaise(l.unit_price_rupees));
    const bottlePricePaise = Math.round(casePricePaise / bpc);
    return (
      acc +
      Math.max(0, l.case_qty) * casePricePaise +
      Math.max(0, l.bottle_qty) * bottlePricePaise
    );
  }, 0);

  const totalDiscountPaise = Math.min(subtotalPaise, Math.max(0, rupeesToPaise(discountRupees)));

  const freeBottleChargePaise = freeLines.reduce((acc, l) => {
    if (!l.product_id) return acc;
    const prod = products.find((p) => p.id === l.product_id);
    const bpc = Math.max(1, prod?.bottles_per_case ?? 24);
    const freeBottles = Math.max(0, l.case_qty) * bpc + Math.max(0, l.bottle_qty);
    return acc + freeBottles * FREE_BOTTLE_CHARGE_PAISE;
  }, 0);

  const deliveryPaise = settings?.delivery_policy === 'DISABLED' ? 0 : rupeesToPaise(deliveryRupees);
  const totalRevenuePaise =
    Math.max(0, subtotalPaise - totalDiscountPaise) +
    freeBottleChargePaise +
    (settings?.delivery_policy === 'CUSTOMER_CHARGE' ? deliveryPaise : 0);

  const selectedCustomerObj = customers.find((c) => c.id === customerId);
  const selectedCustomerLabel = selectedCustomerObj
    ? selectedCustomerObj.shop_name
      ? `${selectedCustomerObj.shop_name} (${selectedCustomerObj.name})`
      : selectedCustomerObj.name
    : 'Walk-in Retailer';

  const productOutflowMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of paidLines) {
      if (!l.product_id) continue;
      const prod = products.find((p) => p.id === l.product_id);
      if (!prod) continue;
      const btl = Math.max(0, l.case_qty) * Math.max(1, prod.bottles_per_case) + Math.max(0, l.bottle_qty);
      map.set(l.product_id, (map.get(l.product_id) ?? 0) + btl);
    }
    for (const l of freeLines) {
      if (!l.product_id) continue;
      const prod = products.find((p) => p.id === l.product_id);
      if (!prod) continue;
      const btl = Math.max(0, l.case_qty) * Math.max(1, prod.bottles_per_case) + Math.max(0, l.bottle_qty);
      map.set(l.product_id, (map.get(l.product_id) ?? 0) + btl);
    }
    return map;
  }, [paidLines, freeLines, products]);

  const stockCheckByProduct = useMemo(() => {
    const map = new Map<
      string,
      { ok: boolean; outflowBottles: number; remainingBottles: number; bottlesPerCase: number; name: string }
    >();
    for (const [prodId, outflow] of productOutflowMap.entries()) {
      const prod = products.find((p) => p.id === prodId);
      if (!prod) continue;
      const current = prod.current_bottles ?? 0;
      const remaining = current - outflow;
      map.set(prodId, {
        ok: remaining >= 0 || settings?.negative_stock_policy === 'ALLOW_WITH_WARNING',
        outflowBottles: outflow,
        remainingBottles: remaining,
        bottlesPerCase: prod.bottles_per_case,
        name: prod.name,
      });
    }
    return map;
  }, [productOutflowMap, products, settings]);

  const hasStockBlock = Array.from(stockCheckByProduct.values()).some((c) => !c.ok);

  const totalOutflowSummary = Array.from(productOutflowMap.values()).reduce((acc, v) => acc + v, 0);

  const canSubmitLoad =
    !hasStockBlock &&
    (paidLines.length > 0 || freeLines.length > 0) &&
    paidLines.every((l) => Boolean(l.product_id) && (l.case_qty > 0 || l.bottle_qty > 0)) &&
    freeLines.every((l) => Boolean(l.product_id) && (l.case_qty > 0 || l.bottle_qty > 0)) &&
    totalOutflowSummary > 0;

  const handleConfirmSale = async () => {
    setSubmitting(true);
    try {
      const freeByProduct = new Map<string, { bottles: number; schemeId: string | null }>();
      for (const fl of freeLines) {
        if (!fl.product_id) continue;
        const prod = products.find((p) => p.id === fl.product_id);
        const bpc = Math.max(1, prod?.bottles_per_case ?? 24);
        const btl = Math.max(0, fl.case_qty) * bpc + Math.max(0, fl.bottle_qty);
        if (btl <= 0) continue;
        const prev = freeByProduct.get(fl.product_id);
        freeByProduct.set(fl.product_id, {
          bottles: (prev?.bottles ?? 0) + btl,
          schemeId: prev?.schemeId ?? fl.scheme_id,
        });
      }

      const takeFreeForProduct = (productId: string, bpc: number) => {
        const entry = freeByProduct.get(productId);
        if (!entry || entry.bottles <= 0) return null;
        freeByProduct.delete(productId);
        const exactCases = entry.bottles % bpc === 0;
        return {
          free_qty: exactCases ? entry.bottles / bpc : entry.bottles,
          free_unit: (exactCases ? 'CASE' : 'BOTTLE') as UnitType,
          scheme_id: entry.schemeId,
        };
      };

      const payloadItems: Array<{
        product_id: string;
        paid_qty: number;
        paid_unit: UnitType;
        free_qty: number;
        free_unit: UnitType;
        unit_price_paise: number;
        discount_paise: number;
        scheme_id?: string | null;
      }> = [];

      let remainingDiscount = totalDiscountPaise;

      for (const l of paidLines) {
        if (!l.product_id) continue;
        const prod = products.find((p) => p.id === l.product_id);
        const bpc = Math.max(1, prod?.bottles_per_case ?? 24);
        const casePricePaise = Math.max(0, rupeesToPaise(l.unit_price_rupees));
        const bottlePricePaise = Math.round(casePricePaise / bpc);

        if (l.case_qty > 0) {
          const gross = l.case_qty * casePricePaise;
          const disc = Math.min(gross, remainingDiscount);
          remainingDiscount -= disc;
          const freeAttached = takeFreeForProduct(l.product_id, bpc);
          payloadItems.push({
            product_id: l.product_id,
            paid_qty: l.case_qty,
            paid_unit: 'CASE',
            free_qty: freeAttached?.free_qty ?? 0,
            free_unit: freeAttached?.free_unit ?? 'BOTTLE',
            unit_price_paise: casePricePaise,
            discount_paise: disc,
            scheme_id: freeAttached?.scheme_id ?? l.scheme_id,
          });
        }

        if (l.bottle_qty > 0) {
          const gross = l.bottle_qty * bottlePricePaise;
          const disc = Math.min(gross, remainingDiscount);
          remainingDiscount -= disc;
          const freeAttached = takeFreeForProduct(l.product_id, bpc);
          payloadItems.push({
            product_id: l.product_id,
            paid_qty: l.bottle_qty,
            paid_unit: 'BOTTLE',
            free_qty: freeAttached?.free_qty ?? 0,
            free_unit: freeAttached?.free_unit ?? 'BOTTLE',
            unit_price_paise: bottlePricePaise,
            discount_paise: disc,
            scheme_id: freeAttached?.scheme_id ?? l.scheme_id,
          });
        }
      }

      for (const [prodId, info] of freeByProduct.entries()) {
        const prod = products.find((p) => p.id === prodId);
        const bpc = Math.max(1, prod?.bottles_per_case ?? 24);
        const exactCases = info.bottles % bpc === 0;
        payloadItems.push({
          product_id: prodId,
          paid_qty: 0,
          paid_unit: 'CASE',
          free_qty: exactCases ? info.bottles / bpc : info.bottles,
          free_unit: exactCases ? 'CASE' : 'BOTTLE',
          unit_price_paise: 0,
          discount_paise: 0,
          scheme_id: info.schemeId,
        });
      }

      const created = await databaseService.createSale({
        invoice_no: invoiceNo.trim() || undefined,
        customer_id: customerId || null,
        sale_date: saleDate,
        delivery_amount_paise: deliveryPaise,
        free_bottle_charge_paise: freeBottleChargePaise,
        payment_method: 'LOADED',
        paid_cash_paise: 0,
        paid_upi_paise: 0,
        notes: notes.trim(),
        items: payloadItems,
      });
      onToast({
        type: 'success',
        message: `Loaded ${totalOutflowSummary} bottles onto vehicle (${created.invoice_no}) for ${selectedCustomerLabel}.`,
      });
      setConfirmOpen(false);
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to load vehicle stock' });
    } finally {
      setSubmitting(false);
    }
  };

  // Standalone return drawer helpers
  const eligibleInvoicesForReturn = useMemo(
    () =>
      sales.filter(
        (s) => s.status !== 'CANCELLED' && (!retCustomerId || !s.customer_id || s.customer_id === retCustomerId)
      ),
    [sales, retCustomerId]
  );

  const selectedStandaloneSale = useMemo(
    () => sales.find((s) => s.id === retSaleId) ?? null,
    [sales, retSaleId]
  );

  const handleStandaloneSaleSelect = (saleId: string) => {
    setRetSaleId(saleId);
    const sale = sales.find((s) => s.id === saleId);
    if (!sale) return;
    if (sale.customer_id) setRetCustomerId(sale.customer_id);
    const firstItem = (sale.items ?? []).find((it) => it.paid_bottles + it.free_bottles - Number(it.returned_bottles ?? 0) > 0) ?? sale.items?.[0];
    if (firstItem) {
      setRetProductId(firstItem.product_id);
      const q = Math.max(1, parseInt(retQty, 10) || 1);
      setRetRefund(paiseToRupeesInput(suggestItemRefundPaise(firstItem, q, retUnit)));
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
        sale_id: retSaleId || null,
        product_id: retProductId,
        quantity: Math.max(1, parseInt(retQty, 10) || 1),
        unit: retUnit,
        condition: retCondition,
        refund_paise: rupeesToPaise(retRefund),
        refund_method: retSaleId ? retRefundMethod : 'CASH',
        reason: retReason.trim() || 'Customer return',
      });
      onToast({
        type: 'success',
        message: retSaleId
          ? 'Return recorded, godown stock updated, and invoice totals adjusted.'
          : retCondition === 'RESALABLE'
            ? 'Resalable return recorded and added back to godown stock.'
            : 'Damaged return logged (excluded from resalable godown stock).',
      });
      setReturnOpen(false);
      setRetSaleId('');
      setRetReason('');
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Return failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const availableBrands = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      set.add(extractProductBrand(p));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const latestReturnDateBySaleId = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of returns) {
      if (!r.sale_id) continue;
      const existing = map.get(r.sale_id);
      if (!existing || r.return_date > existing) {
        map.set(r.sale_id, r.return_date);
      }
    }
    return map;
  }, [returns]);

  const viewingReturns = useMemo(
    () => (viewing ? returns.filter((r) => r.sale_id === viewing.id) : []),
    [viewing, returns]
  );

  const viewingPaySummary = viewing ? getSalePaymentSummary(viewing) : null;

  const openConfirmInvoiceModal = (sale: Sale) => {
    const isUpdateMode = sale.payment_status !== 'LOADED';
    const drafts: ConfirmReturnLineDraft[] = (sale.items ?? []).map((item) => {
      const bpc = Math.max(
        1,
        item.bottles_per_case ?? products.find((p) => p.id === item.product_id)?.bottles_per_case ?? 24
      );
      const prevPaidBtl = Number(item.returned_paid_bottles ?? 0);
      const prevFreeBtl = Number(item.returned_free_bottles ?? 0);
      const returnPaidQty = isUpdateMode
        ? item.paid_unit === 'CASE'
          ? Math.floor(prevPaidBtl / bpc)
          : prevPaidBtl
        : 0;
      const returnPaidBottles = isUpdateMode && item.paid_unit === 'CASE' ? prevPaidBtl % bpc : 0;
      const returnFreeQty = isUpdateMode
        ? item.free_unit === 'CASE'
          ? Math.floor(prevFreeBtl / bpc)
          : prevFreeBtl
        : 0;
      const returnFreeBottles = isUpdateMode && item.free_unit === 'CASE' ? prevFreeBtl % bpc : 0;

      return {
        sale_item_id: item.id,
        product_name: item.product_name || 'Product',
        bottles_per_case: bpc,
        paid_unit: item.paid_unit,
        max_paid_qty: Math.max(0, item.paid_qty),
        max_paid_bottles: Math.max(0, item.paid_bottles),
        return_paid_qty: returnPaidQty,
        return_paid_bottles: returnPaidBottles,
        free_unit: item.free_unit,
        max_free_qty: Math.max(0, item.free_qty),
        max_free_bottles: Math.max(0, item.free_bottles),
        return_free_qty: returnFreeQty,
        return_free_bottles: returnFreeBottles,
        unit_price_paise: Math.max(0, item.unit_price_paise),
      };
    });

    const loadAmount = isUpdateMode
      ? Math.max(0, Number(sale.total_revenue_paise ?? 0) + Number(sale.returned_amount_paise ?? 0))
      : Math.max(0, sale.subtotal_paise + Number(sale.free_bottle_charge_paise ?? 0));

    setConfirmModalSale(sale);
    setConfirmReturnLines(drafts);

    if (isUpdateMode) {
      const cash = Math.max(0, Number(sale.paid_cash_paise ?? 0));
      const upi = Math.max(0, Number(sale.paid_upi_paise ?? 0));
      const initMode: 'CASH' | 'UPI' | 'CASH_AND_UPI' =
        cash > 0 && upi > 0 ? 'CASH_AND_UPI' : upi > 0 ? 'UPI' : 'CASH';
      setConfirmPayMode(initMode);
      setConfirmCashRupees(paiseToRupeesInput(cash));
      setConfirmUpiRupees(paiseToRupeesInput(upi));
      setConfirmPayTouched(true);

      const activeDues = (sale.due_entries ?? []).filter(
        (d) => Math.max(0, d.due_amount_paise - d.paid_amount_paise) > 0
      );
      if (activeDues.length > 0) {
        setConfirmDueRows(
          activeDues.map((d) => ({
            row_id: d.id,
            customer_name: d.customer_name,
            customer_phone: d.customer_phone ?? '',
            due_amount_rupees: paiseToRupeesInput(
              Math.max(0, d.due_amount_paise - d.paid_amount_paise)
            ),
          }))
        );
      } else {
        const legacyDue = Math.max(0, sale.total_revenue_paise - (cash + upi));
        setConfirmDueRows([
          {
            row_id: crypto.randomUUID(),
            customer_name: legacyDue > 0 ? sale.customer_name_snapshot : '',
            customer_phone: legacyDue > 0 ? sale.customer_phone_snapshot ?? '' : '',
            due_amount_rupees: legacyDue > 0 ? paiseToRupeesInput(legacyDue) : '',
          },
        ]);
      }
    } else {
      setConfirmPayMode('CASH');
      setConfirmCashRupees(paiseToRupeesInput(loadAmount));
      setConfirmUpiRupees('0');
      setConfirmPayTouched(false);
      setConfirmDueRows([
        { row_id: crypto.randomUUID(), customer_name: '', customer_phone: '', due_amount_rupees: '' },
      ]);
    }
  };

  const confirmIsUpdateMode = Boolean(confirmModalSale && confirmModalSale.payment_status !== 'LOADED');
  const confirmLoadAmountPaise = confirmModalSale
    ? confirmIsUpdateMode
      ? Math.max(
          0,
          Number(confirmModalSale.total_revenue_paise ?? 0) +
            Number(confirmModalSale.returned_amount_paise ?? 0)
        )
      : Math.max(
          0,
          confirmModalSale.subtotal_paise + Number(confirmModalSale.free_bottle_charge_paise ?? 0)
        )
    : 0;
  const confirmReturnedValuePaise = confirmReturnLines.reduce(
    (acc, l) => acc + computeConfirmLineReturnedValuePaise(l),
    0
  );
  const confirmNetSoldPaise = Math.max(0, confirmLoadAmountPaise - confirmReturnedValuePaise);
  const confirmCollectedCashPaise =
    confirmPayMode === 'UPI' ? 0 : Math.max(0, rupeesToPaise(confirmCashRupees));
  const confirmCollectedUpiPaise =
    confirmPayMode === 'CASH' ? 0 : Math.max(0, rupeesToPaise(confirmUpiRupees));
  const confirmCollectedAmountPaise = confirmCollectedCashPaise + confirmCollectedUpiPaise;
  const confirmIsBalanced =
    confirmReturnedValuePaise + confirmCollectedAmountPaise === confirmLoadAmountPaise;
  const confirmIsOverCollected =
    confirmReturnedValuePaise + confirmCollectedAmountPaise > confirmLoadAmountPaise;
  const confirmDueAmountPaise = Math.max(
    0,
    confirmLoadAmountPaise - confirmReturnedValuePaise - confirmCollectedAmountPaise
  );
  const confirmEnteredDueSumPaise = confirmDueRows.reduce(
    (acc, r) => acc + Math.max(0, rupeesToPaise(r.due_amount_rupees)),
    0
  );
  const confirmDueSumMatches = confirmEnteredDueSumPaise === confirmDueAmountPaise;
  const confirmDueRowsHaveDetails = confirmDueRows.every(
    (r) => r.customer_name.trim().length > 0 && rupeesToPaise(r.due_amount_rupees) > 0
  );
  const confirmDueValid =
    confirmDueAmountPaise === 0 || (confirmDueSumMatches && confirmDueRowsHaveDetails);

  const updateConfirmReturnLine = (
    saleItemId: string,
    patch: Partial<
      Pick<
        ConfirmReturnLineDraft,
        'return_paid_qty' | 'return_paid_bottles' | 'return_free_qty' | 'return_free_bottles'
      >
    >
  ) => {
    const nextLines = confirmReturnLines.map((l) => {
      if (l.sale_item_id !== saleItemId) return l;
      const bpc = Math.max(1, l.bottles_per_case);
      const paidMult = l.paid_unit === 'CASE' ? bpc : 1;
      const nextPaid =
        patch.return_paid_qty !== undefined
          ? Math.min(l.max_paid_qty, Math.max(0, patch.return_paid_qty))
          : l.return_paid_qty;
      const maxPaidExtra = Math.max(0, l.max_paid_bottles - nextPaid * paidMult);
      const nextPaidBottles = Math.min(
        maxPaidExtra,
        Math.max(
          0,
          patch.return_paid_bottles !== undefined ? patch.return_paid_bottles : l.return_paid_bottles
        )
      );

      const freeMult = l.free_unit === 'CASE' ? bpc : 1;
      const nextFree =
        patch.return_free_qty !== undefined
          ? Math.min(l.max_free_qty, Math.max(0, patch.return_free_qty))
          : l.return_free_qty;
      const maxFreeExtra = Math.max(0, l.max_free_bottles - nextFree * freeMult);
      const nextFreeBottles = Math.min(
        maxFreeExtra,
        Math.max(
          0,
          patch.return_free_bottles !== undefined ? patch.return_free_bottles : l.return_free_bottles
        )
      );

      return {
        ...l,
        return_paid_qty: nextPaid,
        return_paid_bottles: nextPaidBottles,
        return_free_qty: nextFree,
        return_free_bottles: nextFreeBottles,
      };
    });
    setConfirmReturnLines(nextLines);
    if (!confirmPayTouched && confirmModalSale) {
      const nextReturned = nextLines.reduce(
        (acc, l) => acc + computeConfirmLineReturnedValuePaise(l),
        0
      );
      const nextLoadAmount = Math.max(
        0,
        confirmModalSale.subtotal_paise + Number(confirmModalSale.free_bottle_charge_paise ?? 0)
      );
      const nextCollect = Math.max(0, nextLoadAmount - nextReturned);
      if (confirmPayMode === 'CASH') {
        setConfirmCashRupees(paiseToRupeesInput(nextCollect));
        setConfirmUpiRupees('0');
      } else if (confirmPayMode === 'UPI') {
        setConfirmCashRupees('0');
        setConfirmUpiRupees(paiseToRupeesInput(nextCollect));
      }
    }
  };

  const handleConfirmPayModeChange = (mode: 'CASH' | 'UPI' | 'CASH_AND_UPI') => {
    setConfirmPayMode(mode);
    if (!confirmPayTouched) {
      if (mode === 'CASH') {
        setConfirmCashRupees(paiseToRupeesInput(confirmNetSoldPaise));
        setConfirmUpiRupees('0');
      } else if (mode === 'UPI') {
        setConfirmCashRupees('0');
        setConfirmUpiRupees(paiseToRupeesInput(confirmNetSoldPaise));
      } else {
        setConfirmCashRupees(paiseToRupeesInput(confirmNetSoldPaise));
        setConfirmUpiRupees('0');
      }
    } else if (mode === 'CASH') {
      setConfirmUpiRupees('0');
    } else if (mode === 'UPI') {
      setConfirmCashRupees('0');
    }
  };

  const addConfirmDueRow = () => {
    setConfirmDueRows((prev) => [
      ...prev,
      { row_id: crypto.randomUUID(), customer_name: '', customer_phone: '', due_amount_rupees: '' },
    ]);
  };

  const updateConfirmDueRow = (
    rowId: string,
    patch: Partial<Pick<ConfirmDueRowDraft, 'customer_name' | 'customer_phone' | 'due_amount_rupees'>>
  ) => {
    setConfirmDueRows((prev) => prev.map((r) => (r.row_id === rowId ? { ...r, ...patch } : r)));
  };

  const removeConfirmDueRow = (rowId: string) => {
    setConfirmDueRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.row_id !== rowId)));
  };

  const handleConfirmLoadedInvoiceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmModalSale) return;
    if (confirmIsOverCollected) {
      onToast({ type: 'error', message: 'Collected amount cannot exceed Load Amount minus Returned Value.' });
      return;
    }
    if (confirmDueAmountPaise > 0) {
      if (!confirmDueRowsHaveDetails) {
        onToast({
          type: 'error',
          message: 'Each due row must have a Customer Name and a Due Amount greater than ₹0.00.',
        });
        return;
      }
      if (!confirmDueSumMatches) {
        onToast({
          type: 'error',
          message: 'Sum of Due Amounts entered must match the calculated Due Amount.',
        });
        return;
      }
    }
    setConfirmingInvoice(true);
    try {
      const payload = {
        sale_id: confirmModalSale.id,
        return_items: confirmReturnLines.map((l) => ({
          sale_item_id: l.sale_item_id,
          return_paid_qty: l.return_paid_qty,
          return_paid_bottles: l.return_paid_bottles,
          return_free_qty: l.return_free_qty,
          return_free_bottles: l.return_free_bottles,
        })),
        payment_method: confirmPayMode,
        paid_cash_paise: confirmCollectedCashPaise,
        paid_upi_paise: confirmCollectedUpiPaise,
        due_entries:
          confirmDueAmountPaise > 0
            ? confirmDueRows.map((r) => ({
                customer_name: r.customer_name.trim(),
                customer_phone: r.customer_phone.trim(),
                due_amount_paise: Math.max(0, rupeesToPaise(r.due_amount_rupees)),
              }))
            : [],
      };
      const updated = confirmIsUpdateMode
        ? await databaseService.updateConfirmedInvoiceReturns(payload)
        : await databaseService.confirmLoadedInvoice(payload);
      onToast({
        type: 'success',
        message: `${confirmIsUpdateMode ? 'Updated' : 'Confirmed'} invoice ${updated.invoice_no}. Net Total: ${formatINR(updated.total_revenue_paise)}.`,
      });
      setConfirmModalSale(null);
      await loadData();
    } catch (err) {
      onToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to save invoice',
      });
    } finally {
      setConfirmingInvoice(false);
    }
  };

  const openDueCollectionModal = (
    sale: Sale,
    dueEntry: NonNullable<Sale['due_entries']>[number] | null
  ) => {
    const pay = getSalePaymentSummary(sale);
    const remainingPaise = dueEntry
      ? Math.max(0, dueEntry.due_amount_paise - dueEntry.paid_amount_paise)
      : pay.due;
    if (remainingPaise <= 0) return;
    setDueModalTarget({
      sale,
      dueId: dueEntry ? dueEntry.id : null,
      customerName: dueEntry ? dueEntry.customer_name : sale.customer_name_snapshot,
      customerPhone: dueEntry ? dueEntry.customer_phone : sale.customer_phone_snapshot ?? '',
      remainingPaise,
    });
    setDueCollectRupees(paiseToRupeesInput(remainingPaise));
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
      await loadData();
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
        title="Sales & Retailer Billing"
        description="Track Cash, UPI, or Unpaid credit invoices and process returns that restore godown stock and adjust paid amounts."
        actions={
          <>
            <button
              type="button"
              disabled={products.length === 0}
              onClick={() => {
                setRetSaleId('');
                setReturnOpen(true);
              }}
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
          <button type="button" onClick={() => loadData()} className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold">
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
                    <th className="px-4 py-3 text-right">Net Total</th>
                    <th className="px-4 py-3">Payment (Cash / UPI / Due)</th>
                    <th className="px-4 py-3">Due</th>
                    <th className="px-4 py-3">Return Items</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D9DEE7]/70">
                  {sales.map((s) => {
                    const pay = getSalePaymentSummary(s);
                    const retAmt = Number(s.returned_amount_paise ?? 0);
                    const latestReturnDate = latestReturnDateBySaleId.get(s.id) ?? null;
                    const hasRecordedReturn =
                      (s.items ?? []).some((it) => Number(it.returned_bottles ?? 0) > 0) ||
                      retAmt > 0 ||
                      latestReturnDate !== null;
                    const returnUpdatedDate =
                      latestReturnDate ||
                      (s as Sale & { updated_at?: string }).updated_at ||
                      s.sale_date;
                    return (
                      <tr
                        key={s.id}
                        onClick={() => openInvoiceDrawer(s)}
                        className="hover:bg-[#F4F6F8]/50 cursor-pointer"
                      >
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-[#172033] whitespace-nowrap">
                          {s.invoice_no}
                        </td>
                        <td className="px-4 py-3 text-xs text-[#667085] whitespace-nowrap">{formatDateShort(s.sale_date)}</td>
                        <td className="px-4 py-3 font-medium text-[#172033]">{s.customer_name_snapshot}</td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#172033] tabular-nums whitespace-nowrap">
                          <div>{formatINR(s.total_revenue_paise)}</div>
                          {retAmt > 0 && (
                            <div className="text-[11px] font-normal text-[#B45309]">Returned -{formatINR(retAmt)}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {pay.status === 'LOADED' ? (
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-1.5">
                                <StatusTag status="info" label="Vehicle Loaded" />
                              </div>
                              <div className="text-[11px] font-mono font-medium text-[#1D4ED8] tabular-nums whitespace-nowrap">
                                Loaded Stock Amount: {formatINR(s.subtotal_paise)}
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-1.5">
                                <StatusTag
                                  status={pay.status === 'PAID' ? 'success' : pay.status === 'PARTIAL' ? 'warning' : 'danger'}
                                  label={
                                    pay.status === 'PAID'
                                      ? `Paid · ${formatPaymentMethodLabel(pay.method)}`
                                      : pay.status === 'PARTIAL'
                                        ? 'Partial'
                                        : 'Unpaid (Credit)'
                                  }
                                />
                              </div>
                              <div className="text-[11px] font-mono text-[#667085] tabular-nums whitespace-nowrap">
                                {pay.cash > 0 && <span>Cash {formatINR(pay.cash)}</span>}
                                {pay.cash > 0 && pay.upi > 0 && <span> · </span>}
                                {pay.upi > 0 && <span>UPI {formatINR(pay.upi)}</span>}
                                {pay.due > 0 && (
                                  <span className={pay.paid > 0 ? 'ml-1.5 text-[#B42318] font-medium' : 'text-[#B42318] font-medium'}>
                                    {pay.paid > 0 ? `· Due ${formatINR(pay.due)}` : `Due ${formatINR(pay.due)}`}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {pay.status === 'LOADED' ? (
                            <span className="text-xs text-[#98A2B3]">—</span>
                          ) : s.due_entries && s.due_entries.length > 0 ? (
                            <div className="flex flex-col gap-1.5">
                              {s.due_entries.map((d) => {
                                const rem = Math.max(0, d.due_amount_paise - d.paid_amount_paise);
                                if (rem === 0) {
                                  return (
                                    <div key={d.id} className="text-xs font-medium text-[#166534] whitespace-nowrap">
                                      {d.customer_name} · Collected on {formatDateShort(d.collected_date || s.sale_date)}
                                    </div>
                                  );
                                }
                                return (
                                  <div key={d.id} className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-medium text-[#B42318] whitespace-nowrap">
                                      {d.paid_amount_paise > 0
                                        ? `Due ${formatINR(rem)} remaining — ${d.customer_name}`
                                        : `${d.customer_name} · ${formatINR(rem)}`}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openDueCollectionModal(s, d);
                                      }}
                                      className="inline-flex h-6 items-center rounded border border-[#D9DEE7] bg-white px-2 text-[11px] font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] shrink-0"
                                    >
                                      Update
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          ) : pay.due > 0 ? (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-[#B42318] whitespace-nowrap">
                                {s.customer_name_snapshot} · {formatINR(pay.due)}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDueCollectionModal(s, null);
                                }}
                                className="inline-flex h-6 items-center rounded border border-[#D9DEE7] bg-white px-2 text-[11px] font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] shrink-0"
                              >
                                Update
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-[#98A2B3]">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {pay.status === 'LOADED' ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openConfirmInvoiceModal(s);
                              }}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#1D4ED8] px-3 text-xs font-medium text-white hover:bg-[#2563EB]"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>Confirm</span>
                            </button>
                          ) : s.status === 'CANCELLED' ? (
                            <span className="text-xs text-[#98A2B3]">—</span>
                          ) : hasRecordedReturn ? (
                            <span className="text-xs font-medium text-[#166534]">
                              Updated on {formatDateShort(returnUpdatedDate)}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openConfirmInvoiceModal(s);
                              }}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D9DEE7] bg-white px-3 text-xs font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
                            >
                              <span>Update</span>
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openInvoiceDrawer(s);
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D9DEE7] px-2.5 text-xs font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Invoice</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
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
                  <th className="px-4 py-3">Invoice #</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3 text-right">Quantity</th>
                  <th className="px-4 py-3">Condition</th>
                  <th className="px-4 py-3">Deducted From</th>
                  <th className="px-4 py-3 text-right">Refund / Minus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {returns.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-sm text-[#667085]">
                      No sales returns recorded.
                    </td>
                  </tr>
                ) : (
                  returns.map((r) => (
                    <tr key={r.id} className="hover:bg-[#F4F6F8]/50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold">{r.return_no}</td>
                      <td className="px-4 py-3 text-xs text-[#667085] whitespace-nowrap">{formatDateShort(r.return_date)}</td>
                      <td className="px-4 py-3 font-mono text-xs text-[#1D4ED8]">{r.invoice_no || '—'}</td>
                      <td className="px-4 py-3">{r.customer_name}</td>
                      <td className="px-4 py-3 font-medium">{r.product_name}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs whitespace-nowrap">
                        {r.quantity} {r.unit}
                      </td>
                      <td className="px-4 py-3">
                        <StatusTag
                          status={r.condition === 'RESALABLE' ? 'success' : 'warning'}
                          label={r.condition === 'RESALABLE' ? 'Resalable (Restocked)' : 'Damaged'}
                        />
                      </td>
                      <td className="px-4 py-3 text-xs text-[#3D4A63] whitespace-nowrap">
                        {formatRefundMethodLabel(r.refund_method)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        {formatINR(r.refund_paise)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Customer Sale Drawer */}
      <DetailDrawer
        open={createOpen}
        title="Create Customer Sale"
        subtitle="Select customer and stock quantities to load onto the vehicle from godown."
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
              disabled={!canSubmitLoad}
              onClick={() => setConfirmOpen(true)}
              className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
            >
              Load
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

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Invoice #</label>
              <input
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
                placeholder="Auto-generated if blank"
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Discount (₹)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={discountRupees}
                onChange={(e) => setDiscountRupees(e.target.value)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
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

          {/* Paid Block */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#3D4A63]">Paid</span>
              <button type="button" onClick={addPaidLine} className="text-xs font-medium text-[#1D4ED8] hover:underline">
                + Add Line
              </button>
            </div>
            {paidLines.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D9DEE7] bg-[#F4F6F8]/40 px-4 py-3 text-xs text-[#667085]">
                No paid lines added. Click &ldquo;+ Add Line&rdquo; to add paid products.
              </div>
            ) : (
              <div className="space-y-3">
                {paidLines.map((line, idx) => {
                  const prod = products.find((p) => p.id === line.product_id);
                  const brandProducts = line.brand
                    ? products.filter((p) => extractProductBrand(p) === line.brand)
                    : [];
                  const chk = line.product_id ? stockCheckByProduct.get(line.product_id) : undefined;
                  const bpc = Math.max(1, prod?.bottles_per_case ?? 24);
                  const matchingScheme = schemes.find(
                    (s) =>
                      s.status === 'ACTIVE' &&
                      s.direction === 'DISTRIBUTOR_TO_CUSTOMER' &&
                      s.product_id === line.product_id &&
                      (s.buy_unit === 'CASE'
                        ? line.case_qty >= s.buy_qty
                        : line.case_qty * bpc + line.bottle_qty >= s.buy_qty)
                  );

                  return (
                    <div key={idx} className="rounded-xl border border-[#D9DEE7] p-3.5 bg-[#F4F6F8]/40 space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <select
                          aria-label="Paid Brand"
                          value={line.brand}
                          onChange={(e) => updatePaidLine(idx, { brand: e.target.value })}
                          className="h-10 sm:w-44 rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-sm font-medium"
                        >
                          <option value="">Select Brand</option>
                          {availableBrands.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                        <div className="flex flex-1 items-center gap-2 min-w-0">
                          <select
                            aria-label="Paid Product"
                            value={line.product_id}
                            disabled={!line.brand}
                            onChange={(e) => updatePaidLine(idx, { product_id: e.target.value })}
                            className="h-10 flex-1 min-w-0 rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-sm font-medium disabled:bg-[#F4F6F8] disabled:text-[#667085]"
                          >
                            <option value="">{line.brand ? 'Select Product' : 'Select Brand First'}</option>
                            {brandProducts.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} (Avail: {formatStockQty(p.current_bottles ?? 0, p.bottles_per_case)})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setPaidLines((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-2 text-[#667085] hover:text-[#B42318] shrink-0"
                            aria-label="Remove paid line"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Qty (Case)</label>
                          <input
                            type="number"
                            min={0}
                            value={line.case_qty}
                            onChange={(e) =>
                              updatePaidLine(idx, { case_qty: Math.max(0, parseInt(e.target.value, 10) || 0) })
                            }
                            className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Qty (Bottle)</label>
                          <input
                            type="number"
                            min={0}
                            value={line.bottle_qty}
                            onChange={(e) =>
                              updatePaidLine(idx, { bottle_qty: Math.max(0, parseInt(e.target.value, 10) || 0) })
                            }
                            className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Price (₹)</label>
                          <input
                            type="number"
                            step="0.01"
                            min={0}
                            value={line.unit_price_rupees}
                            onChange={(e) => updatePaidLine(idx, { unit_price_rupees: e.target.value })}
                            className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                          />
                        </div>
                      </div>

                      {(prod || matchingScheme) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className={chk && !chk.ok ? 'font-semibold text-[#B42318]' : 'text-[#667085]'}>
                            {prod && chk
                              ? `Post-sale stock: ${formatStockQty(chk.remainingBottles, prod.bottles_per_case)}${!chk.ok ? ' (Insufficient stock!)' : ''}`
                              : ''}
                          </span>
                          {matchingScheme && (
                            <button
                              type="button"
                              onClick={() => applySchemeToPaidLine(idx, matchingScheme)}
                              className="text-xs font-medium text-[#1D4ED8] hover:underline"
                            >
                              Apply Scheme: {matchingScheme.name}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Free Block */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#3D4A63]">Free</span>
              <button type="button" onClick={addFreeLine} className="text-xs font-medium text-[#1D4ED8] hover:underline">
                + Add Line
              </button>
            </div>
            {freeLines.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D9DEE7] bg-[#F4F6F8]/40 px-4 py-3 text-xs text-[#667085]">
                No free lines added. Click &ldquo;+ Add Line&rdquo; to add free items.
              </div>
            ) : (
              <div className="space-y-3">
                {freeLines.map((line, idx) => {
                  const prod = products.find((p) => p.id === line.product_id);
                  const brandProducts = line.brand
                    ? products.filter((p) => extractProductBrand(p) === line.brand)
                    : [];
                  const chk = line.product_id ? stockCheckByProduct.get(line.product_id) : undefined;

                  return (
                    <div key={idx} className="rounded-xl border border-[#D9DEE7] p-3.5 bg-[#F4F6F8]/40 space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <select
                          aria-label="Free Brand"
                          value={line.brand}
                          onChange={(e) => updateFreeLine(idx, { brand: e.target.value })}
                          className="h-10 sm:w-44 rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-sm font-medium"
                        >
                          <option value="">Select Brand</option>
                          {availableBrands.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                        <div className="flex flex-1 items-center gap-2 min-w-0">
                          <select
                            aria-label="Free Product"
                            value={line.product_id}
                            disabled={!line.brand}
                            onChange={(e) => updateFreeLine(idx, { product_id: e.target.value })}
                            className="h-10 flex-1 min-w-0 rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-sm font-medium disabled:bg-[#F4F6F8] disabled:text-[#667085]"
                          >
                            <option value="">{line.brand ? 'Select Product' : 'Select Brand First'}</option>
                            {brandProducts.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} (Avail: {formatStockQty(p.current_bottles ?? 0, p.bottles_per_case)})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setFreeLines((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-2 text-[#667085] hover:text-[#B42318] shrink-0"
                            aria-label="Remove free line"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Qty (Case)</label>
                          <input
                            type="number"
                            min={0}
                            value={line.case_qty}
                            onChange={(e) =>
                              updateFreeLine(idx, { case_qty: Math.max(0, parseInt(e.target.value, 10) || 0) })
                            }
                            className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Qty (Bottle)</label>
                          <input
                            type="number"
                            min={0}
                            value={line.bottle_qty}
                            onChange={(e) =>
                              updateFreeLine(idx, { bottle_qty: Math.max(0, parseInt(e.target.value, 10) || 0) })
                            }
                            className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Price (₹)</label>
                          <input
                            type="text"
                            readOnly
                            disabled
                            value={paiseToRupeesInput(FREE_BOTTLE_CHARGE_PAISE)}
                            title="Fixed ₹1.00 per bottle service charge"
                            className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-[#F4F6F8] px-2 text-xs font-mono tabular-nums text-[#667085] cursor-not-allowed"
                          />
                        </div>
                      </div>

                      {prod && chk && (
                        <div className="text-xs">
                          <span className={!chk.ok ? 'font-semibold text-[#B42318]' : 'text-[#667085]'}>
                            Post-sale stock: {formatStockQty(chk.remainingBottles, prod.bottles_per_case)}
                            {!chk.ok ? ' (Insufficient stock!)' : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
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
            <div className="flex justify-between text-[#3D4A63]">
              <span>Free Bottle Charge</span>
              <span className="font-mono tabular-nums">{formatINR(freeBottleChargePaise)}</span>
            </div>
            {settings?.delivery_policy === 'CUSTOMER_CHARGE' && deliveryPaise > 0 && (
              <div className="flex justify-between text-[#3D4A63]">
                <span>Delivery Charge</span>
                <span className="font-mono tabular-nums">{formatINR(deliveryPaise)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-[#D9DEE7] pt-2 text-sm font-semibold text-[#172033]">
              <span>Invoice Net Total</span>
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
        title="Confirm Load"
        description={`This will load ${totalOutflowSummary} total bottles onto the vehicle for ${selectedCustomerLabel}.`}
        confirmLabel={submitting ? 'Loading…' : 'Confirm & Load'}
        disabled={submitting}
        onConfirm={handleConfirmSale}
        onCancel={() => setConfirmOpen(false)}
      />

      {/* Confirm Loaded Invoice Modal */}
      {confirmModalSale && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Invoice"
        >
          <div
            className="fixed inset-0 bg-[#172033]/40"
            onClick={() => {
              if (!confirmingInvoice) setConfirmModalSale(null);
            }}
          />
          <form
            onSubmit={handleConfirmLoadedInvoiceSubmit}
            className="relative z-10 flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#D9DEE7] bg-white shadow-xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#D9DEE7] px-6 py-4">
              <div>
                <h2 className="text-lg font-semibold text-[#172033]">
                  {confirmIsUpdateMode ? 'Update Returns & Invoice' : 'Confirm Invoice'}
                </h2>
                <p className="mt-0.5 text-xs text-[#667085]">
                  {confirmModalSale.invoice_no} · {confirmModalSale.customer_name_snapshot} ·{' '}
                  {formatDateShort(confirmModalSale.sale_date)}
                </p>
              </div>
              <button
                type="button"
                disabled={confirmingInvoice}
                onClick={() => setConfirmModalSale(null)}
                aria-label="Close modal"
                className="rounded-lg p-2 text-[#667085] hover:bg-[#F4F6F8] hover:text-[#172033]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {/* Section 1: Returned Products */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#3D4A63]">
                  1. Returned Products
                </h3>
                <div className="overflow-x-auto rounded-xl border border-[#D9DEE7]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8] font-semibold text-[#667085]">
                        <th className="px-3 py-2.5">Product Name</th>
                        <th className="px-3 py-2.5">Unit</th>
                        <th className="px-3 py-2.5">Return Qty</th>
                        <th className="px-3 py-2.5">Free Unit</th>
                        <th className="px-3 py-2.5">Free Qty</th>
                        <th className="px-3 py-2.5 text-right">Price (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D9DEE7]/70">
                      {confirmReturnLines.map((line) => (
                        <tr key={line.sale_item_id}>
                          <td className="px-3 py-2.5 font-medium text-[#172033]">
                            {line.product_name}
                          </td>
                          <td className="px-3 py-2.5 text-[#3D4A63] whitespace-nowrap">
                            {line.paid_unit === 'CASE' ? 'Case' : 'Bottle'}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={line.max_paid_qty}
                                  disabled={line.max_paid_bottles === 0}
                                  value={line.return_paid_qty}
                                  onChange={(e) =>
                                    updateConfirmReturnLine(line.sale_item_id, {
                                      return_paid_qty: parseInt(e.target.value, 10) || 0,
                                    })
                                  }
                                  className="h-9 w-16 rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums disabled:bg-[#F4F6F8] disabled:text-[#98A2B3]"
                                />
                                <span className="text-[11px] text-[#667085] whitespace-nowrap">
                                  / {line.max_paid_qty}
                                </span>
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] font-medium text-[#667085] whitespace-nowrap">
                                  + Bottles
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={Math.max(
                                    0,
                                    line.max_paid_bottles -
                                      line.return_paid_qty *
                                        (line.paid_unit === 'CASE' ? line.bottles_per_case : 1)
                                  )}
                                  disabled={line.max_paid_bottles === 0}
                                  aria-label={`Loose bottles returned for ${line.product_name}`}
                                  value={line.return_paid_bottles}
                                  onChange={(e) =>
                                    updateConfirmReturnLine(line.sale_item_id, {
                                      return_paid_bottles: parseInt(e.target.value, 10) || 0,
                                    })
                                  }
                                  className="h-9 w-16 rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums disabled:bg-[#F4F6F8] disabled:text-[#98A2B3]"
                                />
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-[#3D4A63] whitespace-nowrap">
                            {line.max_free_qty > 0
                              ? line.free_unit === 'CASE'
                                ? 'Case'
                                : 'Bottle'
                              : '—'}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={line.max_free_qty}
                                  disabled={line.max_free_bottles === 0}
                                  value={line.return_free_qty}
                                  onChange={(e) =>
                                    updateConfirmReturnLine(line.sale_item_id, {
                                      return_free_qty: parseInt(e.target.value, 10) || 0,
                                    })
                                  }
                                  className="h-9 w-16 rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums disabled:bg-[#F4F6F8] disabled:text-[#98A2B3]"
                                />
                                <span className="text-[11px] text-[#667085] whitespace-nowrap">
                                  / {line.max_free_qty}
                                </span>
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] font-medium text-[#667085] whitespace-nowrap">
                                  + Bottles
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={Math.max(
                                    0,
                                    line.max_free_bottles -
                                      line.return_free_qty *
                                        (line.free_unit === 'CASE' ? line.bottles_per_case : 1)
                                  )}
                                  disabled={line.max_free_bottles === 0}
                                  aria-label={`Loose free bottles returned for ${line.product_name}`}
                                  value={line.return_free_bottles}
                                  onChange={(e) =>
                                    updateConfirmReturnLine(line.sale_item_id, {
                                      return_free_bottles: parseInt(e.target.value, 10) || 0,
                                    })
                                  }
                                  className="h-9 w-16 rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-mono tabular-nums disabled:bg-[#F4F6F8] disabled:text-[#98A2B3]"
                                />
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#172033] whitespace-nowrap">
                            {formatINR(line.unit_price_paise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="flex items-center justify-between border-t border-[#D9DEE7] bg-[#F4F6F8]/70 px-4 py-2.5 text-xs">
                    <span className="font-semibold text-[#3D4A63]">Total Returned Value</span>
                    <span className="font-mono text-sm font-semibold text-[#B45309] tabular-nums">
                      {formatINR(confirmReturnedValuePaise)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Section 2: Payment Collection */}
              <div className="space-y-3 rounded-xl border border-[#D9DEE7] bg-white p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#3D4A63]">
                  2. Payment Collection
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => handleConfirmPayModeChange('CASH')}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      confirmPayMode === 'CASH'
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#D9DEE7] text-[#3D4A63] hover:bg-[#F4F6F8]'
                    }`}
                  >
                    <Banknote className="h-3.5 w-3.5" />
                    <span>Cash</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmPayModeChange('UPI')}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      confirmPayMode === 'UPI'
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#D9DEE7] text-[#3D4A63] hover:bg-[#F4F6F8]'
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    <span>UPI</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmPayModeChange('CASH_AND_UPI')}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      confirmPayMode === 'CASH_AND_UPI'
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#D9DEE7] text-[#3D4A63] hover:bg-[#F4F6F8]'
                    }`}
                  >
                    <span>Cash + UPI</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(confirmPayMode === 'CASH' || confirmPayMode === 'CASH_AND_UPI') && (
                    <div>
                      <label className="block text-[11px] font-medium text-[#667085] mb-1">
                        Cash Received (₹)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={confirmCashRupees}
                        onChange={(e) => {
                          setConfirmPayTouched(true);
                          setConfirmCashRupees(e.target.value);
                        }}
                        className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm font-mono tabular-nums"
                      />
                    </div>
                  )}
                  {(confirmPayMode === 'UPI' || confirmPayMode === 'CASH_AND_UPI') && (
                    <div>
                      <label className="block text-[11px] font-medium text-[#667085] mb-1">
                        UPI Received (₹)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={confirmUpiRupees}
                        onChange={(e) => {
                          setConfirmPayTouched(true);
                          setConfirmUpiRupees(e.target.value);
                        }}
                        className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm font-mono tabular-nums"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Section 3: Settlement Calculation */}
              <div className="space-y-3 rounded-xl border border-[#D9DEE7] bg-[#F4F6F8] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#3D4A63]">
                    3. Settlement Calculation
                  </h3>
                  {confirmIsBalanced ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-2.5 py-0.5 text-xs font-medium text-[#166534]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Balanced (Due = ₹0.00)</span>
                    </span>
                  ) : confirmIsOverCollected ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF3F2] px-2.5 py-0.5 text-xs font-medium text-[#B42318]">
                      <span>Collected amount exceeds net sold value</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-xs font-medium text-[#92400E]">
                      <span>Pending Due: {formatINR(confirmDueAmountPaise)}</span>
                    </span>
                  )}
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between text-[#3D4A63]">
                    <span>Load Amount</span>
                    <span className="font-mono tabular-nums">{formatINR(confirmLoadAmountPaise)}</span>
                  </div>
                  <div className="flex justify-between text-[#3D4A63]">
                    <span>Returned Value</span>
                    <span className="font-mono tabular-nums text-[#B45309]">
                      -{formatINR(confirmReturnedValuePaise)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#3D4A63]">
                    <span>Collected Amount</span>
                    <span className="font-mono tabular-nums text-[#166534]">
                      {formatINR(confirmCollectedAmountPaise)}
                    </span>
                  </div>
                </div>

                {confirmDueAmountPaise > 0 && (
                  <div className="space-y-2.5 rounded-xl border border-[#FDE68A] bg-white p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#172033]">Due</span>
                      <button
                        type="button"
                        onClick={addConfirmDueRow}
                        className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Customer</span>
                      </button>
                    </div>

                    <div className="overflow-x-auto rounded-lg border border-[#D9DEE7]">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8] font-semibold text-[#667085]">
                            <th className="px-2.5 py-2">Customer Name</th>
                            <th className="px-2.5 py-2">Customer Mobile Number</th>
                            <th className="px-2.5 py-2">Due Amount (₹)</th>
                            <th className="px-2 py-2 w-9" aria-label="Remove row" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#D9DEE7]/70">
                          {confirmDueRows.map((row) => (
                            <tr key={row.row_id}>
                              <td className="px-2 py-2">
                                <input
                                  type="text"
                                  value={row.customer_name}
                                  onChange={(e) =>
                                    updateConfirmDueRow(row.row_id, { customer_name: e.target.value })
                                  }
                                  placeholder="Customer / retailer name"
                                  className="h-9 w-full min-w-[140px] rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="tel"
                                  value={row.customer_phone}
                                  onChange={(e) =>
                                    updateConfirmDueRow(row.row_id, { customer_phone: e.target.value })
                                  }
                                  placeholder="Mobile number"
                                  className="h-9 w-full min-w-[120px] rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs font-mono"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  value={row.due_amount_rupees}
                                  onChange={(e) =>
                                    updateConfirmDueRow(row.row_id, { due_amount_rupees: e.target.value })
                                  }
                                  placeholder="0.00"
                                  className="h-9 w-full min-w-[100px] rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs font-mono tabular-nums"
                                />
                              </td>
                              <td className="px-2 py-2 text-right">
                                <button
                                  type="button"
                                  disabled={confirmDueRows.length <= 1}
                                  onClick={() => removeConfirmDueRow(row.row_id)}
                                  aria-label="Remove customer due row"
                                  className="rounded-md p-1.5 text-[#667085] hover:bg-[#FEF3F2] hover:text-[#B42318] disabled:opacity-30"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D9DEE7] bg-[#F4F6F8]/70 px-3 py-2 text-xs">
                        <span className="font-medium text-[#3D4A63]">Sum of Due Amounts Entered</span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            confirmDueSumMatches ? 'text-[#166534]' : 'text-[#B42318]'
                          }`}
                        >
                          {formatINR(confirmEnteredDueSumPaise)} / {formatINR(confirmDueAmountPaise)}
                        </span>
                      </div>
                    </div>

                    {!confirmDueSumMatches ? (
                      <div className="rounded-lg border border-[#FECACA] bg-[#FEF3F2] px-3 py-2 text-xs font-medium text-[#B42318]">
                        Sum of Due Amounts ({formatINR(confirmEnteredDueSumPaise)}) must equal the calculated Due Amount ({formatINR(confirmDueAmountPaise)}). Difference: {formatINR(Math.abs(confirmDueAmountPaise - confirmEnteredDueSumPaise))}.
                      </div>
                    ) : !confirmDueRowsHaveDetails ? (
                      <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E]">
                        Enter a Customer Name and positive Due Amount for every row above before confirming.
                      </div>
                    ) : null}
                  </div>
                )}

                <div className="space-y-1.5 border-t border-[#D9DEE7] pt-3 text-xs">
                  <div className="flex justify-between text-[#3D4A63]">
                    <span>Load Amount</span>
                    <span className="font-mono tabular-nums">{formatINR(confirmLoadAmountPaise)}</span>
                  </div>
                  <div className="flex justify-between text-[#3D4A63]">
                    <span>Returned Value</span>
                    <span className="font-mono tabular-nums">-{formatINR(confirmReturnedValuePaise)}</span>
                  </div>
                  <div className="flex justify-between text-[#3D4A63]">
                    <span>Due Amount</span>
                    <span
                      className={`font-mono font-semibold tabular-nums ${
                        confirmDueAmountPaise > 0 ? 'text-[#B42318]' : 'text-[#166534]'
                      }`}
                    >
                      {formatINR(confirmDueAmountPaise)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-[#D9DEE7] pt-2 text-sm font-semibold text-[#172033]">
                    <span>Total</span>
                    <span className="font-mono tabular-nums">{formatINR(confirmNetSoldPaise)}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-[#D9DEE7] bg-[#F4F6F8]/60 px-6 py-4">
              <button
                type="button"
                disabled={confirmingInvoice}
                onClick={() => setConfirmModalSale(null)}
                className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  confirmingInvoice ||
                  confirmIsOverCollected ||
                  !confirmDueValid
                }
                className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
              >
                {confirmingInvoice
                  ? confirmIsUpdateMode
                    ? 'Updating…'
                    : 'Confirming…'
                  : confirmIsUpdateMode
                    ? 'Update Invoice'
                    : 'Confirm Invoice'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Per-Customer Due Collection Modal */}
      {dueModalTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Update Due Collection"
        >
          <div
            className="fixed inset-0 bg-[#172033]/40"
            onClick={() => {
              if (!savingDueCollect) setDueModalTarget(null);
            }}
          />
          <form
            onSubmit={handleDueCollectionSubmit}
            className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-[#D9DEE7] bg-white shadow-xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#D9DEE7] px-6 py-4">
              <div>
                <h2 className="text-lg font-semibold text-[#172033]">Update Due Collection</h2>
                <p className="mt-0.5 text-xs text-[#667085]">
                  {dueModalTarget.sale.invoice_no} · {dueModalTarget.customerName}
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

      {/* Invoice Detail Modal (Read-Only Summary) */}
      <DetailDrawer
        open={!!viewing}
        title={viewing ? `Invoice ${viewing.invoice_no}` : ''}
        subtitle={
          viewing
            ? `${viewing.customer_name_snapshot}${viewing.customer_phone_snapshot ? ` (${viewing.customer_phone_snapshot})` : ''} · ${formatDateShort(viewing.sale_date)}`
            : ''
        }
        onClose={() => setViewing(null)}
        widthClass="max-w-xl"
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
        {viewing && viewingPaySummary && (() => {
          const returnedAmountPaise = Number(viewing.returned_amount_paise ?? 0);
          const totalLoadAmountPaise = Math.max(
            0,
            Number(viewing.total_revenue_paise ?? 0) + returnedAmountPaise
          );
          const collectedAmountPaise = viewingPaySummary.paid;
          const isLoadedPending = viewingPaySummary.status === 'LOADED';
          const dueAmountPaise = isLoadedPending ? 0 : viewingPaySummary.due;

          return (
            <div className="space-y-5">
              {/* 1. Header: Invoice #, Customer/Retailer, Date, Status Badges */}
              <div className="rounded-xl border border-[#D9DEE7] bg-[#F4F6F8]/60 p-4 space-y-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
                  <div>
                    <div className="text-[11px] text-[#667085]">Invoice #</div>
                    <div className="mt-0.5 font-mono font-semibold text-[#172033]">
                      {viewing.invoice_no}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#667085]">Customer / Retailer</div>
                    <div className="mt-0.5 font-medium text-[#172033]">
                      {viewing.customer_name_snapshot}
                      {viewing.customer_phone_snapshot && (
                        <span className="block font-mono text-[11px] font-normal text-[#667085]">
                          {viewing.customer_phone_snapshot}
                        </span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#667085]">Date</div>
                    <div className="mt-0.5 font-medium text-[#172033]">
                      {formatDateShort(viewing.sale_date)}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-[#D9DEE7]/70 pt-2.5">
                  <StatusTag
                    status={
                      viewing.status === 'COMPLETED'
                        ? 'success'
                        : viewing.status === 'REPORTING_ONLY'
                          ? 'info'
                          : 'danger'
                    }
                    label={
                      viewing.status === 'COMPLETED'
                        ? 'Stock Deducted'
                        : viewing.status === 'REPORTING_ONLY'
                          ? 'Historical Reporting-Only'
                          : 'Cancelled'
                    }
                  />
                  <StatusTag
                    status={
                      viewingPaySummary.status === 'LOADED'
                        ? 'info'
                        : viewingPaySummary.status === 'PAID'
                          ? 'success'
                          : viewingPaySummary.status === 'PARTIAL'
                            ? 'warning'
                            : 'danger'
                    }
                    label={
                      viewingPaySummary.status === 'LOADED'
                        ? 'Vehicle Loaded'
                        : viewingPaySummary.status === 'PAID'
                          ? `Paid (${formatPaymentMethodLabel(viewingPaySummary.method)})`
                          : viewingPaySummary.status === 'PARTIAL'
                            ? 'Partial'
                            : 'Due'
                    }
                  />
                </div>
              </div>

              {/* 2. Products Table */}
              <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 font-semibold text-[#667085]">
                      <th className="px-3.5 py-2.5">Product Name</th>
                      <th className="px-3.5 py-2.5 text-right">Billed Qty (Paid + Free)</th>
                      <th className="px-3.5 py-2.5 text-right">Net Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D9DEE7]/60">
                    {(viewing.items ?? []).map((item) => {
                      const returnedBtl = Number(item.returned_bottles ?? 0);
                      const returnedAmt = Number(item.returned_amount_paise ?? 0);
                      const bpc = Math.max(1, item.bottles_per_case ?? 24);
                      const freeBottles =
                        Number(item.free_bottles ?? 0) > 0
                          ? Number(item.free_bottles)
                          : Number(item.free_qty ?? 0) > 0
                            ? item.free_unit === 'CASE'
                              ? Number(item.free_qty) * bpc
                              : Number(item.free_qty)
                            : 0;
                      const freeChargeAmt = freeBottles * FREE_BOTTLE_CHARGE_PAISE;
                      const netLineAmt = Math.max(0, item.line_revenue_paise + freeChargeAmt);
                      const paidUnitLabel =
                        item.paid_unit === 'CASE'
                          ? item.paid_qty === 1
                            ? 'Case'
                            : 'Cases'
                          : item.paid_qty === 1
                            ? 'Bottle'
                            : 'Bottles';
                      const freeUnitLabel =
                        item.free_unit === 'CASE'
                          ? item.free_qty === 1
                            ? 'Case'
                            : 'Cases'
                          : item.free_qty === 1
                            ? 'Bottle'
                            : 'Bottles';

                      return (
                        <tr key={item.id}>
                          <td className="px-3.5 py-2.5">
                            <div className="font-medium text-[#172033]">{item.product_name}</div>
                            {returnedBtl > 0 && (
                              <div className="mt-0.5 text-[11px] text-[#B45309]">
                                Returned: {formatStockQty(returnedBtl, bpc)} (-{formatINR(returnedAmt)})
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-[#3D4A63] whitespace-nowrap">
                            <span>
                              {item.paid_qty} {paidUnitLabel}
                            </span>
                            {item.free_qty > 0 && (
                              <span className="text-[#667085]">
                                {' '}
                                + {item.free_qty} {freeUnitLabel} Free
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums text-[#172033] whitespace-nowrap">
                            {formatINR(netLineAmt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* 3. Summary (exact order: Total Load Amount, Total Returned Value, Collected Amount, Due Amount) */}
              <div className="rounded-xl border border-[#D9DEE7] bg-[#F4F6F8]/60 p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between text-[#3D4A63]">
                  <span>Total Load Amount</span>
                  <span className="font-mono font-semibold tabular-nums text-[#172033]">
                    {formatINR(totalLoadAmountPaise)}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[#3D4A63]">
                  <span>Total Returned Value</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      returnedAmountPaise > 0 ? 'text-[#B45309]' : 'text-[#667085]'
                    }`}
                  >
                    {returnedAmountPaise > 0 ? `-${formatINR(returnedAmountPaise)}` : formatINR(0)}
                  </span>
                </div>

                <div className="space-y-1 border-t border-[#D9DEE7]/70 pt-2.5">
                  <div className="flex items-center justify-between text-[#3D4A63]">
                    <span>Collected Amount</span>
                    <span className="font-mono font-semibold tabular-nums text-[#166534]">
                      {formatINR(collectedAmountPaise)}
                    </span>
                  </div>
                  <div className="flex items-center justify-end gap-3 font-mono text-[11px] text-[#667085] tabular-nums">
                    <span>Cash: {formatINR(viewingPaySummary.cash)}</span>
                    <span>·</span>
                    <span>UPI: {formatINR(viewingPaySummary.upi)}</span>
                  </div>
                </div>

                <div className="space-y-2 border-t border-[#D9DEE7] pt-2.5">
                  <div className="flex items-center justify-between text-sm font-semibold">
                    <span className="text-[#172033]">Due Amount</span>
                    {isLoadedPending ? (
                      <span className="font-mono text-xs font-medium text-[#1D4ED8]">
                        Pending Confirmation
                      </span>
                    ) : (
                      <span
                        className={`font-mono tabular-nums ${
                          dueAmountPaise > 0 ? 'text-[#B42318]' : 'text-[#166534]'
                        }`}
                      >
                        {formatINR(dueAmountPaise)}
                      </span>
                    )}
                  </div>

                  {viewing.due_entries && viewing.due_entries.length > 0 && (
                    <div className="rounded-lg border border-[#FDE68A] bg-white p-2.5 divide-y divide-[#FDE68A]/70">
                      {viewing.due_entries.map((d) => {
                        const rem = Math.max(0, d.due_amount_paise - d.paid_amount_paise);
                        return (
                          <div key={d.id} className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0 text-xs">
                            <div>
                              <div className="font-medium text-[#172033]">{d.customer_name}</div>
                              <div className="font-mono text-[11px] text-[#667085]">
                                {d.customer_phone || 'No mobile number'}
                                {d.status === 'PAID' && d.collected_date
                                  ? ` · Collected on ${formatDateShort(d.collected_date)}`
                                  : d.paid_amount_paise > 0
                                    ? ` · Paid ${formatINR(d.paid_amount_paise)}`
                                    : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 whitespace-nowrap">
                              <span className="font-mono font-semibold tabular-nums text-[#172033]">
                                {formatINR(rem > 0 ? rem : d.due_amount_paise)}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                  d.status === 'PAID'
                                    ? 'bg-[#F0FDF4] text-[#166534]'
                                    : d.status === 'PARTIAL'
                                      ? 'bg-[#FFFBEB] text-[#92400E]'
                                      : 'bg-[#FEF3F2] text-[#B42318]'
                                }`}
                              >
                                {d.status === 'PAID'
                                  ? 'Paid'
                                  : d.status === 'PARTIAL'
                                    ? 'Partial'
                                    : 'Unpaid'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* 4. Below Summary: Supplementary Read-Only Info */}
              {viewingReturns.length > 0 && (
                <div className="rounded-lg border border-[#D9DEE7] bg-white p-3 space-y-2">
                  <div className="text-xs font-semibold text-[#172033]">Returns Applied to This Invoice</div>
                  <div className="divide-y divide-[#D9DEE7]/60">
                    {viewingReturns.map((r) => (
                      <div key={r.id} className="flex items-center justify-between py-1.5 text-xs">
                        <div>
                          <span className="font-mono font-semibold text-[#172033]">{r.return_no}</span>
                          <span className="text-[#667085]">
                            {' '}
                            · {r.quantity} {r.unit} {r.product_name} ({r.condition === 'RESALABLE' ? 'Restocked' : 'Damaged'})
                          </span>
                        </div>
                        <div className="font-mono tabular-nums text-[#B45309] whitespace-nowrap">
                          -{formatINR(r.refund_paise)} ({formatRefundMethodLabel(r.refund_method)})
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-lg bg-[#F4F6F8] p-3 text-xs space-y-1">
                {Number(viewing.free_bottle_charge_paise ?? 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[#667085]">Free Bottle Charge</span>
                    <span className="font-mono tabular-nums">{formatINR(Number(viewing.free_bottle_charge_paise ?? 0))}</span>
                  </div>
                )}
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
          );
        })()}
      </DetailDrawer>

      {/* Standalone Record Return Drawer (with optional Invoice link) */}
      <DetailDrawer
        open={returnOpen}
        title="Record Sales Return"
        subtitle="Resalable returns restore godown stock; linking an invoice also deducts the amount from Cash, UPI, or Due."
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
              onChange={(e) => {
                setRetCustomerId(e.target.value);
                setRetSaleId('');
              }}
              className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
            >
              <option value="">Walk-in</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.shop_name || c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Link to Invoice (Optional — auto-adjusts bill)</label>
            <select
              value={retSaleId}
              onChange={(e) => handleStandaloneSaleSelect(e.target.value)}
              className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
            >
              <option value="">Standalone Return (No Invoice Linked)</option>
              {eligibleInvoicesForReturn.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.invoice_no} · {s.customer_name_snapshot} · {formatINR(s.total_revenue_paise)} (
                  {formatPaymentMethodLabel(getSalePaymentSummary(s).method)})
                </option>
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
              <input
                type="number"
                min={1}
                value={retQty}
                onChange={(e) => {
                  setRetQty(e.target.value);
                  if (selectedStandaloneSale) {
                    const it = (selectedStandaloneSale.items ?? []).find((x) => x.product_id === retProductId);
                    const q = Math.max(0, parseInt(e.target.value, 10) || 0);
                    if (it && q > 0) setRetRefund(paiseToRupeesInput(suggestItemRefundPaise(it, q, retUnit)));
                  }
                }}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Unit *</label>
              <select
                value={retUnit}
                onChange={(e) => {
                  const u = e.target.value as UnitType;
                  setRetUnit(u);
                  if (selectedStandaloneSale) {
                    const it = (selectedStandaloneSale.items ?? []).find((x) => x.product_id === retProductId);
                    const q = Math.max(0, parseInt(retQty, 10) || 0);
                    if (it && q > 0) setRetRefund(paiseToRupeesInput(suggestItemRefundPaise(it, q, u)));
                  }
                }}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
              >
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
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Refund / Minus Amount (₹)</label>
              <input type="number" step="0.01" min={0} value={retRefund} onChange={(e) => setRetRefund(e.target.value)} className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono" />
            </div>
          </div>
          {retSaleId && (
            <div>
              <label className="block text-xs font-medium text-[#3D4A63] mb-1">Subtract Refund From</label>
              <select
                value={retRefundMethod}
                onChange={(e) => setRetRefundMethod(e.target.value as ReturnDeductMethod)}
                className="h-11 w-full rounded-lg border border-[#D9DEE7] bg-white px-3 text-sm"
              >
                <option value="AUTO">Auto (Due first, then Cash / UPI paid)</option>
                <option value="CASH">Minus from Cash Paid</option>
                <option value="UPI">Minus from UPI Paid</option>
                <option value="DUE_ADJUSTMENT">Minus from Unpaid / Due</option>
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-[#3D4A63] mb-1">Reason *</label>
            <input required value={retReason} onChange={(e) => setRetReason(e.target.value)} placeholder="e.g. Unopened stock returned by retailer" className="h-11 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm" />
          </div>
        </form>
      </DetailDrawer>
    </div>
  );
}
