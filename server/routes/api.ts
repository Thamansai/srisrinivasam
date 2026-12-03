import express from 'express';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { verifyBearerUser } from '../lib/supabaseServer.ts';
import {
  analyseExcelWorkbook,
  commitExcelImport,
  generateSampleWorkbookBuffer,
  validateExcelImport,
  type ManualRowResolution,
  type SheetImportConfig,
} from '../services/excelAgent.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const lower = file.originalname.toLowerCase();
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
      cb(null, true);
    } else {
      cb(new Error('Only .xlsx, .xls, and .csv workbooks are supported.'));
    }
  },
});

export function createApiRouter() {
  const router = express.Router();

  // Reports & Export (.xlsx / .csv) — Authenticated via Supabase Bearer JWT + RLS
  router.get('/reports/export', async (req, res) => {
    let authCtx;
    try {
      authCtx = await verifyBearerUser(req.headers.authorization);
    } catch (err) {
      return res.status(401).json({ error: err instanceof Error ? err.message : 'Unauthorized' });
    }

    try {
      const { sb } = authCtx;
      const type = String(req.query.type || 'sales');
      const format = String(req.query.format || 'xlsx') === 'csv' ? 'csv' : 'xlsx';
      const from = String(req.query.from || '2000-01-01');
      const to = String(req.query.to || '2099-12-31');

      let rows: Record<string, unknown>[] = [];
      let sheetName = 'Report';

      if (type === 'stock') {
        sheetName = 'Godown Stock';
        const [{ data: prods, error: pErr }, { data: bals, error: bErr }] = await Promise.all([
          sb.from('products').select('id, sku, name, category, bottles_per_case').order('name'),
          sb.from('inventory_balances').select('product_id, current_bottles, avg_cost_per_bottle_paise'),
        ]);
        if (pErr) throw new Error(pErr.message);
        if (bErr) throw new Error(bErr.message);

        const balMap = new Map(
          ((bals ?? []) as Array<{ product_id: string; current_bottles: number; avg_cost_per_bottle_paise: number }>).map(
            (b) => [b.product_id, b]
          )
        );

        rows = ((prods ?? []) as Array<{ id: string; sku: string; name: string; category: string; bottles_per_case: number }>).map((p) => {
          const bal = balMap.get(p.id);
          const btls = bal?.current_bottles ?? 0;
          const avgCost = bal?.avg_cost_per_bottle_paise ?? 0;
          return {
            SKU: p.sku,
            Product: p.name,
            Category: p.category,
            Bottles_Per_Case: p.bottles_per_case,
            Total_Bottles: btls,
            Cases_Equivalent: Number((btls / Math.max(1, p.bottles_per_case)).toFixed(2)),
            Avg_Cost_Per_Bottle_INR: Number((avgCost / 100).toFixed(2)),
            Stock_Value_INR: Number(((btls * avgCost) / 100).toFixed(2)),
          };
        });
      } else if (type === 'purchases') {
        sheetName = 'Purchases';
        const { data, error } = await sb
          .from('purchases')
          .select('reference_no, supplier_name, purchase_date, status, total_paise, notes')
          .gte('purchase_date', from)
          .lte('purchase_date', to)
          .order('purchase_date', { ascending: false });
        if (error) throw new Error(error.message);

        rows = ((data ?? []) as Array<{
          reference_no: string;
          supplier_name: string;
          purchase_date: string;
          status: string;
          total_paise: number;
          notes: string;
        }>).map((p) => ({
          Reference: p.reference_no,
          Supplier: p.supplier_name,
          Date: p.purchase_date,
          Status: p.status,
          Total_INR: Number((Number(p.total_paise) / 100).toFixed(2)),
          Notes: p.notes,
        }));
      } else if (type === 'expenses') {
        sheetName = 'Expenses';
        const { data, error } = await sb
          .from('expenses')
          .select('expense_date, category, description, reference_no, amount_paise')
          .gte('expense_date', from)
          .lte('expense_date', to)
          .order('expense_date', { ascending: false });
        if (error) throw new Error(error.message);

        rows = ((data ?? []) as Array<{
          expense_date: string;
          category: string;
          description: string;
          reference_no: string;
          amount_paise: number;
        }>).map((e) => ({
          Date: e.expense_date,
          Category: e.category,
          Description: e.description,
          Reference: e.reference_no,
          Amount_INR: Number((Number(e.amount_paise) / 100).toFixed(2)),
        }));
      } else {
        sheetName = 'Sales';
        const { data, error } = await sb
          .from('sales')
          .select('invoice_no, sale_date, customer_name_snapshot, status, subtotal_paise, discount_paise, delivery_amount_paise, total_revenue_paise, cogs_paise')
          .gte('sale_date', from)
          .lte('sale_date', to)
          .order('sale_date', { ascending: false });
        if (error) throw new Error(error.message);

        rows = ((data ?? []) as Array<{
          invoice_no: string;
          sale_date: string;
          customer_name_snapshot: string;
          status: string;
          subtotal_paise: number;
          discount_paise: number;
          delivery_amount_paise: number;
          total_revenue_paise: number;
          cogs_paise: number;
        }>).map((s) => ({
          Invoice_No: s.invoice_no,
          Date: s.sale_date,
          Customer: s.customer_name_snapshot,
          Status: s.status,
          Subtotal_INR: Number((Number(s.subtotal_paise) / 100).toFixed(2)),
          Discount_INR: Number((Number(s.discount_paise) / 100).toFixed(2)),
          Delivery_INR: Number((Number(s.delivery_amount_paise) / 100).toFixed(2)),
          Paid_Revenue_INR: Number((Number(s.total_revenue_paise) / 100).toFixed(2)),
          COGS_INR: Number((Number(s.cogs_paise) / 100).toFixed(2)),
          Gross_Profit_INR: Number(((Number(s.total_revenue_paise) - Number(s.cogs_paise)) / 100).toFixed(2)),
        }));
      }

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Message: 'No records in selected period' }]);
      XLSX.utils.book_append_sheet(wb, ws, sheetName);

      if (format === 'csv') {
        const csv = XLSX.utils.sheet_to_csv(ws);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="Sri_Srinivasam_Enterprises_${type}_${from}_to_${to}.csv"`);
        res.send(csv);
      } else {
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="Sri_Srinivasam_Enterprises_${type}_${from}_to_${to}.xlsx"`);
        res.send(buf);
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  // AI Excel Agent Routes — All protected by Supabase Bearer JWT
  router.post('/excel/analyse', upload.single('file'), async (req, res) => {
    let authCtx;
    try {
      authCtx = await verifyBearerUser(req.headers.authorization);
    } catch (err) {
      return res.status(401).json({ error: err instanceof Error ? err.message : 'Unauthorized' });
    }

    try {
      if (!req.file) {
        return res.status(400).json({ error: 'Please upload a valid .xlsx, .xls, or .csv workbook.' });
      }
      const result = await analyseExcelWorkbook(authCtx.sb, authCtx.user.id, req.file.originalname, req.file.buffer);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to analyse workbook' });
    }
  });

  router.post('/excel/validate', async (req, res) => {
    let authCtx;
    try {
      authCtx = await verifyBearerUser(req.headers.authorization);
    } catch (err) {
      return res.status(401).json({ error: err instanceof Error ? err.message : 'Unauthorized' });
    }

    try {
      const { analysisId, sheetConfigs, resolutions } = req.body as {
        analysisId: string;
        sheetConfigs: SheetImportConfig[];
        resolutions?: Record<string, ManualRowResolution>;
      };
      const result = await validateExcelImport(authCtx.sb, authCtx.user.id, analysisId, sheetConfigs, resolutions ?? {});
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Validation failed' });
    }
  });

  router.post('/excel/commit', async (req, res) => {
    let authCtx;
    try {
      authCtx = await verifyBearerUser(req.headers.authorization);
    } catch (err) {
      return res.status(401).json({ error: err instanceof Error ? err.message : 'Unauthorized' });
    }

    try {
      const { analysisId, sheetConfigs, resolutions, mode, saveAsTemplateName, skipInvalidAndUnmatched } = req.body;
      const actorName = authCtx.user.email || 'Distributor User';
      const batch = await commitExcelImport(authCtx.sb, authCtx.user.id, actorName, {
        analysisId,
        sheetConfigs,
        resolutions,
        mode,
        saveAsTemplateName,
        skipInvalidAndUnmatched,
      });
      res.status(201).json(batch);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Import commit failed' });
    }
  });

  router.get('/excel/sample/:type', (req, res) => {
    const { filename, buffer } = generateSampleWorkbookBuffer(req.params.type);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  });

  return router;
}
