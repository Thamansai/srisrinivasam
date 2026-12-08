import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Check,
  Edit3,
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

interface SaleLineDraft {
  brand: string;
  product_id: string;
  paid_qty: number;
  paid_unit: UnitType;
  free_qty: number;
  free_unit: UnitType;
  unit_price_rupees: string;
  discount_rupees: string;
  scheme_id: string | null;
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

function computePaidBreakdown(
  mode: PaymentMethod,
  totalPaise: number,
  cashInputRupees: string,
  upiInputRupees: string,
  autoFullSingleMode: boolean
): { cashPaise: number; upiPaise: number; duePaise: number } {
  const safeTotal = Math.max(0, totalPaise);
  if (mode === 'UNPAID') {
    return { cashPaise: 0, upiPaise: 0, duePaise: safeTotal };
  }
  if (mode === 'CASH') {
    const rawCash = autoFullSingleMode ? safeTotal : rupeesToPaise(cashInputRupees);
    const cashPaise = Math.min(safeTotal, Math.max(0, rawCash));
    return { cashPaise, upiPaise: 0, duePaise: Math.max(0, safeTotal - cashPaise) };
  }
  if (mode === 'UPI') {
    const rawUpi = autoFullSingleMode ? safeTotal : rupeesToPaise(upiInputRupees);
    const upiPaise = Math.min(safeTotal, Math.max(0, rawUpi));
    return { cashPaise: 0, upiPaise, duePaise: Math.max(0, safeTotal - upiPaise) };
  }
  const cashPaise = Math.min(safeTotal, Math.max(0, rupeesToPaise(cashInputRupees)));
  const upiPaise = Math.min(Math.max(0, safeTotal - cashPaise), Math.max(0, rupeesToPaise(upiInputRupees)));
  return { cashPaise, upiPaise, duePaise: Math.max(0, safeTotal - cashPaise - upiPaise) };
}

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

function previewReturnDeduction(
  sale: Sale,
  refundPaise: number,
  method: ReturnDeductMethod
): {
  newTotal: number;
  newCash: number;
  newUpi: number;
  newDue: number;
  cashDeducted: number;
  upiDeducted: number;
  dueReduced: number;
} {
  const oldTotal = Math.max(0, sale.total_revenue_paise);
  const applied = Math.min(oldTotal, Math.max(0, refundPaise));
  const oldCash = Math.max(0, sale.paid_cash_paise ?? 0);
  const oldUpi = Math.max(0, sale.paid_upi_paise ?? 0);
  const oldDue = Math.max(0, oldTotal - (oldCash + oldUpi));
  const newTotal = Math.max(0, oldTotal - applied);
  let newCash = oldCash;
  let newUpi = oldUpi;

  if (applied > 0) {
    if (method === 'CASH') {
      const fromCash = Math.min(newCash, applied);
      newCash -= fromCash;
      if (newCash + newUpi > newTotal) {
        newUpi = Math.max(0, newUpi - Math.min(newUpi, newCash + newUpi - newTotal));
      }
    } else if (method === 'UPI') {
      const fromUpi = Math.min(newUpi, applied);
      newUpi -= fromUpi;
      if (newCash + newUpi > newTotal) {
        newCash = Math.max(0, newCash - Math.min(newCash, newCash + newUpi - newTotal));
      }
    } else if (method === 'DUE_ADJUSTMENT') {
      if (newCash + newUpi > newTotal) {
        let over = newCash + newUpi - newTotal;
        const fromCash = Math.min(newCash, over);
        newCash -= fromCash;
        over -= fromCash;
        newUpi = Math.max(0, newUpi - Math.min(newUpi, over));
      }
    } else {
      if (oldDue < applied) {
        let excess = applied - oldDue;
        if (newCash >= newUpi) {
          const fromCash = Math.min(newCash, excess);
          newCash -= fromCash;
          excess -= fromCash;
          newUpi = Math.max(0, newUpi - Math.min(newUpi, excess));
        } else {
          const fromUpi = Math.min(newUpi, excess);
          newUpi -= fromUpi;
          excess -= fromUpi;
          newCash = Math.max(0, newCash - Math.min(newCash, excess));
        }
      }
    }
  }

  const newDue = Math.max(0, newTotal - (newCash + newUpi));
  return {
    newTotal,
    newCash,
    newUpi,
    newDue,
    cashDeducted: Math.max(0, oldCash - newCash),
    upiDeducted: Math.max(0, oldUpi - newUpi),
    dueReduced: Math.max(0, oldDue - newDue),
  };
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
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<SaleLineDraft[]>([]);
  const [payMode, setPayMode] = useState<PaymentMethod>('CASH');
  const [payAmountCustom, setPayAmountCustom] = useState(false);
  const [payCashRupees, setPayCashRupees] = useState('0');
  const [payUpiRupees, setPayUpiRupees] = useState('0');
  const [submitting, setSubmitting] = useState(false);

  // Invoice Detail Drawer: Edit Payment state
  const [editPayOpen, setEditPayOpen] = useState(false);
  const [editPayMode, setEditPayMode] = useState<PaymentMethod>('CASH');
  const [editCashRupees, setEditCashRupees] = useState('0');
  const [editUpiRupees, setEditUpiRupees] = useState('0');
  const [editPayAutoFull, setEditPayAutoFull] = useState(true);
  const [savingPayment, setSavingPayment] = useState(false);

  // Invoice Detail Drawer: Return Items on Invoice state
  const [invReturnOpen, setInvReturnOpen] = useState(false);
  const [invRetItemId, setInvRetItemId] = useState<string>('');
  const [invRetQty, setInvRetQty] = useState('1');
  const [invRetUnit, setInvRetUnit] = useState<UnitType>('CASE');
  const [invRetCondition, setInvRetCondition] = useState<'RESALABLE' | 'DAMAGED'>('RESALABLE');
  const [invRetRefundRupees, setInvRetRefundRupees] = useState('0');
  const [invRetMethod, setInvRetMethod] = useState<ReturnDeductMethod>('AUTO');
  const [invRetReason, setInvRetReason] = useState('Returned by shopkeeper to godown');
  const [savingInvReturn, setSavingInvReturn] = useState(false);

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
    setEditPayOpen(false);
    setInvReturnOpen(false);
    const summary = getSalePaymentSummary(sale);
    setEditPayMode(summary.method);
    setEditCashRupees(paiseToRupeesInput(summary.cash));
    setEditUpiRupees(paiseToRupeesInput(summary.upi));
    setEditPayAutoFull(false);
  };

  const startEditPayment = () => {
    if (!viewing) return;
    const summary = getSalePaymentSummary(viewing);
    setEditPayMode(summary.method);
    setEditCashRupees(paiseToRupeesInput(summary.cash));
    setEditUpiRupees(paiseToRupeesInput(summary.upi));
    setEditPayAutoFull(false);
    setEditPayOpen(true);
    setInvReturnOpen(false);
  };

  const openInvoiceReturnForm = (preferredItem?: SaleItem) => {
    if (!viewing) return;
    const returnableItems = (viewing.items ?? []).filter(
      (it) => it.paid_bottles + it.free_bottles - Number(it.returned_bottles ?? 0) > 0
    );
    const chosen = preferredItem ?? returnableItems[0] ?? viewing.items?.[0];
    if (!chosen) return;
    const bpc = Math.max(1, chosen.bottles_per_case ?? 24);
    const remBtls = Math.max(0, chosen.paid_bottles + chosen.free_bottles - Number(chosen.returned_bottles ?? 0));
    const defaultUnit: UnitType = remBtls >= bpc ? chosen.paid_unit : 'BOTTLE';
    const defaultQty = 1;
    const suggested = suggestItemRefundPaise(chosen, defaultQty, defaultUnit);
    const summary = getSalePaymentSummary(viewing);
    const defaultMethod: ReturnDeductMethod =
      summary.due >= suggested
        ? 'DUE_ADJUSTMENT'
        : summary.upi > 0 && summary.cash === 0
          ? 'UPI'
          : summary.cash > 0 && summary.upi === 0
            ? 'CASH'
            : 'AUTO';

    setInvRetItemId(chosen.id);
    setInvRetUnit(defaultUnit);
    setInvRetQty(String(defaultQty));
    setInvRetCondition('RESALABLE');
    setInvRetRefundRupees(paiseToRupeesInput(suggested));
    setInvRetMethod(defaultMethod);
    setInvRetReason('Returned to godown');
    setInvReturnOpen(true);
    setEditPayOpen(false);
  };

  const openNewSale = () => {
    setCustomerId(customers[0]?.id ?? '');
    setSaleDate(new Date().toISOString().slice(0, 10));
    setInvoiceNo('');
    setDeliveryRupees('0');
    setNotes('');
    setPayMode('CASH');
    setPayAmountCustom(false);
    setPayCashRupees('0');
    setPayUpiRupees('0');
    setLines(
      products.length > 0
        ? [
            {
              brand: '',
              product_id: '',
              paid_qty: 5,
              paid_unit: 'CASE',
              free_qty: 0,
              free_unit: 'BOTTLE',
              unit_price_rupees: '0',
              discount_rupees: '0',
              scheme_id: null,
            },
          ]
        : []
    );
    setCreateOpen(true);
  };

  const addLine = () => {
    if (products.length === 0) return;
    setLines([
      ...lines,
      {
        brand: '',
        product_id: '',
        paid_qty: 1,
        paid_unit: 'CASE',
        free_qty: 0,
        free_unit: 'BOTTLE',
        unit_price_rupees: '0',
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
        if (patch.brand !== undefined && patch.brand !== l.brand) {
          next.product_id = '';
          next.unit_price_rupees = '0';
          next.scheme_id = null;
        }
        if (patch.product_id !== undefined || patch.paid_unit !== undefined) {
          const prod = products.find((p) => p.id === next.product_id);
          if (prod) {
            const p =
              next.paid_unit === 'CASE'
                ? prod.selling_price_paise
                : Math.round(prod.selling_price_paise / Math.max(1, prod.bottles_per_case));
            next.unit_price_rupees = paiseToRupeesInput(p);
          } else if (patch.product_id !== undefined) {
            next.unit_price_rupees = '0';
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
  const freeBottleChargePaise = lines.reduce((acc, l) => {
    const freeQty = Math.max(0, l.free_qty);
    if (freeQty === 0) return acc;
    const prod = products.find((p) => p.id === l.product_id);
    const freeBottles =
      l.free_unit === 'CASE' ? (prod ? freeQty * prod.bottles_per_case : 0) : freeQty;
    return acc + freeBottles * FREE_BOTTLE_CHARGE_PAISE;
  }, 0);
  const deliveryPaise = settings?.delivery_policy === 'DISABLED' ? 0 : rupeesToPaise(deliveryRupees);
  const totalRevenuePaise =
    Math.max(0, subtotalPaise - totalDiscountPaise) +
    freeBottleChargePaise +
    (settings?.delivery_policy === 'CUSTOMER_CHARGE' ? deliveryPaise : 0);

  const createPayBreakdown = computePaidBreakdown(
    payMode,
    totalRevenuePaise,
    payCashRupees,
    payUpiRupees,
    !payAmountCustom && (payMode === 'CASH' || payMode === 'UPI')
  );

  const handleCreatePayModeChange = (nextMode: PaymentMethod) => {
    setPayMode(nextMode);
    if (nextMode === 'CASH') {
      setPayAmountCustom(false);
      setPayCashRupees(paiseToRupeesInput(totalRevenuePaise));
      setPayUpiRupees('0');
    } else if (nextMode === 'UPI') {
      setPayAmountCustom(false);
      setPayCashRupees('0');
      setPayUpiRupees(paiseToRupeesInput(totalRevenuePaise));
    } else if (nextMode === 'UNPAID') {
      setPayAmountCustom(false);
      setPayCashRupees('0');
      setPayUpiRupees('0');
    } else {
      setPayAmountCustom(true);
      const half = Math.round(totalRevenuePaise / 2);
      setPayCashRupees(paiseToRupeesInput(half));
      setPayUpiRupees(paiseToRupeesInput(Math.max(0, totalRevenuePaise - half)));
    }
  };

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
        free_bottle_charge_paise: freeBottleChargePaise,
        payment_method: payMode,
        paid_cash_paise: createPayBreakdown.cashPaise,
        paid_upi_paise: createPayBreakdown.upiPaise,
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
      onToast({
        type: 'success',
        message: `Recorded invoice ${created.invoice_no} (${formatINR(created.total_revenue_paise)} · ${formatPaymentMethodLabel(payMode)}).`,
      });
      setConfirmOpen(false);
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to record sale' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveInvoicePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewing) return;
    const breakdown = computePaidBreakdown(
      editPayMode,
      viewing.total_revenue_paise,
      editCashRupees,
      editUpiRupees,
      editPayAutoFull && (editPayMode === 'CASH' || editPayMode === 'UPI')
    );
    setSavingPayment(true);
    try {
      await databaseService.updateSalePayment({
        sale_id: viewing.id,
        payment_method: editPayMode,
        paid_cash_paise: breakdown.cashPaise,
        paid_upi_paise: breakdown.upiPaise,
      });
      onToast({ type: 'success', message: `Updated payment for invoice ${viewing.invoice_no}.` });
      setEditPayOpen(false);
      await loadData(viewing.id);
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to update payment' });
    } finally {
      setSavingPayment(false);
    }
  };

  const selectedInvItem = useMemo(
    () => (viewing?.items ?? []).find((it) => it.id === invRetItemId),
    [viewing, invRetItemId]
  );

  const invRetParsedQty = Math.max(1, parseInt(invRetQty, 10) || 1);
  const invRetRefundPaise = rupeesToPaise(invRetRefundRupees);
  const invReturnPreview = useMemo(
    () => (viewing ? previewReturnDeduction(viewing, invRetRefundPaise, invRetMethod) : null),
    [viewing, invRetRefundPaise, invRetMethod]
  );

  const handleInvItemOrQtyChange = (nextItemId: string, nextQtyStr: string, nextUnit: UnitType) => {
    setInvRetItemId(nextItemId);
    setInvRetQty(nextQtyStr);
    setInvRetUnit(nextUnit);
    const it = (viewing?.items ?? []).find((x) => x.id === nextItemId);
    const qtyNum = Math.max(0, parseInt(nextQtyStr, 10) || 0);
    if (it && qtyNum > 0) {
      setInvRetRefundRupees(paiseToRupeesInput(suggestItemRefundPaise(it, qtyNum, nextUnit)));
    }
  };

  const handleSubmitInvoiceReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewing || !selectedInvItem) {
      onToast({ type: 'error', message: 'Select an invoice item to return.' });
      return;
    }
    const qty = Math.max(1, parseInt(invRetQty, 10) || 0);
    if (qty <= 0) {
      onToast({ type: 'error', message: 'Return quantity must be at least 1.' });
      return;
    }
    setSavingInvReturn(true);
    try {
      await databaseService.createSalesReturn({
        customer_id: viewing.customer_id,
        sale_id: viewing.id,
        sale_item_id: selectedInvItem.id,
        product_id: selectedInvItem.product_id,
        quantity: qty,
        unit: invRetUnit,
        condition: invRetCondition,
        refund_paise: invRetRefundPaise,
        refund_method: invRetMethod,
        reason: invRetReason.trim() || `Returned from invoice ${viewing.invoice_no}`,
      });
      onToast({
        type: 'success',
        message:
          invRetCondition === 'RESALABLE'
            ? `Returned ${qty} ${invRetUnit.toLowerCase()} to godown & updated invoice ${viewing.invoice_no}.`
            : `Logged damaged return & updated invoice ${viewing.invoice_no}.`,
      });
      setInvReturnOpen(false);
      await loadData(viewing.id);
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to process invoice return' });
    } finally {
      setSavingInvReturn(false);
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

  const totalOutflowSummary = stockCheck.reduce((acc, s) => acc + s.outflowBottles, 0);

  const viewingReturns = useMemo(
    () => (viewing ? returns.filter((r) => r.sale_id === viewing.id) : []),
    [viewing, returns]
  );

  const viewingPaySummary = viewing ? getSalePaymentSummary(viewing) : null;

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
                    <th className="px-4 py-3 text-right">Gross Profit</th>
                    <th className="px-4 py-3">Mode</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D9DEE7]/70">
                  {sales.map((s) => {
                    const pay = getSalePaymentSummary(s);
                    const retAmt = Number(s.returned_amount_paise ?? 0);
                    return (
                      <tr key={s.id} className="hover:bg-[#F4F6F8]/50">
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
                            onClick={() => openInvoiceDrawer(s)}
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
        subtitle="Record paid/free quantities and whether customer paid by Cash, UPI, Split, or Unpaid Credit."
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
              disabled={hasStockBlock || lines.length === 0 || lines.some((l) => !l.product_id)}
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
                const brandProducts = line.brand
                  ? products.filter((p) => extractProductBrand(p) === line.brand)
                  : [];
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
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <select
                        aria-label="Brand"
                        value={line.brand}
                        onChange={(e) => updateLine(idx, { brand: e.target.value })}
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
                          aria-label="Product"
                          value={line.product_id}
                          disabled={!line.brand}
                          onChange={(e) => updateLine(idx, { product_id: e.target.value })}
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
                          disabled={lines.length === 1}
                          onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                          className="p-2 text-[#667085] hover:text-[#B42318] disabled:opacity-30 shrink-0"
                          aria-label="Remove line"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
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

          {/* Payment Collection Mode */}
          <div className="rounded-xl border border-[#D9DEE7] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#172033]">Payment Collection</span>
              <span className="text-xs text-[#667085] font-mono tabular-nums">
                Invoice Total: {formatINR(totalRevenuePaise)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['CASH', 'UPI', 'CASH_AND_UPI', 'UNPAID'] as PaymentMethod[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => handleCreatePayModeChange(mode)}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                    payMode === mode
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#D9DEE7] bg-white text-[#3D4A63] hover:bg-[#F4F6F8]'
                  }`}
                >
                  {mode === 'CASH' && <Banknote className="h-3.5 w-3.5" />}
                  {mode === 'UPI' && <Smartphone className="h-3.5 w-3.5" />}
                  <span>
                    {mode === 'CASH'
                      ? 'Cash'
                      : mode === 'UPI'
                        ? 'UPI'
                        : mode === 'CASH_AND_UPI'
                          ? 'Cash + UPI'
                          : 'Unpaid / Due'}
                  </span>
                </button>
              ))}
            </div>

            {payMode === 'CASH' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] text-[#667085] mb-1">Cash Received (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={payAmountCustom ? payCashRupees : paiseToRupeesInput(totalRevenuePaise)}
                    onChange={(e) => {
                      setPayAmountCustom(true);
                      setPayCashRupees(e.target.value);
                    }}
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div className="flex items-end pb-2 text-xs text-[#667085] font-mono tabular-nums">
                  {createPayBreakdown.duePaise > 0
                    ? `Remaining Unpaid Due: ${formatINR(createPayBreakdown.duePaise)}`
                    : 'Settled in full via Cash'}
                </div>
              </div>
            )}

            {payMode === 'UPI' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] text-[#667085] mb-1">UPI Received (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={payAmountCustom ? payUpiRupees : paiseToRupeesInput(totalRevenuePaise)}
                    onChange={(e) => {
                      setPayAmountCustom(true);
                      setPayUpiRupees(e.target.value);
                    }}
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div className="flex items-end pb-2 text-xs text-[#667085] font-mono tabular-nums">
                  {createPayBreakdown.duePaise > 0
                    ? `Remaining Unpaid Due: ${formatINR(createPayBreakdown.duePaise)}`
                    : 'Settled in full via UPI'}
                </div>
              </div>
            )}

            {payMode === 'CASH_AND_UPI' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] text-[#667085] mb-1">Cash Paid (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={payCashRupees}
                    onChange={(e) => {
                      setPayAmountCustom(true);
                      setPayCashRupees(e.target.value);
                    }}
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#667085] mb-1">UPI Paid (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={payUpiRupees}
                    onChange={(e) => {
                      setPayAmountCustom(true);
                      setPayUpiRupees(e.target.value);
                    }}
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>
            )}

            {payMode === 'UNPAID' && (
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF3F2] px-3 py-2 text-xs text-[#B42318]">
                Customer has not paid yet. Full {formatINR(totalRevenuePaise)} will be recorded as Unpaid / Credit Due.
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
            <div className="flex justify-between text-[#3D4A63] font-mono tabular-nums">
              <span>Collected Now ({formatPaymentMethodLabel(payMode)})</span>
              <span>
                Cash {formatINR(createPayBreakdown.cashPaise)} · UPI {formatINR(createPayBreakdown.upiPaise)}
                {createPayBreakdown.duePaise > 0 ? ` · Due ${formatINR(createPayBreakdown.duePaise)}` : ''}
              </span>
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
        description={`This sale will record ${formatINR(totalRevenuePaise)} (${formatPaymentMethodLabel(payMode)}${createPayBreakdown.duePaise > 0 ? `, ${formatINR(createPayBreakdown.duePaise)} Due` : ''}) and remove ${totalOutflowSummary} total bottles from godown stock.`}
        confirmLabel={submitting ? 'Submitting…' : 'Confirm & Record Sale'}
        disabled={submitting}
        onConfirm={handleConfirmSale}
        onCancel={() => setConfirmOpen(false)}
      />

      {/* Invoice Detail Drawer (Focus Mode Target) */}
      <DetailDrawer
        open={!!viewing}
        title={viewing ? `Invoice ${viewing.invoice_no}` : ''}
        subtitle={viewing ? `${viewing.customer_name_snapshot} · ${formatDateShort(viewing.sale_date)}` : ''}
        onClose={() => setViewing(null)}
        widthClass="max-w-xl"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            {viewing && viewing.status !== 'CANCELLED' ? (
              <button
                type="button"
                onClick={() => openInvoiceReturnForm()}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-sm font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Return Stock to Godown</span>
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#172033] hover:bg-[#F4F6F8]"
            >
              <Printer className="h-4 w-4" />
              <span>Print Invoice</span>
            </button>
          </div>
        }
      >
        {viewing && viewingPaySummary && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D9DEE7] pb-3">
              <div className="flex items-center gap-2">
                <StatusTag
                  status={viewing.status === 'COMPLETED' ? 'success' : viewing.status === 'REPORTING_ONLY' ? 'info' : 'danger'}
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
                    viewingPaySummary.status === 'PAID'
                      ? 'success'
                      : viewingPaySummary.status === 'PARTIAL'
                        ? 'warning'
                        : 'danger'
                  }
                  label={
                    viewingPaySummary.status === 'PAID'
                      ? `Paid (${formatPaymentMethodLabel(viewingPaySummary.method)})`
                      : viewingPaySummary.status === 'PARTIAL'
                        ? 'Partially Paid'
                        : 'Unpaid / Credit'
                  }
                />
              </div>
              <span className="font-mono text-lg font-semibold text-[#172033] tabular-nums">
                {formatINR(viewing.total_revenue_paise)}
              </span>
            </div>

            {/* Payment & Return Adjustment Card */}
            <div className="rounded-xl border border-[#D9DEE7] bg-[#F4F6F8]/60 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#172033]">Payment Breakdown (Cash / UPI / Unpaid)</span>
                {viewing.status !== 'CANCELLED' && !editPayOpen && (
                  <button
                    type="button"
                    onClick={startEditPayment}
                    className="inline-flex items-center gap-1 rounded-md border border-[#D9DEE7] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                  >
                    <Edit3 className="h-3 w-3" />
                    <span>Update Payment</span>
                  </button>
                )}
              </div>

              {!editPayOpen ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 text-xs">
                  <div className="rounded-lg border border-[#D9DEE7] bg-white px-3 py-2">
                    <div className="text-[#667085]">Cash Paid</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#172033] tabular-nums">
                      {formatINR(viewingPaySummary.cash)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#D9DEE7] bg-white px-3 py-2">
                    <div className="text-[#667085]">UPI Paid</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#172033] tabular-nums">
                      {formatINR(viewingPaySummary.upi)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#D9DEE7] bg-white px-3 py-2 col-span-2 sm:col-span-1">
                    <div className="text-[#667085]">Balance Due</div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                        viewingPaySummary.due > 0 ? 'text-[#B42318]' : 'text-[#166534]'
                      }`}
                    >
                      {formatINR(viewingPaySummary.due)}
                    </div>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveInvoicePayment} className="space-y-3 rounded-lg border border-[#D9DEE7] bg-white p-3">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(['CASH', 'UPI', 'CASH_AND_UPI', 'UNPAID'] as PaymentMethod[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setEditPayMode(mode);
                          if (mode === 'CASH') {
                            setEditPayAutoFull(true);
                            setEditCashRupees(paiseToRupeesInput(viewing.total_revenue_paise));
                            setEditUpiRupees('0');
                          } else if (mode === 'UPI') {
                            setEditPayAutoFull(true);
                            setEditCashRupees('0');
                            setEditUpiRupees(paiseToRupeesInput(viewing.total_revenue_paise));
                          } else if (mode === 'UNPAID') {
                            setEditPayAutoFull(false);
                            setEditCashRupees('0');
                            setEditUpiRupees('0');
                          } else {
                            setEditPayAutoFull(false);
                          }
                        }}
                        className={`rounded-md border px-2 py-1.5 text-xs font-medium ${
                          editPayMode === mode
                            ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'border-[#D9DEE7] text-[#3D4A63] hover:bg-[#F4F6F8]'
                        }`}
                      >
                        {mode === 'CASH' ? 'Cash' : mode === 'UPI' ? 'UPI' : mode === 'CASH_AND_UPI' ? 'Cash + UPI' : 'Unpaid'}
                      </button>
                    ))}
                  </div>

                  {editPayMode !== 'UNPAID' && (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {(editPayMode === 'CASH' || editPayMode === 'CASH_AND_UPI') && (
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">Cash Paid (₹)</label>
                          <input
                            type="number"
                            step="0.01"
                            min={0}
                            value={editCashRupees}
                            onChange={(e) => {
                              setEditPayAutoFull(false);
                              setEditCashRupees(e.target.value);
                            }}
                            className="h-9 w-full rounded-lg border border-[#D9DEE7] px-2.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                      )}
                      {(editPayMode === 'UPI' || editPayMode === 'CASH_AND_UPI') && (
                        <div>
                          <label className="block text-[11px] text-[#667085] mb-1">UPI Paid (₹)</label>
                          <input
                            type="number"
                            step="0.01"
                            min={0}
                            value={editUpiRupees}
                            onChange={(e) => {
                              setEditPayAutoFull(false);
                              setEditUpiRupees(e.target.value);
                            }}
                            className="h-9 w-full rounded-lg border border-[#D9DEE7] px-2.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditPayOpen(false)}
                      className="h-8 rounded-md border border-[#D9DEE7] px-3 text-xs font-medium text-[#3D4A63]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingPayment}
                      className="inline-flex h-8 items-center gap-1 rounded-md bg-[#1D4ED8] px-3 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{savingPayment ? 'Saving…' : 'Save Payment'}</span>
                    </button>
                  </div>
                </form>
              )}

              {Number(viewing.returned_amount_paise ?? 0) > 0 && (
                <div className="flex items-center justify-between rounded-lg border border-[#FDE68A] bg-[#FEFCE8] px-3 py-1.5 text-xs text-[#92400E]">
                  <span>Total Returns Deducted from Invoice</span>
                  <span className="font-mono font-semibold tabular-nums">
                    -{formatINR(Number(viewing.returned_amount_paise ?? 0))}
                  </span>
                </div>
              )}
            </div>

            {/* Line Items Table */}
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D9DEE7] text-[#667085]">
                  <th className="py-2">Product</th>
                  <th className="py-2 text-right">Billed Qty</th>
                  <th className="py-2 text-right">Free</th>
                  <th className="py-2 text-right">Net Amount</th>
                  {viewing.status !== 'CANCELLED' && <th className="py-2 text-right">Return</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/60">
                {(viewing.items ?? []).map((item) => {
                  const returnedBtl = Number(item.returned_bottles ?? 0);
                  const returnedAmt = Number(item.returned_amount_paise ?? 0);
                  const bpc = Math.max(1, item.bottles_per_case ?? 24);
                  const totalIssuedBtl = item.paid_bottles + item.free_bottles;
                  const canReturnMore = totalIssuedBtl - returnedBtl > 0;
                  const netLineAmt = Math.max(0, item.line_revenue_paise - returnedAmt);

                  return (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-2">
                        <div className="font-medium text-[#172033]">{item.product_name}</div>
                        {returnedBtl > 0 && (
                          <div className="text-[11px] text-[#B45309]">
                            Returned: {formatStockQty(returnedBtl, bpc)} (-{formatINR(returnedAmt)})
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {item.paid_qty} {item.paid_unit}
                      </td>
                      <td className="py-2.5 text-right font-mono text-[#667085] tabular-nums whitespace-nowrap">
                        {item.free_qty > 0 ? `${item.free_qty} ${item.free_unit}` : '—'}
                      </td>
                      <td className="py-2.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {formatINR(netLineAmt)}
                      </td>
                      {viewing.status !== 'CANCELLED' && (
                        <td className="py-2.5 text-right whitespace-nowrap">
                          {canReturnMore ? (
                            <button
                              type="button"
                              onClick={() => openInvoiceReturnForm(item)}
                              className="inline-flex items-center gap-1 rounded border border-[#D9DEE7] px-2 py-1 text-[11px] font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Return</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#667085]">Returned</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Inline Invoice Return Form */}
            {invReturnOpen && viewing.status !== 'CANCELLED' && (
              <form
                onSubmit={handleSubmitInvoiceReturn}
                className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/60 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-[#172033]">Return Cases / Bottles to Godown</div>
                    <div className="text-[11px] text-[#667085]">
                      Updates invoice total, restores godown stock, and subtracts from Cash / UPI paid or Due.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInvReturnOpen(false)}
                    className="p-1 text-[#667085] hover:text-[#172033]"
                    aria-label="Close return panel"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#3D4A63] mb-1">Invoice Item *</label>
                  <select
                    value={invRetItemId}
                    onChange={(e) => handleInvItemOrQtyChange(e.target.value, invRetQty, invRetUnit)}
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs font-medium"
                  >
                    {(viewing.items ?? []).map((it) => {
                      const rem = Math.max(0, it.paid_bottles + it.free_bottles - Number(it.returned_bottles ?? 0));
                      return (
                        <option key={it.id} value={it.id} disabled={rem <= 0}>
                          {it.product_name} (Returnable: {formatStockQty(rem, Math.max(1, it.bottles_per_case ?? 24))})
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-[#3D4A63] mb-1">Return Qty *</label>
                    <input
                      type="number"
                      min={1}
                      value={invRetQty}
                      onChange={(e) => handleInvItemOrQtyChange(invRetItemId, e.target.value, invRetUnit)}
                      className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#3D4A63] mb-1">Unit *</label>
                    <select
                      value={invRetUnit}
                      onChange={(e) => handleInvItemOrQtyChange(invRetItemId, invRetQty, e.target.value as UnitType)}
                      className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs"
                    >
                      <option value="CASE">Case</option>
                      <option value="BOTTLE">Bottle</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#3D4A63] mb-1">Minus Amount (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={invRetRefundRupees}
                      onChange={(e) => setInvRetRefundRupees(e.target.value)}
                      className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium text-[#3D4A63] mb-1">Stock Condition *</label>
                    <select
                      value={invRetCondition}
                      onChange={(e) => setInvRetCondition(e.target.value as 'RESALABLE' | 'DAMAGED')}
                      className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs"
                    >
                      <option value="RESALABLE">Resalable (Add back to Godown Stock)</option>
                      <option value="DAMAGED">Damaged (Do Not Restock Godown)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#3D4A63] mb-1">Subtract Amount From</label>
                    <select
                      value={invRetMethod}
                      onChange={(e) => setInvRetMethod(e.target.value as ReturnDeductMethod)}
                      className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs"
                    >
                      <option value="AUTO">Auto (Due first, then Cash / UPI paid)</option>
                      <option value="CASH">Minus from Cash Paid</option>
                      <option value="UPI">Minus from UPI Paid</option>
                      <option value="DUE_ADJUSTMENT">Minus from Unpaid / Due</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#3D4A63] mb-1">Reason</label>
                  <input
                    value={invRetReason}
                    onChange={(e) => setInvRetReason(e.target.value)}
                    placeholder="e.g. 1 case returned to godown"
                    className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs"
                  />
                </div>

                {invReturnPreview && (
                  <div className="rounded-lg border border-[#D9DEE7] bg-white p-2.5 text-[11px] space-y-1 text-[#3D4A63] font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span>Godown Stock Impact</span>
                      <span className="font-semibold text-[#166534]">
                        {invRetCondition === 'RESALABLE'
                          ? `+${invRetParsedQty} ${invRetUnit} back to Godown`
                          : '0 (Damaged)'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Net Invoice Total</span>
                      <span>
                        {formatINR(viewing.total_revenue_paise)} → <strong>{formatINR(invReturnPreview.newTotal)}</strong>
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>After Minus Breakdown</span>
                      <span>
                        Cash {formatINR(invReturnPreview.newCash)} · UPI {formatINR(invReturnPreview.newUpi)} · Due{' '}
                        {formatINR(invReturnPreview.newDue)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setInvReturnOpen(false)}
                    className="h-9 rounded-lg border border-[#D9DEE7] bg-white px-3 text-xs font-medium text-[#3D4A63]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingInvReturn}
                    className="h-9 rounded-lg bg-[#1D4ED8] px-3.5 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
                  >
                    {savingInvReturn ? 'Updating Invoice…' : 'Confirm Return & Update Invoice'}
                  </button>
                </div>
              </form>
            )}

            {/* Linked Returns on this Invoice */}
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
        )}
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
