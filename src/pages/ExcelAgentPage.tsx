import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Plus,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { apiJson } from '../lib/api.ts';
import { databaseService } from '../services/database.service.ts';
import { formatDateTime, formatINR, formatNumber } from '../lib/format.ts';
import { ConfirmDialog, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type {
  DestinationCategory,
  ExcelAnalysisResponse,
  ExcelValidationResponse,
  ImportBatch,
  Product,
  StockEffectMode,
} from '../types/domain.ts';
import type { NavRoute } from './DashboardPage.tsx';

const DESTINATION_OPTIONS: Array<{ value: DestinationCategory; label: string; fields: string[] }> = [
  {
    value: 'PRODUCT_MASTER',
    label: 'Product Catalogue',
    fields: ['name', 'sku', 'barcode', 'brand', 'category', 'bottles_per_case', 'purchase_price', 'selling_price', 'low_stock_threshold_cases', 'opening_stock_cases'],
  },
  {
    value: 'OPENING_STOCK',
    label: 'Godown Stock (Opening / Physical)',
    fields: ['product_name', 'sku', 'quantity', 'unit', 'date', 'unit_cost', 'reason'],
  },
  {
    value: 'PURCHASE_RECORDS',
    label: 'Purchases / Receiving',
    fields: ['product_name', 'sku', 'quantity', 'unit', 'unit_cost', 'total_amount', 'supplier_name', 'reference_no', 'date', 'status'],
  },
  {
    value: 'SALES_RECORDS',
    label: 'Sales & Billing',
    fields: ['product_name', 'sku', 'paid_qty', 'paid_unit', 'free_qty', 'free_unit', 'unit_price', 'total_amount', 'discount', 'delivery_amount', 'customer_name', 'invoice_no', 'date', 'notes'],
  },
  {
    value: 'SCHEME_RECORDS',
    label: 'Schemes & Free Stock',
    fields: ['product_name', 'sku', 'quantity', 'unit', 'direction', 'party_name', 'date', 'notes'],
  },
  {
    value: 'EXPENSE_RECORDS',
    label: 'Expenses & Delivery',
    fields: ['category', 'amount', 'description', 'date', 'reference_no', 'is_delivery'],
  },
  {
    value: 'STOCK_ADJUSTMENTS',
    label: 'Godown Stock Adjustments',
    fields: ['product_name', 'sku', 'quantity', 'unit', 'direction', 'date', 'reason'],
  },
  {
    value: 'CUSTOMER_RECORDS',
    label: 'Customers / Retailers',
    fields: ['name', 'code', 'shop_name', 'phone', 'area', 'gst_number', 'notes'],
  },
  {
    value: 'SALES_RETURNS',
    label: 'Sales Returns',
    fields: ['product_name', 'sku', 'quantity', 'unit', 'condition', 'refund_amount', 'customer_name', 'return_no', 'date', 'reason'],
  },
  {
    value: 'IGNORE',
    label: 'Ignore Sheet',
    fields: [],
  },
];

interface SheetConfigState {
  sheetName: string;
  selected: boolean;
  destinationCategory: DestinationCategory;
  stockMode: StockEffectMode;
  mappings: Record<string, string>;
}

export function ExcelAgentPage({
  onToast,
  onNavigate,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
  onNavigate: (r: NavRoute) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5 | 7>(1);
  const [analyzing, setAnalyzing] = useState(false);
  const [validating, setValidating] = useState(false);
  const [committing, setCommitting] = useState(false);

  const [analysis, setAnalysis] = useState<ExcelAnalysisResponse | null>(null);
  const [sheetConfigs, setSheetConfigs] = useState<SheetConfigState[]>([]);
  const [resolutions, setResolutions] = useState<Record<string, { productId?: string; skip?: boolean }>>({});
  const [validation, setValidation] = useState<ExcelValidationResponse | null>(null);
  const [rowStatusFilter, setRowStatusFilter] = useState<'ALL' | 'VALID' | 'NEEDS_REVIEW' | 'DUPLICATE' | 'INVALID'>('ALL');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [committedBatch, setCommittedBatch] = useState<ImportBatch | null>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [recentBatches, setRecentBatches] = useState<ImportBatch[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [quickCreateRowKey, setQuickCreateRowKey] = useState<string | null>(null);
  const [quickName, setQuickName] = useState('');
  const [quickSku, setQuickSku] = useState('');
  const [quickBpc, setQuickBpc] = useState('24');
  const [quickPurchaseInr, setQuickPurchaseInr] = useState('0');
  const [quickSellingInr, setQuickSellingInr] = useState('0');
  const [quickCreating, setQuickCreating] = useState(false);

  const loadContext = async () => {
    try {
      const [pList, impData] = await Promise.all([
        databaseService.listProducts(),
        databaseService.listImportsAndAudit(),
      ]);
      setProducts(pList);
      setRecentBatches(impData.batches.slice(0, 5));
    } catch {
      // Ignore secondary context errors
    }
  };

  useEffect(() => {
    loadContext();
  }, []);

  const uploadWorkbookFile = async (file: File) => {
    setAnalyzing(true);
    setCommittedBatch(null);
    setValidation(null);
    setResolutions({});
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiJson<ExcelAnalysisResponse>('/api/excel/analyse', {
        method: 'POST',
        body: formData,
      });
      setAnalysis(res);
      setSheetConfigs(
        res.sheets.map((s) => {
          const mapObj: Record<string, string> = {};
          for (const cm of s.columnMappings) mapObj[cm.excelColumn] = cm.appField;
          return {
            sheetName: s.sheetName,
            selected: s.detectedCategory !== 'IGNORE',
            destinationCategory: s.detectedCategory,
            stockMode: s.suggestedStockMode,
            mappings: mapObj,
          };
        })
      );
      setStep(2);
      if (res.aiError) {
        onToast({ type: 'warning', message: `Workbook parsed, but AI suggestion returned a notice: ${res.aiError}` });
      }
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Workbook analysis failed' });
    } finally {
      setAnalyzing(false);
    }
  };

  const testWithSampleWorkbook = async (type: 'multi' | 'sales' | 'opening') => {
    setAnalyzing(true);
    try {
      const resp = await fetch(`/api/excel/sample/${type}`);
      const blob = await resp.blob();
      const fname =
        type === 'multi'
          ? 'Distributor_MultiSheet_Sample.xlsx'
          : type === 'sales'
            ? 'Sample_Sales_Register.xlsx'
            : 'Sample_Opening_Stock.xlsx';
      const file = new File([blob], fname, {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      await uploadWorkbookFile(file);
    } catch (err) {
      setAnalyzing(false);
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to load sample workbook' });
    }
  };

  const runValidation = async (nextResolutions = resolutions, targetStep: 4 | 5 = 4) => {
    if (!analysis) return;
    setValidating(true);
    try {
      const res = await apiJson<ExcelValidationResponse>('/api/excel/validate', {
        method: 'POST',
        body: JSON.stringify({
          analysisId: analysis.analysisId,
          sheetConfigs,
          resolutions: nextResolutions,
        }),
      });
      setValidation(res);
      setStep(targetStep);
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Validation failed' });
    } finally {
      setValidating(false);
    }
  };

  const handleCommit = async () => {
    if (!analysis) return;
    setCommitting(true);
    try {
      const batch = await apiJson<ImportBatch>('/api/excel/commit', {
        method: 'POST',
        body: JSON.stringify({
          analysisId: analysis.analysisId,
          sheetConfigs,
          resolutions,
          mode: 'ASSISTED',
          saveAsTemplateName: templateName.trim() || undefined,
          skipInvalidAndUnmatched: skipInvalid,
        }),
      });
      setCommittedBatch(batch);
      setConfirmOpen(false);
      setStep(7);
      onToast({ type: 'success', message: `Batch #${batch.id.slice(0, 8)} imported ${batch.imported_rows} records cleanly.` });
      await loadContext();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Commit failed' });
    } finally {
      setCommitting(false);
    }
  };

  const openQuickCreate = (row: ExcelValidationResponse['rows'][number]) => {
    const rawName = String(row.mappedValues.product_name ?? row.mappedValues.name ?? '').trim();
    const rawSku = String(row.mappedValues.sku ?? '').trim();
    const autoSku =
      rawSku ||
      `SKU-${rawName
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '')
        .slice(0, 6) || 'NEW'}-${row.rowNumber}`;
    setQuickCreateRowKey(row.rowKey);
    setQuickName(rawName);
    setQuickSku(autoSku);
    setQuickBpc('24');
    setQuickPurchaseInr(String(row.mappedValues.unit_cost ?? '0').replace(/[₹,\s]/g, '') || '0');
    setQuickSellingInr(String(row.mappedValues.unit_price ?? '0').replace(/[₹,\s]/g, '') || '0');
  };

  const handleQuickCreateSubmit = async () => {
    if (!quickCreateRowKey || !quickName.trim() || !quickSku.trim()) return;
    setQuickCreating(true);
    try {
      const created = await databaseService.createProduct({
        sku: quickSku.trim(),
        name: quickName.trim(),
        bottles_per_case: Math.max(1, Math.round(Number(quickBpc) || 24)),
        purchase_price_paise: Math.max(0, Math.round((Number(quickPurchaseInr) || 0) * 100)),
        selling_price_paise: Math.max(0, Math.round((Number(quickSellingInr) || 0) * 100)),
        low_stock_threshold_cases: 10,
      });
      const updatedProducts = await databaseService.listProducts();
      setProducts(updatedProducts);
      const nextResolutions = { ...resolutions, [quickCreateRowKey]: { productId: created.id } };
      setResolutions(nextResolutions);
      setQuickCreateRowKey(null);
      onToast({ type: 'success', message: `Created SKU "${created.name}" (${created.sku}) and linked to row.` });
      await runValidation(nextResolutions, 4);
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Quick create SKU failed' });
    } finally {
      setQuickCreating(false);
    }
  };

  const downloadValidationCsv = () => {
    if (!validation) return;
    const headers = ['Sheet', 'Row', 'Destination', 'Status', 'Messages', 'RawValues'];
    const csvLines = [
      headers.join(','),
      ...validation.rows.map((r) =>
        [
          JSON.stringify(r.sheetName),
          r.rowNumber,
          r.destinationCategory,
          r.status,
          JSON.stringify(r.messages.join(' | ')),
          JSON.stringify(JSON.stringify(r.rawValues)),
        ].join(',')
      ),
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Validation_Report_${analysis?.filename ?? 'workbook'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredValidationRows = useMemo(() => {
    if (!validation) return [];
    if (rowStatusFilter === 'ALL') return validation.rows;
    return validation.rows.filter((r) => r.status === rowStatusFilter);
  }, [validation, rowStatusFilter]);

  const stepsMeta = [
    { num: 1, label: 'Upload' },
    { num: 2, label: 'Analyse' },
    { num: 3, label: 'Map Columns' },
    { num: 4, label: 'Validate Rows' },
    { num: 5, label: 'Review Impact' },
    { num: 7, label: 'Result' },
  ] as const;

  const canCommit =
    validation !== null &&
    (validation.blockingIssues.length === 0 || (skipInvalid && validation.counts.valid > 0));

  return (
    <div>
      <PageHeader
        title="AI Excel Agent"
        description="Intelligent workbook classification and column mapping with deterministic validation, duplicate protection, and impact preview before commit."
        actions={
          <a
            href="/api/excel/sample/multi"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-sm font-medium text-[#172033] hover:bg-[#F4F6F8] whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            <span>Download Sample Workbook</span>
          </a>
        }
      />

      {/* Stepper */}
      <div className="mb-6 flex flex-wrap items-center gap-2 rounded-xl border border-[#D9DEE7] bg-white p-3">
        {stepsMeta.map((s, idx) => {
          const isCurrent = step === s.num;
          const isDone = step > s.num || (step === 7 && s.num < 7);
          const interactive = isDone && step !== 7;
          return (
            <React.Fragment key={s.num}>
              <button
                type="button"
                disabled={!interactive}
                onClick={() => {
                  if (interactive) setStep(s.num);
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  isCurrent
                    ? 'bg-[#1D4ED8] text-white'
                    : isDone
                      ? 'bg-[#F0FDF4] text-[#166534] hover:bg-[#DCFCE7]'
                      : 'text-[#667085]'
                }`}
              >
                <span className="font-mono">{idx + 1}.</span>
                <span>{s.label}</span>
              </button>
              {idx < stepsMeta.length - 1 && <ArrowRight className="h-3.5 w-3.5 text-[#D9DEE7]" />}
            </React.Fragment>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Main Workflow Pane */}
        <div className="lg:col-span-8 space-y-6">
          {/* Step 1: Upload */}
          {step === 1 && (
            <div className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-6">
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) uploadWorkbookFile(file);
                }}
                className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#D9DEE7] bg-[#F4F6F8]/50 px-6 py-12 text-center"
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#1D4ED8]">
                  <UploadCloud className="h-6 w-6" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-[#172033]">
                  {analyzing ? 'Analyzing workbook structure with AI…' : 'Drop an Excel or CSV workbook here'}
                </h2>
                <p className="mt-1 max-w-md text-xs text-[#667085]">
                  Supports .xlsx, .xls, and .csv up to 10 MB (10,000 rows per sheet). Workbook contents are parsed read-only; formulas and macros are never executed.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) uploadWorkbookFile(f);
                  }}
                />
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>{analyzing ? 'Analysing Workbook…' : 'Select Workbook File'}</span>
                </button>
              </div>

              <div className="border-t border-[#D9DEE7] pt-5">
                <h3 className="text-xs font-semibold text-[#3D4A63] mb-3">
                  Or test immediately with a sample distributor workbook:
                </h3>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => testWithSampleWorkbook('multi')}
                    className="h-9 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8]"
                  >
                    Test 6-Sheet Workbook (Products + Godown + Purchases + Sales + Schemes + Expenses)
                  </button>
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => testWithSampleWorkbook('sales')}
                    className="h-9 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8]"
                  >
                    Test Sales Register
                  </button>
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => testWithSampleWorkbook('opening')}
                    className="h-9 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8]"
                  >
                    Test Opening Stock
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Step 2: Sheet Analysis & Classification */}
          {step === 2 && analysis && (
            <div className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#D9DEE7] pb-4">
                <div>
                  <h2 className="text-lg font-semibold text-[#172033]">{analysis.filename}</h2>
                  <p className="text-xs text-[#667085] mt-0.5 font-mono">
                    SHA-256: {analysis.fileHash.slice(0, 16)}… · {analysis.sheets.length} sheet(s) · Classifier: {analysis.aiModelUsed}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs font-medium text-[#1D4ED8] hover:underline"
                >
                  Upload another file
                </button>
              </div>

              {analysis.alreadyImportedBatchId && (
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-xs text-[#92400E] flex items-start gap-2.5">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <strong>Duplicate Workbook Notice:</strong> This exact file was previously imported in Batch #{analysis.alreadyImportedBatchId.slice(0, 8)} on{' '}
                    {formatDateTime(analysis.alreadyImportedAt)}. Proceeding will automatically detect and skip already-imported rows.
                  </div>
                </div>
              )}

              <div className="space-y-4">
                {analysis.sheets.map((sheet, idx) => {
                  const cfg = sheetConfigs[idx];
                  if (!cfg) return null;
                  return (
                    <div key={sheet.sheetName} className="rounded-xl border border-[#D9DEE7] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={cfg.selected}
                            onChange={(e) =>
                              setSheetConfigs(sheetConfigs.map((c, i) => (i === idx ? { ...c, selected: e.target.checked } : c)))
                            }
                            className="h-4 w-4 rounded"
                          />
                          <span className="font-semibold text-sm text-[#172033]">{sheet.sheetName}</span>
                          <span className="text-xs text-[#667085]">· {sheet.rowCount} rows</span>
                        </label>
                        <StatusTag
                          status={sheet.confidence === 'HIGH' ? 'success' : sheet.confidence === 'MEDIUM' ? 'warning' : 'danger'}
                          label={`${sheet.confidence} Confidence`}
                        />
                      </div>

                      <p className="text-xs text-[#3D4A63]">{sheet.explanation}</p>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-[#667085] mb-1">Destination Module</label>
                          <select
                            value={cfg.destinationCategory}
                            onChange={(e) => {
                              const dest = e.target.value as DestinationCategory;
                              const defaultMode =
                                dest === 'OPENING_STOCK'
                                  ? 'OPENING_BALANCE'
                                  : dest === 'PURCHASE_RECORDS' || dest === 'SCHEME_RECORDS' || dest === 'STOCK_ADJUSTMENTS' || dest === 'SALES_RETURNS' || dest === 'SALES_RECORDS'
                                    ? 'AFFECT_STOCK'
                                    : 'NONE';
                              setSheetConfigs(
                                sheetConfigs.map((c, i) =>
                                  i === idx ? { ...c, destinationCategory: dest, selected: dest !== 'IGNORE', stockMode: defaultMode } : c
                                )
                              );
                            }}
                            className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs font-medium"
                          >
                            {DESTINATION_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        </div>

                        {(cfg.destinationCategory === 'SALES_RECORDS' ||
                          cfg.destinationCategory === 'PURCHASE_RECORDS' ||
                          cfg.destinationCategory === 'PRODUCT_MASTER' ||
                          cfg.destinationCategory === 'OPENING_STOCK' ||
                          cfg.destinationCategory === 'STOCK_ADJUSTMENTS') && (
                          <div>
                            <label className="block text-[11px] font-medium text-[#667085] mb-1">Stock Effect Mode</label>
                            <select
                              value={cfg.stockMode}
                              onChange={(e) =>
                                setSheetConfigs(
                                  sheetConfigs.map((c, i) =>
                                    i === idx ? { ...c, stockMode: e.target.value as StockEffectMode } : c
                                  )
                                )
                              }
                              className="h-10 w-full rounded-lg border border-[#D9DEE7] bg-white px-2.5 text-xs"
                            >
                              {cfg.destinationCategory === 'OPENING_STOCK' && (
                                <>
                                  <option value="OPENING_BALANCE">Add to Current Godown Stock (Opening / Intake)</option>
                                  <option value="SYNC_EXACT">Sync Physical Godown Count (Match Sheet Balance)</option>
                                </>
                              )}
                              {cfg.destinationCategory === 'STOCK_ADJUSTMENTS' && (
                                <>
                                  <option value="AFFECT_STOCK">Apply In/Out Quantity Adjustments</option>
                                  <option value="SYNC_EXACT">Sync Physical Godown Count (Match Sheet Balance)</option>
                                </>
                              )}
                              {cfg.destinationCategory === 'SALES_RECORDS' && (
                                <>
                                  <option value="AFFECT_STOCK">Deduct from Current Godown Stock</option>
                                  <option value="REPORTING_ONLY">Historical Sales (Reporting-Only · No Stock Change)</option>
                                </>
                              )}
                              {cfg.destinationCategory === 'PURCHASE_RECORDS' && (
                                <>
                                  <option value="AFFECT_STOCK">Received Goods (Add to Godown Stock)</option>
                                  <option value="NONE">Draft Purchases (Pending Receipt)</option>
                                </>
                              )}
                              {cfg.destinationCategory === 'PRODUCT_MASTER' && (
                                <>
                                  <option value="NONE">Catalogue Only (Do Not Change Stock)</option>
                                  <option value="OPENING_BALANCE">Create Catalogue + Opening Balance Stock</option>
                                </>
                              )}
                            </select>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="h-10 rounded-lg bg-[#1D4ED8] px-5 text-sm font-medium text-white hover:bg-[#2563EB]"
                >
                  Continue to Column Mapping
                </button>
              </div>
            </div>
          )}

          {/* Step 3: Column Mapping */}
          {step === 3 && analysis && (
            <div className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-[#172033]">Review Column Mappings</h2>
                <p className="text-xs text-[#667085] mt-0.5">Verify or adjust how each Excel column maps to application fields.</p>
              </div>

              {analysis.sheets.map((sheet, sIdx) => {
                const cfg = sheetConfigs[sIdx];
                if (!cfg || !cfg.selected || cfg.destinationCategory === 'IGNORE') return null;
                const destDef = DESTINATION_OPTIONS.find((d) => d.value === cfg.destinationCategory);
                const fieldOptions = destDef?.fields ?? [];

                return (
                  <div key={sheet.sheetName} className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-[#172033]">
                        {sheet.sheetName} <span className="font-normal text-[#667085]">→ {destDef?.label}</span>
                      </h3>
                    </div>
                    <div className="overflow-hidden rounded-lg border border-[#D9DEE7]">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8] text-[#667085]">
                            <th className="px-3 py-2.5">Excel Column</th>
                            <th className="px-3 py-2.5">Sample Values</th>
                            <th className="px-3 py-2.5">Application Field</th>
                            <th className="px-3 py-2.5">AI Guidance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#D9DEE7]/70">
                          {sheet.columnMappings.map((cm) => {
                            const currentVal = cfg.mappings[cm.excelColumn] ?? 'IGNORE';
                            return (
                              <tr key={cm.excelColumn}>
                                <td className="px-3 py-2.5 font-medium text-[#172033]">{cm.excelColumn}</td>
                                <td className="px-3 py-2.5 text-[#667085] max-w-[180px] truncate">
                                  {cm.sampleValues.join(', ') || '—'}
                                </td>
                                <td className="px-3 py-2.5">
                                  <select
                                    value={currentVal}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setSheetConfigs(
                                        sheetConfigs.map((c, i) =>
                                          i === sIdx ? { ...c, mappings: { ...c.mappings, [cm.excelColumn]: val } } : c
                                        )
                                      );
                                    }}
                                    className="h-9 w-full rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs font-medium"
                                  >
                                    <option value="IGNORE">Ignore column</option>
                                    {fieldOptions.map((f) => (
                                      <option key={f} value={f}>{f}</option>
                                    ))}
                                  </select>
                                </td>
                                <td className="px-3 py-2.5 text-[#667085]">{cm.reason}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63]"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={validating}
                  onClick={() => runValidation(resolutions, 4)}
                  className="h-10 rounded-lg bg-[#1D4ED8] px-5 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
                >
                  {validating ? 'Validating Rows…' : 'Validate Rows & Preview'}
                </button>
              </div>
            </div>
          )}

          {/* Step 4: Row Validation & Inline Resolution */}
          {step === 4 && validation && (
            <div className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-[#172033]">Row Validation Results</h2>
                  <p className="text-xs text-[#667085]">
                    Valid: {validation.counts.valid} · Needs Review: {validation.counts.needsReview} · Duplicates: {validation.counts.duplicate} · Invalid: {validation.counts.invalid}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={downloadValidationCsv}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D9DEE7] bg-white px-3 text-xs font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Error / Validation CSV</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1 rounded-lg border border-[#D9DEE7] bg-[#F4F6F8] p-1 w-fit">
                {(
                  [
                    ['ALL', `All (${validation.counts.total})`],
                    ['VALID', `Valid (${validation.counts.valid})`],
                    ['NEEDS_REVIEW', `Needs Review (${validation.counts.needsReview})`],
                    ['DUPLICATE', `Duplicates (${validation.counts.duplicate})`],
                    ['INVALID', `Invalid (${validation.counts.invalid})`],
                  ] as const
                ).map(([st, lbl]) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setRowStatusFilter(st)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      rowStatusFilter === st ? 'bg-white text-[#172033] shadow-sm' : 'text-[#3D4A63]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="overflow-x-auto rounded-lg border border-[#D9DEE7]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8] text-[#667085]">
                      <th className="px-3 py-2.5">Source</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Details & Resolution</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D9DEE7]/70">
                    {filteredValidationRows.slice(0, 100).map((row) => (
                      <tr key={row.rowKey}>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-medium text-[#172033]">{row.sheetName}</div>
                          <div className="text-[#667085]">Row {row.rowNumber} · {row.destinationCategory}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusTag
                            status={
                              row.status === 'VALID'
                                ? 'success'
                                : row.status === 'NEEDS_REVIEW'
                                  ? 'warning'
                                  : row.status === 'DUPLICATE'
                                    ? 'info'
                                    : 'danger'
                            }
                            label={row.status.replace('_', ' ')}
                          />
                        </td>
                        <td className="px-3 py-2.5 space-y-1.5">
                          <div className="text-[#3D4A63]">
                            {Object.entries(row.rawValues)
                              .slice(0, 5)
                              .map(([k, v]) => `${k}: ${String(v)}`)
                              .join(' · ')}
                          </div>
                          {(row.computedDeltaBottles !== undefined || row.computedLineRevenuePaise !== undefined) && row.status === 'VALID' && (
                            <div className="flex flex-wrap gap-2 text-[11px] font-mono text-[#1D4ED8] tabular-nums">
                              {row.computedLineRevenuePaise !== undefined && (
                                <span>Rev: {formatINR(row.computedLineRevenuePaise)}</span>
                              )}
                              {row.computedCogsPaise !== undefined && (
                                <span>COGS: {formatINR(row.computedCogsPaise)}</span>
                              )}
                              {row.computedDeltaBottles !== undefined && (
                                <span>Stock: {row.computedDeltaBottles >= 0 ? '+' : ''}{row.computedDeltaBottles} btl</span>
                              )}
                            </div>
                          )}
                          {row.messages.map((m, i) => (
                            <div
                              key={i}
                              className={
                                row.status === 'VALID' && !m.startsWith('Warning')
                                  ? 'text-[#166534]'
                                  : row.status === 'INVALID'
                                    ? 'text-[#B42318]'
                                    : 'text-[#92400E]'
                              }
                            >
                              {m}
                            </div>
                          ))}
                          {row.status === 'NEEDS_REVIEW' && (
                            <div className="space-y-2 pt-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <select
                                  value={resolutions[row.rowKey]?.productId ?? row.suggestedProductId ?? ''}
                                  onChange={(e) => {
                                    const pid = e.target.value;
                                    const next = { ...resolutions, [row.rowKey]: { productId: pid || undefined } };
                                    setResolutions(next);
                                    runValidation(next, 4);
                                  }}
                                  className="h-8 rounded-lg border border-[#D9DEE7] bg-white px-2 text-xs"
                                >
                                  <option value="">Select matching product…</option>
                                  {products.map((p) => (
                                    <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
                                  ))}
                                </select>
                                {row.suggestedProductId && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = { ...resolutions, [row.rowKey]: { productId: row.suggestedProductId! } };
                                      setResolutions(next);
                                      runValidation(next, 4);
                                    }}
                                    className="text-xs font-medium text-[#1D4ED8] hover:underline"
                                  >
                                    Accept "{row.suggestedProductName}"
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openQuickCreate(row)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1D4ED8]/30 bg-[#EFF6FF] px-2.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE]"
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>Quick Create SKU</span>
                                </button>
                              </div>

                              {quickCreateRowKey === row.rowKey && (
                                <div className="rounded-lg border border-[#D9DEE7] bg-[#F4F6F8] p-3 space-y-2.5">
                                  <div className="text-[11px] font-semibold text-[#172033]">
                                    Create Product SKU & Link Row
                                  </div>
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                                    <input
                                      value={quickName}
                                      onChange={(e) => setQuickName(e.target.value)}
                                      placeholder="Product Name"
                                      className="sm:col-span-2 h-8 rounded border border-[#D9DEE7] bg-white px-2 text-xs"
                                    />
                                    <input
                                      value={quickSku}
                                      onChange={(e) => setQuickSku(e.target.value)}
                                      placeholder="SKU Code"
                                      className="h-8 rounded border border-[#D9DEE7] bg-white px-2 text-xs"
                                    />
                                    <input
                                      type="number"
                                      min="1"
                                      value={quickBpc}
                                      onChange={(e) => setQuickBpc(e.target.value)}
                                      placeholder="Btl/Case"
                                      className="h-8 rounded border border-[#D9DEE7] bg-white px-2 text-xs"
                                    />
                                    <div className="flex gap-1">
                                      <input
                                        type="number"
                                        min="0"
                                        value={quickPurchaseInr}
                                        onChange={(e) => setQuickPurchaseInr(e.target.value)}
                                        placeholder="Buy ₹"
                                        title="Purchase Price INR / Case"
                                        className="w-1/2 h-8 rounded border border-[#D9DEE7] bg-white px-1.5 text-xs"
                                      />
                                      <input
                                        type="number"
                                        min="0"
                                        value={quickSellingInr}
                                        onChange={(e) => setQuickSellingInr(e.target.value)}
                                        placeholder="Sell ₹"
                                        title="Selling Price INR / Case"
                                        className="w-1/2 h-8 rounded border border-[#D9DEE7] bg-white px-1.5 text-xs"
                                      />
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={quickCreating || !quickName.trim() || !quickSku.trim()}
                                      onClick={handleQuickCreateSubmit}
                                      className="h-7 rounded bg-[#1D4ED8] px-3 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
                                    >
                                      {quickCreating ? 'Creating…' : 'Save & Link SKU'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setQuickCreateRowKey(null)}
                                      className="h-7 rounded border border-[#D9DEE7] bg-white px-2.5 text-xs text-[#3D4A63]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63]"
                >
                  Back to Mappings
                </button>
                <button
                  type="button"
                  onClick={() => setStep(5)}
                  className="h-10 rounded-lg bg-[#1D4ED8] px-5 text-sm font-medium text-white hover:bg-[#2563EB]"
                >
                  Review Import Impact
                </button>
              </div>
            </div>
          )}

          {/* Step 5: Import Impact Preview & Confirm */}
          {step === 5 && validation && analysis && (
            <div className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-[#172033]">Import Impact Preview</h2>
                <p className="text-xs text-[#667085]">Review exact database and godown stock changes before committing.</p>
              </div>

              {validation.blockingIssues.length > 0 && (
                <div className="rounded-xl border border-[#FECACA] bg-[#FEF3F2] p-4 space-y-2 text-xs text-[#B42318]">
                  <div className="font-semibold">Blocking Validation Issues:</div>
                  {validation.blockingIssues.map((iss, i) => (
                    <div key={i}>• {iss}</div>
                  ))}
                  {validation.counts.valid > 0 && (
                    <label className="flex items-center gap-2 pt-2 text-[#172033] font-medium">
                      <input
                        type="checkbox"
                        checked={skipInvalid}
                        onChange={(e) => setSkipInvalid(e.target.checked)}
                        className="h-4 w-4 rounded"
                      />
                      <span>Skip {validation.counts.needsReview + validation.counts.invalid} invalid/unmatched row(s) and import only the {validation.counts.valid} valid row(s)</span>
                    </label>
                  )}
                </div>
              )}

              {/* Dashboard Financial & Godown Stock Projection */}
              {validation.impact.currentDashboard && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#172033]">Dashboard Financial & Godown Stock Projection</h3>
                    <span className="text-[11px] text-[#667085]">Month-to-date Dashboard + This Workbook</span>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-[#D9DEE7]">
                    <table className="w-full text-left text-xs sm:text-sm">
                      <thead>
                        <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8] text-[#667085]">
                          <th className="px-4 py-2.5 font-medium">Dashboard Metric</th>
                          <th className="px-4 py-2.5 text-right font-medium">Current</th>
                          <th className="px-4 py-2.5 text-right font-medium">Workbook Delta</th>
                          <th className="px-4 py-2.5 text-right font-medium">Projected Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#D9DEE7]/70 font-mono tabular-nums">
                        <tr>
                          <td className="px-4 py-2.5 font-sans text-[#3D4A63]">Paid Sales Revenue</td>
                          <td className="px-4 py-2.5 text-right text-[#667085]">
                            {formatINR(validation.impact.currentDashboard.paidSalesRevenuePaise)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[#166534]">
                            +{formatINR(validation.impact.paidSalesRevenuePaise)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-[#172033]">
                            {formatINR(validation.impact.currentDashboard.paidSalesRevenuePaise + validation.impact.paidSalesRevenuePaise)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2.5 font-sans text-[#3D4A63]">COGS (Paid + Free Bottles)</td>
                          <td className="px-4 py-2.5 text-right text-[#667085]">
                            {formatINR(validation.impact.currentDashboard.cogsPaise)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[#92400E]">
                            +{formatINR(validation.impact.estimatedCogsPaise)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-[#172033]">
                            {formatINR(validation.impact.currentDashboard.cogsPaise + validation.impact.estimatedCogsPaise)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2.5 font-sans text-[#3D4A63]">Gross Profit</td>
                          <td className="px-4 py-2.5 text-right text-[#667085]">
                            {formatINR(validation.impact.currentDashboard.grossProfitPaise)}
                          </td>
                          <td className={`px-4 py-2.5 text-right ${validation.impact.estimatedGrossProfitPaise >= 0 ? 'text-[#166534]' : 'text-[#B42318]'}`}>
                            {validation.impact.estimatedGrossProfitPaise >= 0 ? '+' : ''}{formatINR(validation.impact.estimatedGrossProfitPaise)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-[#172033]">
                            {formatINR(validation.impact.currentDashboard.grossProfitPaise + validation.impact.estimatedGrossProfitPaise)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2.5 font-sans text-[#3D4A63]">Operating & Delivery Expenses</td>
                          <td className="px-4 py-2.5 text-right text-[#667085]">
                            {formatINR(validation.impact.currentDashboard.businessExpensesPaise)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[#B42318]">
                            +{formatINR(validation.impact.expenseAmountPaise)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-[#172033]">
                            {formatINR(validation.impact.currentDashboard.businessExpensesPaise + validation.impact.expenseAmountPaise)}
                          </td>
                        </tr>
                        <tr className="bg-[#F4F6F8]/60">
                          <td className="px-4 py-2.5 font-sans font-semibold text-[#172033]">Net Operating Income / Profit</td>
                          <td className="px-4 py-2.5 text-right text-[#667085]">
                            {formatINR(validation.impact.currentDashboard.netProfitPaise)}
                          </td>
                          <td className={`px-4 py-2.5 text-right font-semibold ${validation.impact.estimatedNetProfitPaise >= 0 ? 'text-[#166534]' : 'text-[#B42318]'}`}>
                            {validation.impact.estimatedNetProfitPaise >= 0 ? '+' : ''}{formatINR(validation.impact.estimatedNetProfitPaise)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-bold text-[#1D4ED8]">
                            {formatINR(validation.impact.currentDashboard.netProfitPaise + validation.impact.estimatedNetProfitPaise)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2.5 font-sans text-[#3D4A63]">Godown Stock Valuation</td>
                          <td className="px-4 py-2.5 text-right text-[#667085]">
                            {formatINR(validation.impact.currentDashboard.stockValuePaise)}
                          </td>
                          <td className={`px-4 py-2.5 text-right ${validation.impact.addedStockValuePaise >= 0 ? 'text-[#166534]' : 'text-[#92400E]'}`}>
                            {validation.impact.addedStockValuePaise >= 0 ? '+' : ''}{formatINR(validation.impact.addedStockValuePaise)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-[#172033]">
                            {formatINR(validation.impact.currentDashboard.stockValuePaise + validation.impact.addedStockValuePaise)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2.5 font-sans text-[#3D4A63]">Godown Stock Bottles</td>
                          <td className="px-4 py-2.5 text-right text-[#667085]">
                            {formatNumber(validation.impact.currentDashboard.totalStockBottles)}
                          </td>
                          <td className={`px-4 py-2.5 text-right ${validation.impact.netStockDeltaBottles >= 0 ? 'text-[#166534]' : 'text-[#92400E]'}`}>
                            {validation.impact.netStockDeltaBottles >= 0 ? '+' : ''}{formatNumber(validation.impact.netStockDeltaBottles)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-[#172033]">
                            {formatNumber(validation.impact.currentDashboard.totalStockBottles + validation.impact.netStockDeltaBottles)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {validation.accountingNotes?.length > 0 && (
                <div className="rounded-xl border border-[#D9DEE7] bg-[#F4F6F8]/60 p-4 space-y-1.5 text-xs text-[#3D4A63]">
                  <div className="font-semibold text-[#172033]">Accounting & Routing Notes</div>
                  {validation.accountingNotes.map((note, idx) => (
                    <div key={idx}>• {note}</div>
                  ))}
                </div>
              )}

              <div className="overflow-hidden rounded-lg border border-[#D9DEE7]">
                <table className="w-full text-left text-sm">
                  <tbody className="divide-y divide-[#D9DEE7]/70">
                    <tr>
                      <td className="px-4 py-2.5 text-[#3D4A63]">Products & Customers to create / update</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {validation.impact.productsToCreate} new SKUs / {validation.impact.productsToUpdate} updated · {validation.impact.customersToCreate} customers
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 text-[#3D4A63]">Stock ledger movements to write</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {validation.impact.stockMovementsToAdd} movements ({validation.impact.netStockDeltaBottles >= 0 ? '+' : ''}{formatNumber(validation.impact.netStockDeltaBottles)} bottles net)
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 text-[#3D4A63]">Purchases to record</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {validation.impact.purchasesToCreate} lines ({formatINR(validation.impact.purchaseAmountPaise)})
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 text-[#3D4A63]">Paid sales lines to record</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {validation.impact.salesToCreate} lines ({formatINR(validation.impact.paidSalesRevenuePaise)})
                      </td>
                    </tr>
                    {validation.impact.historicalReportingOnlySales > 0 && (
                      <tr>
                        <td className="px-4 py-2.5 text-[#3D4A63]">Historical reporting-only sales</td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs text-[#1D4ED8] tabular-nums">
                          {validation.impact.historicalReportingOnlySales} lines (no stock deduction)
                        </td>
                      </tr>
                    )}
                    <tr>
                      <td className="px-4 py-2.5 text-[#3D4A63]">Free scheme bottles (Customer Out / Company In)</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatNumber(validation.impact.freeBottlesToIssue)} out / {formatNumber(validation.impact.companyFreeBottlesToReceive)} in
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 text-[#3D4A63]">Expenses & Sales Returns</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {validation.impact.expensesToCreate} expenses ({formatINR(validation.impact.expenseAmountPaise)}) · {validation.impact.returnsToCreate} returns
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 text-[#3D4A63]">Duplicate rows (will be skipped safely)</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{validation.counts.duplicate}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#3D4A63] mb-1">
                  Optional: Save this column mapping as an Approved Import Template
                </label>
                <input
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="e.g. Daily Distributor Register"
                  className="h-10 w-full rounded-lg border border-[#D9DEE7] px-3 text-sm"
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63]"
                >
                  Back to Rows
                </button>
                <button
                  type="button"
                  disabled={!canCommit}
                  onClick={() => setConfirmOpen(true)}
                  className="h-10 rounded-lg bg-[#1D4ED8] px-5 text-sm font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
                >
                  Confirm & Import
                </button>
              </div>
            </div>
          )}

          {/* Step 7: Import Result */}
          {step === 7 && committedBatch && (
            <div className="rounded-xl border border-[#D9DEE7] bg-white p-6 space-y-5">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F0FDF4] text-[#166534]">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-[#172033]">Import Batch #{committedBatch.id.slice(0, 8)} Complete</h2>
                  <p className="text-xs text-[#667085]">{committedBatch.filename} · Status: {committedBatch.status}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-center">
                <div className="rounded-lg border border-[#D9DEE7] p-3">
                  <div className="text-xl font-semibold font-mono text-[#166534] tabular-nums">{committedBatch.imported_rows}</div>
                  <div className="text-xs text-[#667085]">Imported</div>
                </div>
                <div className="rounded-lg border border-[#D9DEE7] p-3">
                  <div className="text-xl font-semibold font-mono text-[#1D4ED8] tabular-nums">{committedBatch.skipped_duplicates}</div>
                  <div className="text-xs text-[#667085]">Duplicates Skipped</div>
                </div>
                <div className="rounded-lg border border-[#D9DEE7] p-3">
                  <div className="text-xl font-semibold font-mono text-[#B42318] tabular-nums">{committedBatch.rejected_rows}</div>
                  <div className="text-xs text-[#667085]">Rejected</div>
                </div>
                <div className="rounded-lg border border-[#D9DEE7] p-3">
                  <div className="text-xl font-semibold font-mono text-[#172033] tabular-nums">{committedBatch.sheet_count}</div>
                  <div className="text-xs text-[#667085]">Sheets Routed</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="h-10 rounded-lg bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#2563EB]"
                >
                  View Updated Dashboard
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('imports')}
                  className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#172033] hover:bg-[#F4F6F8]"
                >
                  Open Import History
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep(1);
                    setAnalysis(null);
                    setValidation(null);
                  }}
                  className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
                >
                  Import Another Workbook
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Guidance & Recent Batches Rail */}
        <div className="lg:col-span-4 space-y-5">
          <div className="rounded-xl border border-[#D9DEE7] bg-white p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#172033]">
              <ShieldCheck className="h-4 w-4 text-[#1D4ED8]" />
              <span>Safe Automation Controls</span>
            </div>
            <ul className="space-y-2 text-xs text-[#3D4A63] leading-relaxed">
              <li>• AI proposes sheet categories & column mappings; deterministic server code validates every row.</li>
              <li>• Workbook contents are read-only; macros and formulas are never executed.</li>
              <li>• SHA-256 workbook & row fingerprints prevent double-counting on repeat uploads.</li>
              <li>• Every committed batch can be inspected and reversed from Import History.</li>
            </ul>
          </div>

          <div className="rounded-xl border border-[#D9DEE7] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#172033]">Recent Import Batches</span>
              <button
                type="button"
                onClick={() => onNavigate('imports')}
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                View all
              </button>
            </div>
            {recentBatches.length === 0 ? (
              <p className="text-xs text-[#667085]">No workbooks imported yet.</p>
            ) : (
              <div className="divide-y divide-[#D9DEE7]/70">
                {recentBatches.map((b) => (
                  <div key={b.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#172033]">#{b.id.slice(0, 8)} · {b.filename}</div>
                      <div className="text-[#667085]">{b.imported_rows} imported · {b.skipped_duplicates} skipped</div>
                    </div>
                    <StatusTag
                      status={b.status === 'IMPORTED' ? 'success' : b.status === 'REVERSED' ? 'neutral' : 'warning'}
                      label={b.status}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm Workbook Import"
        description={
          analysis && validation
            ? `Import "${analysis.filename}" (Hash ${analysis.fileHash.slice(0, 10)}…) into the selected modules? ${validation.counts.duplicate} duplicate row(s) will be skipped automatically.`
            : ''
        }
        confirmLabel={committing ? 'Importing…' : 'Confirm and Import'}
        disabled={committing}
        onConfirm={handleCommit}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
