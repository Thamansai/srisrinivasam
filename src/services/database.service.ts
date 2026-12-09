import { requireSupabase } from '../lib/supabase.ts';
import type {
  BusinessSettings,
  Customer,
  DashboardSummary,
  Expense,
  ImportBatch,
  ImportTemplate,
  Product,
  Purchase,
  Sale,
  SalesReturn,
  Scheme,
  SchemeDirection,
  SchemeFulfilment,
  StockMovement,
  UnitType,
} from '../types/domain.ts';

function throwIfError(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

export const databaseService = {
  // --------------------------------------------------------------------------
  // Dashboard
  // --------------------------------------------------------------------------
  async getDashboardSummary(from: string, to: string, label: string): Promise<DashboardSummary> {
    const sb = requireSupabase();

    const [
      settingsRes,
      salesRes,
      purchasesRes,
      expensesRes,
      freeRes,
      productsRes,
      balancesRes,
      saleItemsRes,
      recentPurchasesRes,
      recentSalesRes,
      movementsSumRes,
    ] = await Promise.all([
      sb.rpc('ensure_user_settings'),
      sb
        .from('sales')
        .select('id, sale_date, status, total_revenue_paise, cogs_paise, delivery_amount_paise')
        .in('status', ['COMPLETED', 'REPORTING_ONLY'])
        .gte('sale_date', from)
        .lte('sale_date', to),
      sb
        .from('purchases')
        .select('id, purchase_date, status, total_paise')
        .eq('status', 'RECEIVED')
        .gte('purchase_date', from)
        .lte('purchase_date', to),
      sb
        .from('expenses')
        .select('id, expense_date, amount_paise, is_delivery_record, delivery_direction')
        .gte('expense_date', from)
        .lte('expense_date', to),
      sb
        .from('scheme_fulfilments')
        .select('direction, normalized_bottles')
        .gte('fulfilment_date', from)
        .lte('fulfilment_date', to),
      sb.from('products').select('*').eq('is_active', true).order('name'),
      sb.from('inventory_balances').select('*'),
      sb
        .from('sale_items')
        .select('product_id, paid_bottles, free_bottles, line_revenue_paise, returned_bottles, returned_amount_paise, sales!inner(status, sale_date)')
        .in('sales.status', ['COMPLETED', 'REPORTING_ONLY'])
        .gte('sales.sale_date', from)
        .lte('sales.sale_date', to),
      sb.from('purchases').select('*').order('purchase_date', { ascending: false }).order('created_at', { ascending: false }).limit(5),
      sb.from('sales').select('*').order('sale_date', { ascending: false }).order('created_at', { ascending: false }).limit(5),
      sb.from('stock_movements').select('product_id, delta_bottles'),
    ]);

    throwIfError(settingsRes.error);
    throwIfError(salesRes.error);
    throwIfError(purchasesRes.error);
    throwIfError(expensesRes.error);
    throwIfError(freeRes.error);
    throwIfError(productsRes.error);
    throwIfError(balancesRes.error);
    throwIfError(saleItemsRes.error);
    throwIfError(recentPurchasesRes.error);
    throwIfError(recentSalesRes.error);
    throwIfError(movementsSumRes.error);

    const settings = settingsRes.data as BusinessSettings;
    const sales = (salesRes.data ?? []) as Array<{
      id: string;
      sale_date: string;
      status: string;
      total_revenue_paise: number;
      cogs_paise: number;
      delivery_amount_paise: number;
    }>;
    const purchases = (purchasesRes.data ?? []) as Array<{
      id: string;
      purchase_date: string;
      status: string;
      total_paise: number;
    }>;
    const expenses = (expensesRes.data ?? []) as Array<{
      id: string;
      expense_date: string;
      amount_paise: number;
      is_delivery_record: boolean;
      delivery_direction: string;
    }>;
    const freeRows = (freeRes.data ?? []) as Array<{ direction: string; normalized_bottles: number }>;
    const rawProducts = (productsRes.data ?? []) as Product[];
    const balances = (balancesRes.data ?? []) as Array<{
      product_id: string;
      current_bottles: number;
      avg_cost_per_bottle_paise: number;
    }>;

    const balMap = new Map(balances.map((b) => [b.product_id, b]));
    let stockValuePaise = 0;
    let totalStockBottles = 0;
    let totalStockCasesEquivalent = 0;
    const lowStockProducts: Product[] = [];

    for (const p of rawProducts) {
      const bal = balMap.get(p.id);
      const bottles = bal?.current_bottles ?? 0;
      const avgCost = bal?.avg_cost_per_bottle_paise ?? 0;
      const val = bottles * avgCost;
      p.current_bottles = bottles;
      p.avg_cost_per_bottle_paise = avgCost;
      p.stock_value_paise = val;

      stockValuePaise += val;
      totalStockBottles += bottles;
      const casesEq = bottles / Math.max(1, p.bottles_per_case);
      totalStockCasesEquivalent += casesEq;
      if (casesEq <= p.low_stock_threshold_cases) {
        lowStockProducts.push(p);
      }
    }

    const paidSalesRevenuePaise = sales.reduce((s, r) => s + Number(r.total_revenue_paise || 0), 0);
    const cogsPaise = sales.reduce((s, r) => s + Number(r.cogs_paise || 0), 0);
    const deliveryCollectedPaise =
      settings.delivery_policy === 'CUSTOMER_CHARGE'
        ? sales.filter((s) => s.status === 'COMPLETED').reduce((a, r) => a + Number(r.delivery_amount_paise || 0), 0)
        : 0;
    const purchaseExpenditurePaise = purchases.reduce((s, r) => s + Number(r.total_paise || 0), 0);
    const businessExpensesPaise = expenses
      .filter((e) => e.delivery_direction !== 'COLLECTED')
      .reduce((s, r) => s + Number(r.amount_paise || 0), 0);
    const deliveryExpensePaise = expenses
      .filter((e) => e.is_delivery_record && e.delivery_direction === 'EXPENSE')
      .reduce((s, r) => s + Number(r.amount_paise || 0), 0);

    const customerFreeBottles = freeRows
      .filter((f) => f.direction === 'DISTRIBUTOR_TO_CUSTOMER')
      .reduce((s, r) => s + Number(r.normalized_bottles || 0), 0);
    const companyFreeBottlesReceived = freeRows
      .filter((f) => f.direction === 'COMPANY_TO_DISTRIBUTOR')
      .reduce((s, r) => s + Number(r.normalized_bottles || 0), 0);

    // Trend aggregation
    const trendMap = new Map<string, { paidRevenuePaise: number; grossProfitPaise: number; purchasePaise: number; expensePaise: number }>();
    const ensureDay = (d: string) => {
      if (!trendMap.has(d)) trendMap.set(d, { paidRevenuePaise: 0, grossProfitPaise: 0, purchasePaise: 0, expensePaise: 0 });
      return trendMap.get(d)!;
    };
    for (const s of sales) {
      const t = ensureDay(s.sale_date);
      t.paidRevenuePaise += Number(s.total_revenue_paise || 0);
      t.grossProfitPaise += Number(s.total_revenue_paise || 0) - Number(s.cogs_paise || 0);
    }
    for (const p of purchases) {
      ensureDay(p.purchase_date).purchasePaise += Number(p.total_paise || 0);
    }
    for (const e of expenses) {
      ensureDay(e.expense_date).expensePaise += Number(e.amount_paise || 0);
    }
    const salesTrend = Array.from(trendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, vals]) => ({ date, ...vals }));

    // Product-wise sales aggregation
    const prodMap = new Map(rawProducts.map((p) => [p.id, p]));
    const pWiseMap = new Map<
      string,
      { productId: string; sku: string; name: string; paidBottles: number; freeBottles: number; paidRevenuePaise: number; bottlesPerCase: number }
    >();
    for (const si of (saleItemsRes.data ?? []) as Array<{
      product_id: string;
      paid_bottles: number;
      free_bottles: number;
      line_revenue_paise: number;
      returned_bottles?: number;
      returned_amount_paise?: number;
    }>) {
      const prod = prodMap.get(si.product_id);
      if (!prod) continue;
      const cur = pWiseMap.get(si.product_id) ?? {
        productId: si.product_id,
        sku: prod.sku,
        name: prod.name,
        paidBottles: 0,
        freeBottles: 0,
        paidRevenuePaise: 0,
        bottlesPerCase: prod.bottles_per_case,
      };
      cur.paidBottles += Math.max(0, Number(si.paid_bottles || 0) - Number(si.returned_bottles || 0));
      cur.freeBottles += Number(si.free_bottles || 0);
      cur.paidRevenuePaise += Math.max(0, Number(si.line_revenue_paise || 0) - Number(si.returned_amount_paise || 0));
      pWiseMap.set(si.product_id, cur);
    }
    const productWiseSales = Array.from(pWiseMap.values()).sort((a, b) => b.paidRevenuePaise - a.paidRevenuePaise);

    // Stock reconciliation check
    const ledgerSums = new Map<string, number>();
    for (const mv of (movementsSumRes.data ?? []) as Array<{ product_id: string; delta_bottles: number }>) {
      ledgerSums.set(mv.product_id, (ledgerSums.get(mv.product_id) ?? 0) + Number(mv.delta_bottles || 0));
    }
    let discrepancyCount = 0;
    for (const p of rawProducts) {
      if ((p.current_bottles ?? 0) !== (ledgerSums.get(p.id) ?? 0)) {
        discrepancyCount++;
      }
    }

    const grossProfitPaise = paidSalesRevenuePaise - cogsPaise;
    const netProfitPaise = grossProfitPaise - businessExpensesPaise;

    return {
      range: { from, to, label },
      kpis: {
        paidSalesRevenuePaise,
        cogsPaise,
        grossProfitPaise,
        stockValuePaise,
        totalStockBottles,
        totalStockCasesEquivalent: Math.round(totalStockCasesEquivalent * 10) / 10,
        purchaseExpenditurePaise,
        businessExpensesPaise,
        deliveryCollectedPaise,
        deliveryExpensePaise,
        netProfitPaise,
        customerFreeBottles,
        companyFreeBottlesReceived,
        lowStockCount: lowStockProducts.length,
      },
      salesTrend,
      productWiseSales,
      lowStockProducts,
      recentPurchases: (recentPurchasesRes.data ?? []) as Purchase[],
      recentSales: (recentSalesRes.data ?? []) as Sale[],
      reconciliation: {
        isBalanced: discrepancyCount === 0,
        discrepancyCount,
      },
    };
  },

  // --------------------------------------------------------------------------
  // Products (CRUD)
  // --------------------------------------------------------------------------
  async listProducts(): Promise<Product[]> {
    const sb = requireSupabase();
    const [prodRes, balRes] = await Promise.all([
      sb.from('products').select('*').order('is_active', { ascending: false }).order('name'),
      sb.from('inventory_balances').select('*'),
    ]);
    throwIfError(prodRes.error);
    throwIfError(balRes.error);

    const balMap = new Map(
      ((balRes.data ?? []) as Array<{ product_id: string; current_bottles: number; avg_cost_per_bottle_paise: number }>).map((b) => [b.product_id, b])
    );

    return ((prodRes.data ?? []) as Product[]).map((p) => {
      const bal = balMap.get(p.id);
      const current_bottles = bal?.current_bottles ?? 0;
      const avg_cost_per_bottle_paise = bal?.avg_cost_per_bottle_paise ?? 0;
      return {
        ...p,
        current_bottles,
        avg_cost_per_bottle_paise,
        stock_value_paise: current_bottles * avg_cost_per_bottle_paise,
      };
    });
  },

  async createProduct(input: {
    sku: string;
    barcode?: string;
    name: string;
    brand?: string;
    category?: string;
    bottles_per_case: number;
    purchase_price_paise: number;
    selling_price_paise: number;
    low_stock_threshold_cases: number;
  }): Promise<Product> {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('products')
      .insert({
        sku: input.sku,
        barcode: input.barcode ?? '',
        name: input.name,
        brand: input.brand ?? '',
        category: input.category ?? 'Cool Drinks',
        bottles_per_case: input.bottles_per_case,
        purchase_price_paise: input.purchase_price_paise,
        selling_price_paise: input.selling_price_paise,
        low_stock_threshold_cases: input.low_stock_threshold_cases,
        is_active: true,
      })
      .select()
      .single();
    throwIfError(error);

    const created = data as Product;
    const costPerBtl = Math.round(input.purchase_price_paise / Math.max(1, input.bottles_per_case));
    await sb.from('inventory_balances').upsert({
      product_id: created.id,
      current_bottles: 0,
      avg_cost_per_bottle_paise: costPerBtl,
      last_cost_per_bottle_paise: costPerBtl,
    });
    return created;
  },

  async updateProduct(
    id: string,
    input: {
      sku: string;
      barcode?: string;
      name: string;
      brand?: string;
      category?: string;
      bottles_per_case: number;
      purchase_price_paise: number;
      selling_price_paise: number;
      low_stock_threshold_cases: number;
      is_active: boolean;
    }
  ): Promise<Product> {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('products')
      .update({
        sku: input.sku,
        barcode: input.barcode ?? '',
        name: input.name,
        brand: input.brand ?? '',
        category: input.category ?? 'Cool Drinks',
        bottles_per_case: input.bottles_per_case,
        purchase_price_paise: input.purchase_price_paise,
        selling_price_paise: input.selling_price_paise,
        low_stock_threshold_cases: input.low_stock_threshold_cases,
        is_active: input.is_active,
      })
      .eq('id', id)
      .select()
      .single();
    throwIfError(error);
    return data as Product;
  },

  async deleteProduct(id: string): Promise<void> {
    const sb = requireSupabase();
    const { error } = await sb.from('products').delete().eq('id', id);
    if (error) {
      // If referenced by transactions, deactivate instead of breaking ledger integrity
      const { error: deactErr } = await sb.from('products').update({ is_active: false }).eq('id', id);
      throwIfError(deactErr);
    }
  },

  // --------------------------------------------------------------------------
  // Godown Stock & Ledger Movements
  // --------------------------------------------------------------------------
  async listStockMovements(productId?: string): Promise<StockMovement[]> {
    const sb = requireSupabase();
    let q = sb
      .from('stock_movements')
      .select('*, products(name, sku, bottles_per_case)')
      .order('movement_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(300);
    if (productId) {
      q = q.eq('product_id', productId);
    }
    const { data, error } = await q;
    throwIfError(error);
    return ((data ?? []) as Array<StockMovement & { products?: { name: string; sku: string; bottles_per_case: number } }>).map((m) => ({
      ...m,
      product_name: m.products?.name,
      product_sku: m.products?.sku,
      bottles_per_case: m.products?.bottles_per_case,
    }));
  },

  async recordStockAdjustment(input: {
    product_id: string;
    direction: 'INBOUND' | 'OUTBOUND' | 'OPENING_BALANCE';
    quantity: number;
    unit: UnitType;
    movement_type?: string;
    movement_date: string;
    reason: string;
  }) {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('record_stock_adjustment', {
      p_product_id: input.product_id,
      p_direction: input.direction,
      p_quantity: input.quantity,
      p_unit: input.unit,
      p_movement_type: input.movement_type ?? null,
      p_movement_date: input.movement_date,
      p_reason: input.reason,
    });
    throwIfError(error);
    return data;
  },

  // --------------------------------------------------------------------------
  // Purchases
  // --------------------------------------------------------------------------
  async listPurchases(): Promise<Purchase[]> {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('purchases')
      .select('*, purchase_items(*, products(name, sku, bottles_per_case))')
      .order('purchase_date', { ascending: false })
      .order('created_at', { ascending: false });
    throwIfError(error);
    return ((data ?? []) as Array<Purchase & { purchase_items?: Array<Record<string, unknown>> }>).map((p) => ({
      ...p,
      items: (p.purchase_items ?? []).map((item) => {
        const prod = item.products as { name: string; sku: string; bottles_per_case: number } | undefined;
        return {
          ...(item as unknown as NonNullable<Purchase['items']>[number]),
          product_name: prod?.name,
          product_sku: prod?.sku,
          bottles_per_case: prod?.bottles_per_case,
        };
      }),
    }));
  },

  async createPurchase(input: {
    reference_no?: string;
    supplier_name: string;
    purchase_date: string;
    receive_immediately: boolean;
    notes?: string;
    items: Array<{ product_id: string; quantity: number; unit: UnitType; unit_cost_paise: number }>;
  }): Promise<Purchase> {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('record_purchase', {
      p_supplier_name: input.supplier_name,
      p_purchase_date: input.purchase_date,
      p_receive_immediately: input.receive_immediately,
      p_items: input.items,
      p_reference_no: input.reference_no ?? null,
      p_notes: input.notes ?? '',
    });
    throwIfError(error);
    return data as Purchase;
  },

  async receivePurchase(id: string): Promise<Purchase> {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('receive_purchase', { p_purchase_id: id });
    throwIfError(error);
    return data as Purchase;
  },

  async deleteDraftPurchase(id: string): Promise<void> {
    const sb = requireSupabase();
    const { error } = await sb.from('purchases').delete().eq('id', id).eq('status', 'DRAFT');
    throwIfError(error);
  },

  // --------------------------------------------------------------------------
  // Sales & Returns
  // --------------------------------------------------------------------------
  async listSales(): Promise<Sale[]> {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('sales')
      .select('*, sale_items(*, products(name, sku, bottles_per_case)), invoice_dues(*)')
      .order('sale_date', { ascending: false })
      .order('created_at', { ascending: false });
    throwIfError(error);
    return ((data ?? []) as Array<Sale & { sale_items?: Array<Record<string, unknown>>; invoice_dues?: Sale['due_entries'] }>).map((s) => ({
      ...s,
      items: (s.sale_items ?? []).map((item) => {
        const prod = item.products as { name: string; sku: string; bottles_per_case: number } | undefined;
        return {
          ...(item as unknown as NonNullable<Sale['items']>[number]),
          product_name: prod?.name,
          product_sku: prod?.sku,
          bottles_per_case: prod?.bottles_per_case,
        };
      }),
      due_entries: s.invoice_dues ?? [],
    }));
  },

  async createSale(input: {
    invoice_no?: string;
    customer_id: string | null;
    customer_name?: string;
    sale_date: string;
    reporting_only?: boolean;
    delivery_amount_paise?: number;
    free_bottle_charge_paise?: number;
    payment_method?: 'CASH' | 'UPI' | 'CASH_AND_UPI' | 'UNPAID' | 'LOADED';
    paid_cash_paise?: number | null;
    paid_upi_paise?: number | null;
    notes?: string;
    items: Array<{
      product_id: string;
      paid_qty: number;
      paid_unit: UnitType;
      free_qty: number;
      free_unit: UnitType;
      unit_price_paise: number;
      discount_paise: number;
      scheme_id?: string | null;
    }>;
  }): Promise<Sale> {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('record_sale', {
      p_customer_id: input.customer_id,
      p_customer_name: input.customer_name ?? '',
      p_sale_date: input.sale_date,
      p_items: input.items,
      p_invoice_no: input.invoice_no ?? null,
      p_reporting_only: Boolean(input.reporting_only),
      p_delivery_amount_paise: input.delivery_amount_paise ?? 0,
      p_notes: input.notes ?? '',
      p_payment_method: input.payment_method ?? 'CASH',
      p_paid_cash_paise: input.paid_cash_paise ?? null,
      p_paid_upi_paise: input.paid_upi_paise ?? null,
      p_free_bottle_charge_paise: input.free_bottle_charge_paise ?? 0,
    });
    throwIfError(error);
    return data as Sale;
  },

  async updateSalePayment(input: {
    sale_id: string;
    payment_method: 'CASH' | 'UPI' | 'CASH_AND_UPI' | 'UNPAID';
    paid_cash_paise?: number | null;
    paid_upi_paise?: number | null;
  }): Promise<Sale> {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('update_sale_payment', {
      p_sale_id: input.sale_id,
      p_payment_method: input.payment_method,
      p_paid_cash_paise: input.paid_cash_paise ?? null,
      p_paid_upi_paise: input.paid_upi_paise ?? null,
    });
    throwIfError(error);
    return data as Sale;
  },

  async confirmLoadedInvoice(input: {
    sale_id: string;
    return_items: Array<{
      sale_item_id: string;
      return_paid_qty: number;
      return_paid_bottles?: number;
      return_free_qty: number;
      return_free_bottles?: number;
    }>;
    payment_method: 'CASH' | 'UPI' | 'CASH_AND_UPI';
    paid_cash_paise: number;
    paid_upi_paise: number;
    due_entries?: Array<{
      customer_name: string;
      customer_phone: string;
      due_amount_paise: number;
    }>;
    customer_name?: string;
    customer_phone?: string;
  }): Promise<Sale> {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('confirm_loaded_invoice', {
      p_sale_id: input.sale_id,
      p_return_items: input.return_items,
      p_payment_method: input.payment_method,
      p_paid_cash_paise: input.paid_cash_paise,
      p_paid_upi_paise: input.paid_upi_paise,
      p_due_entries: input.due_entries ?? [],
      p_customer_name: input.customer_name ?? null,
      p_customer_phone: input.customer_phone ?? '',
    });
    throwIfError(error);
    return data as Sale;
  },

  async updateConfirmedInvoiceReturns(input: {
    sale_id: string;
    return_items: Array<{
      sale_item_id: string;
      return_paid_qty: number;
      return_paid_bottles?: number;
      return_free_qty: number;
      return_free_bottles?: number;
    }>;
    payment_method: 'CASH' | 'UPI' | 'CASH_AND_UPI';
    paid_cash_paise: number;
    paid_upi_paise: number;
    due_entries?: Array<{
      customer_name: string;
      customer_phone: string;
      due_amount_paise: number;
    }>;
  }): Promise<Sale> {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('update_confirmed_invoice_returns', {
      p_sale_id: input.sale_id,
      p_return_items: input.return_items,
      p_payment_method: input.payment_method,
      p_paid_cash_paise: input.paid_cash_paise,
      p_paid_upi_paise: input.paid_upi_paise,
      p_due_entries: input.due_entries ?? [],
    });
    throwIfError(error);
    return data as Sale;
  },

  async recordDueCollection(input: {
    sale_id: string;
    due_id?: string | null;
    collected_paise: number;
    collected_date: string;
  }): Promise<Sale> {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('record_due_collection', {
      p_sale_id: input.sale_id,
      p_due_id: input.due_id ?? null,
      p_collected_paise: input.collected_paise,
      p_collected_date: input.collected_date,
    });
    throwIfError(error);
    return data as Sale;
  },

  async listReturns(): Promise<SalesReturn[]> {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('returns')
      .select('*, products(name), customers(name, shop_name), sales(invoice_no)')
      .order('return_date', { ascending: false })
      .order('created_at', { ascending: false });
    throwIfError(error);
    return (
      (data ?? []) as Array<
        SalesReturn & {
          products?: { name: string };
          customers?: { name: string; shop_name: string };
          sales?: { invoice_no: string };
        }
      >
    ).map((r) => ({
      ...r,
      product_name: r.products?.name,
      customer_name: r.customers?.shop_name || r.customers?.name || 'Walk-in',
      invoice_no: r.sales?.invoice_no ?? null,
    }));
  },

  async createSalesReturn(input: {
    customer_id?: string | null;
    sale_id?: string | null;
    sale_item_id?: string | null;
    product_id: string;
    quantity: number;
    unit: UnitType;
    condition: 'RESALABLE' | 'DAMAGED';
    refund_paise: number;
    refund_method?: 'AUTO' | 'CASH' | 'UPI' | 'DUE_ADJUSTMENT';
    return_date?: string;
    reason: string;
  }) {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('record_sales_return', {
      p_product_id: input.product_id,
      p_quantity: input.quantity,
      p_unit: input.unit,
      p_condition: input.condition,
      p_refund_paise: input.refund_paise,
      p_return_date: input.return_date ?? new Date().toISOString().slice(0, 10),
      p_reason: input.reason,
      p_customer_id: input.customer_id ?? null,
      p_sale_id: input.sale_id ?? null,
      p_sale_item_id: input.sale_item_id ?? null,
      p_refund_method: input.refund_method ?? 'AUTO',
    });
    throwIfError(error);
    return data as SalesReturn;
  },

  // --------------------------------------------------------------------------
  // Schemes & Fulfilments
  // --------------------------------------------------------------------------
  async listSchemesAndFulfilments(): Promise<{ schemes: Scheme[]; fulfilments: SchemeFulfilment[] }> {
    const sb = requireSupabase();
    const [sRes, fRes] = await Promise.all([
      sb
        .from('schemes')
        .select('*, product:products!schemes_product_id_fkey(name), free_product:products!schemes_free_product_id_fkey(name)')
        .order('status')
        .order('created_at', { ascending: false }),
      sb
        .from('scheme_fulfilments')
        .select('*, products(name), schemes(name)')
        .order('fulfilment_date', { ascending: false }),
    ]);
    throwIfError(sRes.error);
    throwIfError(fRes.error);

    const schemes = ((sRes.data ?? []) as Array<Scheme & { product?: { name: string }; free_product?: { name: string } }>).map((s) => ({
      ...s,
      product_name: s.product?.name,
      free_product_name: s.free_product?.name,
    }));

    const fulfilments = ((fRes.data ?? []) as Array<SchemeFulfilment & { products?: { name: string }; schemes?: { name: string } }>).map((f) => ({
      ...f,
      product_name: f.products?.name,
      scheme_name: f.schemes?.name,
    }));

    return { schemes, fulfilments };
  },

  async createScheme(input: {
    name: string;
    direction: SchemeDirection;
    product_id: string;
    buy_qty: number;
    buy_unit: UnitType;
    free_qty: number;
    free_unit: UnitType;
    free_product_id?: string;
    start_date: string;
    end_date: string;
  }) {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('schemes')
      .insert({
        name: input.name,
        direction: input.direction,
        product_id: input.product_id,
        buy_qty: input.buy_qty,
        buy_unit: input.buy_unit,
        free_qty: input.free_qty,
        free_unit: input.free_unit,
        free_product_id: input.free_product_id ?? input.product_id,
        start_date: input.start_date,
        end_date: input.end_date,
        status: 'ACTIVE',
      })
      .select()
      .single();
    throwIfError(error);
    return data;
  },

  async updateSchemeStatus(id: string, status: 'ACTIVE' | 'PAUSED' | 'EXPIRED') {
    const sb = requireSupabase();
    const { data, error } = await sb.from('schemes').update({ status }).eq('id', id).select().single();
    throwIfError(error);
    return data;
  },

  async deleteScheme(id: string) {
    const sb = requireSupabase();
    const { error } = await sb.from('schemes').delete().eq('id', id);
    throwIfError(error);
  },

  async createSchemeFulfilment(input: {
    direction: SchemeDirection;
    party_name: string;
    product_id: string;
    quantity: number;
    unit: UnitType;
    fulfilment_date: string;
    notes?: string;
  }) {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('record_scheme_fulfilment', {
      p_direction: input.direction,
      p_party_name: input.party_name,
      p_product_id: input.product_id,
      p_quantity: input.quantity,
      p_unit: input.unit,
      p_fulfilment_date: input.fulfilment_date,
      p_notes: input.notes ?? '',
    });
    throwIfError(error);
    return data;
  },

  // --------------------------------------------------------------------------
  // Customers (CRUD)
  // --------------------------------------------------------------------------
  async listCustomers(): Promise<Customer[]> {
    const sb = requireSupabase();
    const [custRes, salesRes] = await Promise.all([
      sb.from('customers').select('*').order('is_active', { ascending: false }).order('shop_name').order('name'),
      sb
        .from('sales')
        .select(
          'customer_id, sale_date, created_at, total_revenue_paise, status, sale_items(paid_bottles, free_bottles, products(bottles_per_case))'
        )
        .neq('status', 'CANCELLED')
        .order('sale_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);
    throwIfError(custRes.error);
    throwIfError(salesRes.error);

    const stats = new Map<
      string,
      {
        total_sales_paise: number;
        order_count: number;
        free_bottles_received: number;
        latest_load_date: string | null;
        latest_load_cases_whole: number;
        latest_load_loose_bottles: number;
        latest_load_free_bottles: number;
        latest_load_net_amount_paise: number;
      }
    >();
    for (const s of (salesRes.data ?? []) as Array<{
      customer_id: string | null;
      sale_date: string;
      total_revenue_paise: number;
      sale_items?: Array<{
        paid_bottles: number;
        free_bottles: number;
        products?: { bottles_per_case: number } | null;
      }>;
    }>) {
      if (!s.customer_id) continue;
      const existing = stats.get(s.customer_id);
      const items = s.sale_items ?? [];
      const loadFreeBottles = items.reduce((a, i) => a + Number(i.free_bottles || 0), 0);

      if (!existing) {
        let casesWhole = 0;
        let looseBottles = 0;
        for (const item of items) {
          const bpc = Math.max(1, Number(item.products?.bottles_per_case ?? 24));
          const paidBtl = Math.max(0, Number(item.paid_bottles || 0));
          casesWhole += Math.floor(paidBtl / bpc);
          looseBottles += paidBtl % bpc;
        }
        stats.set(s.customer_id, {
          total_sales_paise: Number(s.total_revenue_paise || 0),
          order_count: 1,
          free_bottles_received: loadFreeBottles,
          latest_load_date: s.sale_date || null,
          latest_load_cases_whole: casesWhole,
          latest_load_loose_bottles: looseBottles,
          latest_load_free_bottles: loadFreeBottles,
          latest_load_net_amount_paise: Number(s.total_revenue_paise || 0),
        });
      } else {
        existing.total_sales_paise += Number(s.total_revenue_paise || 0);
        existing.order_count += 1;
        existing.free_bottles_received += loadFreeBottles;
      }
    }

    return ((custRes.data ?? []) as Customer[]).map((c) => ({
      ...c,
      ...(stats.get(c.id) ?? {
        total_sales_paise: 0,
        order_count: 0,
        free_bottles_received: 0,
        latest_load_date: null,
        latest_load_cases_whole: 0,
        latest_load_loose_bottles: 0,
        latest_load_free_bottles: 0,
        latest_load_net_amount_paise: 0,
      }),
    }));
  },

  async createCustomer(input: {
    code?: string;
    name: string;
    shop_name?: string;
    phone?: string;
    area?: string;
    gst_number?: string;
    notes?: string;
  }): Promise<Customer> {
    const sb = requireSupabase();
    const code = input.code?.trim() || `VEH-${Date.now().toString().slice(-5)}`;
    const { data, error } = await sb
      .from('customers')
      .insert({
        code,
        name: input.name,
        shop_name: input.shop_name ?? '',
        phone: input.phone ?? '',
        area: input.area ?? '',
        gst_number: input.gst_number ?? '',
        notes: input.notes ?? '',
        is_active: true,
      })
      .select()
      .single();
    throwIfError(error);
    return data as Customer;
  },

  async updateCustomer(
    id: string,
    input: {
      name: string;
      shop_name?: string;
      phone?: string;
      area?: string;
      gst_number?: string;
      notes?: string;
      is_active?: boolean;
    }
  ): Promise<Customer> {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('customers')
      .update({
        name: input.name,
        shop_name: input.shop_name ?? '',
        phone: input.phone ?? '',
        area: input.area ?? '',
        gst_number: input.gst_number ?? '',
        notes: input.notes ?? '',
        is_active: input.is_active ?? true,
      })
      .eq('id', id)
      .select()
      .single();
    throwIfError(error);
    return data as Customer;
  },

  async deleteCustomer(id: string): Promise<void> {
    const sb = requireSupabase();
    const { error } = await sb.from('customers').delete().eq('id', id);
    throwIfError(error);
  },

  // --------------------------------------------------------------------------
  // Expenses (CRUD)
  // --------------------------------------------------------------------------
  async listExpenses(): Promise<Expense[]> {
    const sb = requireSupabase();
    const { data, error } = await sb.from('expenses').select('*').order('expense_date', { ascending: false }).order('created_at', { ascending: false });
    throwIfError(error);
    return (data ?? []) as Expense[];
  },

  async createExpense(input: {
    category: string;
    description: string;
    amount_paise: number;
    expense_date: string;
    reference_no?: string;
    is_delivery_record?: boolean;
    delivery_direction?: 'EXPENSE' | 'COLLECTED' | 'NONE';
  }): Promise<Expense> {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('expenses')
      .insert({
        category: input.category,
        description: input.description,
        amount_paise: input.amount_paise,
        expense_date: input.expense_date,
        reference_no: input.reference_no ?? '',
        is_delivery_record: Boolean(input.is_delivery_record),
        delivery_direction: input.delivery_direction ?? 'NONE',
      })
      .select()
      .single();
    throwIfError(error);
    return data as Expense;
  },

  async deleteExpense(id: string): Promise<void> {
    const sb = requireSupabase();
    const { error } = await sb.from('expenses').delete().eq('id', id);
    throwIfError(error);
  },

  // --------------------------------------------------------------------------
  // Import History & Audit Logs
  // --------------------------------------------------------------------------
  async listImportsAndAudit(): Promise<{
    batches: ImportBatch[];
    auditLogs: Array<{
      id: string;
      actor: string;
      action: string;
      entity_type: string;
      entity_id: string | null;
      summary: string;
      created_at: string;
    }>;
  }> {
    const sb = requireSupabase();
    const [bRes, aRes] = await Promise.all([
      sb.from('excel_import_batches').select('*').order('created_at', { ascending: false }).limit(100),
      sb.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(150),
    ]);
    throwIfError(bRes.error);
    throwIfError(aRes.error);
    return {
      batches: (bRes.data ?? []) as ImportBatch[],
      auditLogs: (aRes.data ?? []) as Array<{
        id: string;
        actor: string;
        action: string;
        entity_type: string;
        entity_id: string | null;
        summary: string;
        created_at: string;
      }>,
    };
  },

  async getImportBatchDetail(id: string) {
    const sb = requireSupabase();
    const [bRes, rRes] = await Promise.all([
      sb.from('excel_import_batches').select('*').eq('id', id).single(),
      sb.from('excel_import_rows').select('*').eq('batch_id', id).order('row_number'),
    ]);
    throwIfError(bRes.error);
    throwIfError(rRes.error);
    return { batch: bRes.data as ImportBatch, rows: rRes.data ?? [] };
  },

  async reverseImportBatch(id: string) {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('reverse_import_batch', { p_batch_id: id });
    throwIfError(error);
    return data as ImportBatch;
  },

  // --------------------------------------------------------------------------
  // Settings & Templates
  // --------------------------------------------------------------------------
  async getSettingsAndTemplates(): Promise<{ settings: BusinessSettings; templates: ImportTemplate[] }> {
    const sb = requireSupabase();
    const [sRes, tRes] = await Promise.all([
      sb.rpc('ensure_user_settings'),
      sb.from('import_templates').select('*').order('created_at', { ascending: false }),
    ]);
    throwIfError(sRes.error);
    throwIfError(tRes.error);
    return {
      settings: sRes.data as BusinessSettings,
      templates: (tRes.data ?? []) as ImportTemplate[],
    };
  },

  async updateSettings(settings: BusinessSettings): Promise<BusinessSettings> {
    const sb = requireSupabase();
    const { data, error } = await sb
      .from('business_settings')
      .update({
        business_name: settings.business_name,
        costing_policy: settings.costing_policy,
        delivery_policy: settings.delivery_policy,
        negative_stock_policy: settings.negative_stock_policy,
        historical_sales_mode: settings.historical_sales_mode,
        company_free_cost_policy: settings.company_free_cost_policy,
      })
      .eq('id', settings.id)
      .select()
      .single();
    throwIfError(error);
    return data as BusinessSettings;
  },

  async deleteTemplate(id: string): Promise<void> {
    const sb = requireSupabase();
    const { error } = await sb.from('import_templates').delete().eq('id', id);
    throwIfError(error);
  },

  async seedDemoData(): Promise<number> {
    const sb = requireSupabase();
    const { data, error } = await sb.rpc('seed_distributor_demo_data');
    throwIfError(error);
    return Number(data ?? 0);
  },
};
