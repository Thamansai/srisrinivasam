export type UnitType = 'CASE' | 'BOTTLE';

export type CostingPolicy = 'WEIGHTED_AVERAGE' | 'LAST_PURCHASE_COST';
export type DeliveryPolicy = 'CUSTOMER_CHARGE' | 'DISTRIBUTOR_EXPENSE' | 'DISABLED';
export type NegativeStockPolicy = 'BLOCK' | 'ALLOW_WITH_WARNING';
export type HistoricalSalesMode = 'REPORTING_ONLY' | 'AFFECT_STOCK';
export type CompanyFreeCostPolicy = 'ZERO_COST' | 'ALLOCATED';

export type PurchaseStatus = 'DRAFT' | 'RECEIVED' | 'CANCELLED';
export type SaleStatus = 'COMPLETED' | 'REPORTING_ONLY' | 'CANCELLED';
export type PaymentStatus = 'PAID' | 'PARTIAL' | 'UNPAID' | 'LOADED';
export type PaymentMethod = 'CASH' | 'UPI' | 'CASH_AND_UPI' | 'UNPAID' | 'LOADED';
export type RefundMethod = 'AUTO' | 'CASH' | 'UPI' | 'DUE_ADJUSTMENT' | 'NONE';
export type SchemeDirection = 'COMPANY_TO_DISTRIBUTOR' | 'DISTRIBUTOR_TO_CUSTOMER';
export type SchemeStatus = 'ACTIVE' | 'PAUSED' | 'EXPIRED';
export type ReturnCondition = 'RESALABLE' | 'DAMAGED';

export type StockMovementType =
  | 'OPENING_BALANCE'
  | 'PURCHASE_RECEIPT'
  | 'SALE'
  | 'CUSTOMER_FREE_ITEM'
  | 'COMPANY_FREE_RECEIPT'
  | 'SALES_RETURN'
  | 'DAMAGE'
  | 'ADJUSTMENT'
  | 'REVERSAL';

export type DestinationCategory =
  | 'PRODUCT_MASTER'
  | 'OPENING_STOCK'
  | 'PURCHASE_RECORDS'
  | 'SALES_RECORDS'
  | 'SCHEME_RECORDS'
  | 'EXPENSE_RECORDS'
  | 'STOCK_ADJUSTMENTS'
  | 'CUSTOMER_RECORDS'
  | 'SALES_RETURNS'
  | 'IGNORE';

export interface BusinessSettings {
  id: string;
  created_by?: string;
  business_name: string;
  currency_symbol: string;
  timezone: string;
  costing_policy: CostingPolicy;
  delivery_policy: DeliveryPolicy;
  negative_stock_policy: NegativeStockPolicy;
  historical_sales_mode: HistoricalSalesMode;
  company_free_cost_policy: CompanyFreeCostPolicy;
  created_at?: string;
  updated_at: string;
}

export interface Product {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  brand: string;
  category: string;
  unit_label: string;
  base_unit_label: string;
  bottles_per_case: number;
  purchase_price_paise: number;
  selling_price_paise: number;
  low_stock_threshold_cases: number;
  is_active: boolean | number;
  created_at: string;
  updated_at: string;
  current_bottles?: number;
  avg_cost_per_bottle_paise?: number;
  stock_value_paise?: number;
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  shop_name: string;
  phone: string;
  area: string;
  gst_number: string;
  notes: string;
  is_active: boolean | number;
  created_at: string;
  updated_at: string;
  total_sales_paise?: number;
  order_count?: number;
  free_bottles_received?: number;
  latest_load_date?: string | null;
  latest_load_cases_whole?: number;
  latest_load_loose_bottles?: number;
  latest_load_free_bottles?: number;
  latest_load_net_amount_paise?: number;
}

export interface PurchaseItem {
  id: string;
  purchase_id: string;
  product_id: string;
  product_name?: string;
  product_sku?: string;
  bottles_per_case?: number;
  quantity: number;
  unit: UnitType;
  normalized_bottles: number;
  unit_cost_paise: number;
  line_total_paise: number;
  received_bottles: number;
}

export interface Purchase {
  id: string;
  reference_no: string;
  supplier_name: string;
  purchase_date: string;
  status: PurchaseStatus;
  total_paise: number;
  notes: string;
  import_batch_id: string | null;
  created_at: string;
  received_at: string | null;
  items?: PurchaseItem[];
}

export interface SaleItem {
  id: string;
  sale_id: string;
  product_id: string;
  product_name?: string;
  product_sku?: string;
  bottles_per_case?: number;
  paid_qty: number;
  paid_unit: UnitType;
  paid_bottles: number;
  free_qty: number;
  free_unit: UnitType;
  free_bottles: number;
  unit_price_paise: number;
  discount_paise: number;
  line_revenue_paise: number;
  cost_snapshot_paise: number;
  returned_bottles?: number;
  returned_paid_bottles?: number;
  returned_free_bottles?: number;
  returned_amount_paise?: number;
  scheme_id: string | null;
}

export interface Sale {
  id: string;
  invoice_no: string;
  customer_id: string | null;
  customer_name_snapshot: string;
  customer_phone_snapshot?: string;
  sale_date: string;
  status: SaleStatus;
  subtotal_paise: number;
  discount_paise: number;
  delivery_amount_paise: number;
  free_bottle_charge_paise?: number;
  total_revenue_paise: number;
  cogs_paise: number;
  payment_status?: PaymentStatus;
  payment_method?: PaymentMethod;
  paid_cash_paise?: number;
  paid_upi_paise?: number;
  returned_amount_paise?: number;
  notes: string;
  import_batch_id: string | null;
  created_at: string;
  items?: SaleItem[];
  due_entries?: InvoiceDue[];
}

export interface InvoiceDue {
  id: string;
  sale_id: string;
  customer_name: string;
  customer_phone: string;
  due_amount_paise: number;
  paid_amount_paise: number;
  status: 'UNPAID' | 'PARTIAL' | 'PAID';
  collected_date?: string | null;
  notes: string;
  created_at: string;
}

export interface Scheme {
  id: string;
  name: string;
  direction: SchemeDirection;
  product_id: string;
  product_name?: string;
  buy_qty: number;
  buy_unit: UnitType;
  free_qty: number;
  free_unit: UnitType;
  free_product_id: string;
  free_product_name?: string;
  start_date: string;
  end_date: string;
  status: SchemeStatus;
  notes: string;
  created_at: string;
}

export interface SchemeFulfilment {
  id: string;
  scheme_id: string | null;
  scheme_name?: string;
  direction: SchemeDirection;
  party_name: string;
  product_id: string;
  product_name?: string;
  quantity: number;
  unit: UnitType;
  normalized_bottles: number;
  fulfilment_date: string;
  sale_id: string | null;
  cost_treatment: string;
  notes: string;
  import_batch_id: string | null;
  created_at: string;
}

export interface SalesReturn {
  id: string;
  return_no: string;
  sale_id: string | null;
  sale_item_id?: string | null;
  invoice_no?: string | null;
  customer_id: string | null;
  customer_name?: string;
  product_id: string;
  product_name?: string;
  quantity: number;
  unit: UnitType;
  normalized_bottles: number;
  condition: ReturnCondition;
  refund_paise: number;
  refund_method?: RefundMethod;
  return_date: string;
  reason: string;
  created_at: string;
}

export interface Expense {
  id: string;
  category: string;
  description: string;
  amount_paise: number;
  expense_date: string;
  reference_no: string;
  is_delivery_record: boolean | number;
  delivery_direction: 'EXPENSE' | 'COLLECTED' | 'NONE';
  import_batch_id: string | null;
  created_at: string;
}

export interface StockMovement {
  id: string;
  product_id: string;
  product_name?: string;
  product_sku?: string;
  bottles_per_case?: number;
  movement_type: StockMovementType;
  quantity_input: number;
  unit_input: UnitType;
  delta_bottles: number;
  unit_cost_paise: number;
  source_type: string;
  source_id: string | null;
  movement_date: string;
  actor: string;
  import_batch_id: string | null;
  reason: string;
  created_at: string;
}

export interface DashboardSummary {
  range: { from: string; to: string; label: string };
  kpis: {
    paidSalesRevenuePaise: number;
    cogsPaise: number;
    grossProfitPaise: number;
    stockValuePaise: number;
    totalStockBottles: number;
    totalStockCasesEquivalent: number;
    purchaseExpenditurePaise: number;
    businessExpensesPaise: number;
    deliveryCollectedPaise: number;
    deliveryExpensePaise: number;
    netProfitPaise: number;
    customerFreeBottles: number;
    companyFreeBottlesReceived: number;
    lowStockCount: number;
  };
  salesTrend: Array<{
    date: string;
    paidRevenuePaise: number;
    grossProfitPaise: number;
    purchasePaise: number;
    expensePaise: number;
  }>;
  productWiseSales: Array<{
    productId: string;
    sku: string;
    name: string;
    paidBottles: number;
    freeBottles: number;
    paidRevenuePaise: number;
    bottlesPerCase: number;
  }>;
  lowStockProducts: Product[];
  recentPurchases: Purchase[];
  recentSales: Sale[];
  reconciliation: {
    isBalanced: boolean;
    discrepancyCount: number;
  };
}

export interface ColumnMappingProposal {
  excelColumn: string;
  appField: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  reason: string;
  sampleValues: string[];
}

export type StockEffectMode = 'AFFECT_STOCK' | 'REPORTING_ONLY' | 'OPENING_BALANCE' | 'SYNC_EXACT' | 'NONE';

export interface SheetAnalysisResult {
  sheetName: string;
  rowCount: number;
  headerRowIndex: number;
  headers: string[];
  detectedCategory: DestinationCategory;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  explanation: string;
  suggestedStockMode: StockEffectMode;
  columnMappings: ColumnMappingProposal[];
  sampleRows: Record<string, unknown>[];
  matchedTemplateId: string | null;
  matchedTemplateName: string | null;
  warnings: string[];
}

export interface ExcelAnalysisResponse {
  analysisId: string;
  filename: string;
  fileHash: string;
  fileSizeBytes: number;
  alreadyImportedBatchId: string | null;
  alreadyImportedAt: string | null;
  sheets: SheetAnalysisResult[];
  aiModelUsed: string;
  aiError?: string;
}

export type ValidationRowStatus = 'VALID' | 'NEEDS_REVIEW' | 'DUPLICATE' | 'INVALID';

export interface ValidatedImportRow {
  rowKey: string;
  sheetName: string;
  rowNumber: number;
  destinationCategory: DestinationCategory;
  status: ValidationRowStatus;
  messages: string[];
  rawValues: Record<string, unknown>;
  mappedValues: Record<string, unknown>;
  matchedProductId?: string | null;
  matchedProductName?: string | null;
  suggestedProductId?: string | null;
  suggestedProductName?: string | null;
  matchedCustomerId?: string | null;
  matchedCustomerName?: string | null;
  computedDeltaBottles?: number;
  computedUnitPricePaise?: number;
  computedLineRevenuePaise?: number;
  computedCogsPaise?: number;
}

export interface ImportImpactSummary {
  productsToCreate: number;
  productsToUpdate: number;
  customersToCreate: number;
  stockMovementsToAdd: number;
  netStockDeltaBottles: number;
  addedStockValuePaise: number;
  purchasesToCreate: number;
  purchaseAmountPaise: number;
  salesToCreate: number;
  paidSalesRevenuePaise: number;
  deliveryChargesPaise: number;
  estimatedCogsPaise: number;
  estimatedGrossProfitPaise: number;
  estimatedNetProfitPaise: number;
  freeBottlesToIssue: number;
  companyFreeBottlesToReceive: number;
  expensesToCreate: number;
  expenseAmountPaise: number;
  returnsToCreate: number;
  historicalReportingOnlySales: number;
  currentDashboard?: {
    paidSalesRevenuePaise: number;
    cogsPaise: number;
    grossProfitPaise: number;
    businessExpensesPaise: number;
    netProfitPaise: number;
    stockValuePaise: number;
    totalStockBottles: number;
    customerFreeBottles: number;
    companyFreeBottlesReceived: number;
  };
}

export interface ExcelValidationResponse {
  analysisId: string;
  fileHash: string;
  counts: {
    total: number;
    valid: number;
    needsReview: number;
    duplicate: number;
    invalid: number;
  };
  impact: ImportImpactSummary;
  accountingNotes: string[];
  rows: ValidatedImportRow[];
  blockingIssues: string[];
}

export interface ImportBatch {
  id: string;
  filename: string;
  file_hash: string;
  file_size_bytes: number;
  mode: 'ASSISTED' | 'AUTO_APPROVED';
  status: 'ANALYSED' | 'IMPORTED' | 'PARTIAL' | 'REVERSED' | 'FAILED';
  sheet_count: number;
  total_rows: number;
  imported_rows: number;
  skipped_duplicates: number;
  rejected_rows: number;
  warning_rows: number;
  summary_json: string | Record<string, unknown>;
  template_id: string | null;
  actor: string;
  created_at: string;
  reversed_at: string | null;
}

export interface ImportTemplate {
  id: string;
  name: string;
  destination_category: DestinationCategory;
  headers_signature: string;
  mappings_json: string | Record<string, string>;
  stock_mode: string;
  auto_approved: boolean | number;
  created_at: string;
  last_used_at: string | null;
}
