-- ============================================================================
-- Migration 0003: Invoice Payment Tracking (Cash / UPI / Unpaid) &
--                 Invoice-Linked Sales Returns (Restock Godown + Deduct Paid)
-- All functions run with SECURITY INVOKER so PostgreSQL RLS is always enforced.
-- ============================================================================

-- 1. Extend sales table with payment & return tracking columns
ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'PAID',
  ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'CASH',
  ADD COLUMN IF NOT EXISTS paid_cash_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS paid_upi_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS returned_amount_paise BIGINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_payment_status_check') THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT sales_payment_status_check CHECK (payment_status IN ('PAID', 'PARTIAL', 'UNPAID'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_payment_method_check') THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT sales_payment_method_check CHECK (payment_method IN ('CASH', 'UPI', 'CASH_AND_UPI', 'UNPAID'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_paid_cash_nonneg') THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT sales_paid_cash_nonneg CHECK (paid_cash_paise >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_paid_upi_nonneg') THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT sales_paid_upi_nonneg CHECK (paid_upi_paise >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_returned_amount_nonneg') THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT sales_returned_amount_nonneg CHECK (returned_amount_paise >= 0);
  END IF;
END $$;

-- Backfill existing paid invoices cleanly where Cash/UPI were both 0
UPDATE public.sales
SET paid_cash_paise = total_revenue_paise,
    payment_status = 'PAID',
    payment_method = 'CASH'
WHERE paid_cash_paise = 0
  AND paid_upi_paise = 0
  AND returned_amount_paise = 0
  AND payment_status = 'PAID'
  AND payment_method = 'CASH'
  AND total_revenue_paise > 0;

-- 2. Extend sale_items with returned quantity and returned amount tracking
ALTER TABLE public.sale_items
  ADD COLUMN IF NOT EXISTS returned_bottles INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS returned_amount_paise BIGINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sale_items_returned_bottles_nonneg') THEN
    ALTER TABLE public.sale_items
      ADD CONSTRAINT sale_items_returned_bottles_nonneg CHECK (returned_bottles >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sale_items_returned_amount_nonneg') THEN
    ALTER TABLE public.sale_items
      ADD CONSTRAINT sale_items_returned_amount_nonneg CHECK (returned_amount_paise >= 0);
  END IF;
END $$;

-- 3. Extend returns with sale_item_id and refund_method
ALTER TABLE public.returns
  ADD COLUMN IF NOT EXISTS sale_item_id UUID REFERENCES public.sale_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS refund_method TEXT NOT NULL DEFAULT 'NONE';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'returns_refund_method_check') THEN
    ALTER TABLE public.returns
      ADD CONSTRAINT returns_refund_method_check CHECK (refund_method IN ('CASH', 'UPI', 'DUE_ADJUSTMENT', 'NONE'));
  END IF;
END $$;

-- 4. Replace record_sale (drop old 10-arg signature cleanly to prevent overload ambiguity)
DROP FUNCTION IF EXISTS public.record_sale(UUID, TEXT, DATE, JSONB, TEXT, BOOLEAN, BIGINT, TEXT, UUID, TEXT);
DROP FUNCTION IF EXISTS public.record_sale(UUID, TEXT, DATE, JSONB, TEXT, BOOLEAN, BIGINT, TEXT, UUID, TEXT, TEXT, BIGINT, BIGINT);

CREATE OR REPLACE FUNCTION public.record_sale(
  p_customer_id UUID,
  p_customer_name TEXT,
  p_sale_date DATE,
  p_items JSONB,
  p_invoice_no TEXT DEFAULT NULL,
  p_reporting_only BOOLEAN DEFAULT false,
  p_delivery_amount_paise BIGINT DEFAULT 0,
  p_notes TEXT DEFAULT '',
  p_import_batch_id UUID DEFAULT NULL,
  p_source_fingerprint TEXT DEFAULT NULL,
  p_payment_method TEXT DEFAULT 'CASH',
  p_paid_cash_paise BIGINT DEFAULT NULL,
  p_paid_upi_paise BIGINT DEFAULT NULL
)
RETURNS public.sales
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_settings public.business_settings;
  v_inv TEXT;
  v_cust_name TEXT;
  v_sale_id UUID;
  v_sub BIGINT := 0;
  v_disc_total BIGINT := 0;
  v_cogs_total BIGINT := 0;
  v_deliv BIGINT := GREATEST(0, COALESCE(p_delivery_amount_paise, 0));
  v_rev_total BIGINT := 0;
  v_item JSONB;
  v_prod public.products;
  v_paid_qty INTEGER;
  v_free_qty INTEGER;
  v_paid_unit TEXT;
  v_free_unit TEXT;
  v_paid_btls INTEGER;
  v_free_btls INTEGER;
  v_price BIGINT;
  v_disc BIGINT;
  v_gross BIGINT;
  v_line_rev BIGINT;
  v_cost_btl BIGINT;
  v_line_cogs BIGINT;
  v_scheme_id UUID;
  v_req_pm TEXT;
  v_cash BIGINT := 0;
  v_upi BIGINT := 0;
  v_paid_total BIGINT := 0;
  v_pay_status TEXT;
  v_pay_method TEXT;
  v_row public.sales;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  v_settings := public.ensure_user_settings();
  v_inv := COALESCE(NULLIF(TRIM(p_invoice_no), ''), 'INV-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || floor(random()*90+10)::text);

  IF p_customer_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(shop_name, ''), name) INTO v_cust_name FROM public.customers WHERE id = p_customer_id;
  END IF;
  v_cust_name := COALESCE(NULLIF(v_cust_name, ''), NULLIF(TRIM(p_customer_name), ''), 'Walk-in Retailer');

  INSERT INTO public.sales (
    created_by, invoice_no, customer_id, customer_name_snapshot, sale_date, status,
    delivery_amount_paise, notes, import_batch_id, source_fingerprint
  ) VALUES (
    v_uid, v_inv, p_customer_id, v_cust_name, p_sale_date,
    CASE WHEN p_reporting_only THEN 'REPORTING_ONLY' ELSE 'COMPLETED' END,
    v_deliv, COALESCE(p_notes, ''), p_import_batch_id, p_source_fingerprint
  )
  RETURNING id INTO v_sale_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::UUID;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;

    v_paid_qty := GREATEST(0, COALESCE((v_item->>'paid_qty')::INTEGER, 0));
    v_free_qty := GREATEST(0, COALESCE((v_item->>'free_qty')::INTEGER, 0));
    IF v_paid_qty = 0 AND v_free_qty = 0 THEN RAISE EXCEPTION 'Line must have paid or free quantity'; END IF;

    v_paid_unit := COALESCE(v_item->>'paid_unit', 'CASE');
    v_free_unit := COALESCE(v_item->>'free_unit', v_paid_unit);
    v_paid_btls := CASE WHEN v_paid_unit = 'CASE' THEN v_paid_qty * v_prod.bottles_per_case ELSE v_paid_qty END;
    v_free_btls := CASE WHEN v_free_unit = 'CASE' THEN v_free_qty * v_prod.bottles_per_case ELSE v_free_qty END;

    v_price := GREATEST(0, COALESCE((v_item->>'unit_price_paise')::BIGINT, 0));
    v_gross := v_paid_qty::BIGINT * v_price;
    v_disc := LEAST(v_gross, GREATEST(0, COALESCE((v_item->>'discount_paise')::BIGINT, 0)));
    v_line_rev := v_gross - v_disc;

    v_cost_btl := public.get_effective_unit_cost_per_bottle(v_prod.id);
    v_line_cogs := (v_paid_btls + v_free_btls)::BIGINT * v_cost_btl;
    v_scheme_id := NULLIF(v_item->>'scheme_id', '')::UUID;

    v_sub := v_sub + v_gross;
    v_disc_total := v_disc_total + v_disc;
    v_cogs_total := v_cogs_total + v_line_cogs;

    INSERT INTO public.sale_items (
      created_by, sale_id, product_id, paid_qty, paid_unit, paid_bottles,
      free_qty, free_unit, free_bottles, unit_price_paise, discount_paise,
      line_revenue_paise, cost_snapshot_paise, scheme_id
    ) VALUES (
      v_uid, v_sale_id, v_prod.id, v_paid_qty, v_paid_unit, v_paid_btls,
      v_free_qty, v_free_unit, v_free_btls, v_price, v_disc,
      v_line_rev, v_line_cogs, v_scheme_id
    );

    IF NOT p_reporting_only THEN
      IF v_paid_btls > 0 THEN
        PERFORM public.apply_stock_movement(
          v_prod.id, 'SALE', v_paid_qty, v_paid_unit, -v_paid_btls, NULL,
          'SALE', v_sale_id, p_sale_date, p_import_batch_id,
          'Paid sale ' || v_inv || ' to ' || v_cust_name
        );
      END IF;
      IF v_free_btls > 0 THEN
        PERFORM public.apply_stock_movement(
          v_prod.id, 'CUSTOMER_FREE_ITEM', v_free_qty, v_free_unit, -v_free_btls, NULL,
          'SALE', v_sale_id, p_sale_date, p_import_batch_id,
          'Free scheme item on ' || v_inv || ' to ' || v_cust_name
        );
        INSERT INTO public.scheme_fulfilments (
          created_by, scheme_id, direction, party_name, product_id, quantity, unit,
          normalized_bottles, fulfilment_date, sale_id, cost_treatment, notes, import_batch_id
        ) VALUES (
          v_uid, v_scheme_id, 'DISTRIBUTOR_TO_CUSTOMER', v_cust_name, v_prod.id,
          v_free_qty, v_free_unit, v_free_btls, p_sale_date, v_sale_id, 'COGS_INCLUDED',
          'Issued with invoice ' || v_inv, p_import_batch_id
        );
      END IF;
    END IF;
  END LOOP;

  v_rev_total := (v_sub - v_disc_total) + CASE WHEN v_settings.delivery_policy = 'CUSTOMER_CHARGE' THEN v_deliv ELSE 0 END;

  -- Compute Cash / UPI / Unpaid breakdown cleanly
  v_req_pm := COALESCE(UPPER(NULLIF(TRIM(p_payment_method), '')), 'CASH');
  IF v_req_pm = 'UNPAID' THEN
    v_cash := 0;
    v_upi := 0;
  ELSIF v_req_pm = 'CASH' THEN
    v_cash := LEAST(v_rev_total, GREATEST(0, COALESCE(p_paid_cash_paise, v_rev_total)));
    v_upi := 0;
  ELSIF v_req_pm = 'UPI' THEN
    v_cash := 0;
    v_upi := LEAST(v_rev_total, GREATEST(0, COALESCE(p_paid_upi_paise, v_rev_total)));
  ELSE
    v_cash := LEAST(v_rev_total, GREATEST(0, COALESCE(p_paid_cash_paise, 0)));
    v_upi := LEAST(GREATEST(0, v_rev_total - v_cash), GREATEST(0, COALESCE(p_paid_upi_paise, 0)));
  END IF;

  v_paid_total := v_cash + v_upi;
  v_pay_status := CASE
    WHEN v_rev_total = 0 OR v_paid_total >= v_rev_total THEN 'PAID'
    WHEN v_paid_total > 0 THEN 'PARTIAL'
    ELSE 'UNPAID'
  END;
  v_pay_method := CASE
    WHEN v_cash > 0 AND v_upi > 0 THEN 'CASH_AND_UPI'
    WHEN v_cash > 0 THEN 'CASH'
    WHEN v_upi > 0 THEN 'UPI'
    ELSE 'UNPAID'
  END;

  UPDATE public.sales
  SET subtotal_paise = v_sub,
      discount_paise = v_disc_total,
      total_revenue_paise = v_rev_total,
      cogs_paise = v_cogs_total,
      payment_status = v_pay_status,
      payment_method = v_pay_method,
      paid_cash_paise = v_cash,
      paid_upi_paise = v_upi
  WHERE id = v_sale_id;

  IF NOT p_reporting_only AND v_deliv > 0 AND v_settings.delivery_policy = 'DISTRIBUTOR_EXPENSE' THEN
    INSERT INTO public.expenses (
      created_by, category, description, amount_paise, expense_date, reference_no,
      is_delivery_record, delivery_direction, import_batch_id
    ) VALUES (
      v_uid, 'Delivery Cost', 'Delivery expense for ' || v_inv, v_deliv, p_sale_date, v_inv,
      true, 'EXPENSE', p_import_batch_id
    );
  END IF;

  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (v_uid, 'Distributor User', CASE WHEN p_reporting_only THEN 'RECORD_HISTORICAL_SALE' ELSE 'RECORD_SALE' END, 'sale', v_sale_id, 'Recorded sale ' || v_inv || ' (' || v_cust_name || ') · ' || v_pay_method);

  SELECT * INTO v_row FROM public.sales WHERE id = v_sale_id;
  RETURN v_row;
END;
$$;

-- 5. RPC: Update Payment Status / Cash / UPI on an Existing Invoice
CREATE OR REPLACE FUNCTION public.update_sale_payment(
  p_sale_id UUID,
  p_payment_method TEXT,
  p_paid_cash_paise BIGINT DEFAULT NULL,
  p_paid_upi_paise BIGINT DEFAULT NULL
)
RETURNS public.sales
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_sale public.sales;
  v_req_pm TEXT;
  v_cash BIGINT := 0;
  v_upi BIGINT := 0;
  v_paid_total BIGINT := 0;
  v_pay_status TEXT;
  v_pay_method TEXT;
  v_row public.sales;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_sale FROM public.sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found or unauthorized'; END IF;
  IF v_sale.status = 'CANCELLED' THEN RAISE EXCEPTION 'Cannot update payment on a cancelled invoice'; END IF;

  v_req_pm := COALESCE(UPPER(NULLIF(TRIM(p_payment_method), '')), 'CASH');
  IF v_req_pm = 'UNPAID' THEN
    v_cash := 0;
    v_upi := 0;
  ELSIF v_req_pm = 'CASH' THEN
    v_cash := LEAST(v_sale.total_revenue_paise, GREATEST(0, COALESCE(p_paid_cash_paise, v_sale.total_revenue_paise)));
    v_upi := 0;
  ELSIF v_req_pm = 'UPI' THEN
    v_cash := 0;
    v_upi := LEAST(v_sale.total_revenue_paise, GREATEST(0, COALESCE(p_paid_upi_paise, v_sale.total_revenue_paise)));
  ELSE
    v_cash := LEAST(v_sale.total_revenue_paise, GREATEST(0, COALESCE(p_paid_cash_paise, 0)));
    v_upi := LEAST(GREATEST(0, v_sale.total_revenue_paise - v_cash), GREATEST(0, COALESCE(p_paid_upi_paise, 0)));
  END IF;

  v_paid_total := v_cash + v_upi;
  v_pay_status := CASE
    WHEN v_sale.total_revenue_paise = 0 OR v_paid_total >= v_sale.total_revenue_paise THEN 'PAID'
    WHEN v_paid_total > 0 THEN 'PARTIAL'
    ELSE 'UNPAID'
  END;
  v_pay_method := CASE
    WHEN v_cash > 0 AND v_upi > 0 THEN 'CASH_AND_UPI'
    WHEN v_cash > 0 THEN 'CASH'
    WHEN v_upi > 0 THEN 'UPI'
    ELSE 'UNPAID'
  END;

  UPDATE public.sales
  SET payment_status = v_pay_status,
      payment_method = v_pay_method,
      paid_cash_paise = v_cash,
      paid_upi_paise = v_upi,
      updated_at = now()
  WHERE id = p_sale_id;

  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (v_uid, 'Distributor User', 'UPDATE_SALE_PAYMENT', 'sale', p_sale_id, 'Updated payment for ' || v_sale.invoice_no || ' -> ' || v_pay_status || ' (' || v_pay_method || ')');

  SELECT * INTO v_row FROM public.sales WHERE id = p_sale_id;
  RETURN v_row;
END;
$$;

-- 6. Replace record_sales_return to update invoice, godown stock, and Cash/UPI paid amounts
DROP FUNCTION IF EXISTS public.record_sales_return(UUID, INTEGER, TEXT, TEXT, BIGINT, DATE, TEXT, UUID, UUID, TEXT, UUID);
DROP FUNCTION IF EXISTS public.record_sales_return(UUID, INTEGER, TEXT, TEXT, BIGINT, DATE, TEXT, UUID, UUID, TEXT, UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.record_sales_return(
  p_product_id UUID,
  p_quantity INTEGER,
  p_unit TEXT,
  p_condition TEXT,
  p_refund_paise BIGINT,
  p_return_date DATE,
  p_reason TEXT,
  p_customer_id UUID DEFAULT NULL,
  p_sale_id UUID DEFAULT NULL,
  p_return_no TEXT DEFAULT NULL,
  p_import_batch_id UUID DEFAULT NULL,
  p_sale_item_id UUID DEFAULT NULL,
  p_refund_method TEXT DEFAULT 'AUTO'
)
RETURNS public.returns
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prod public.products;
  v_sale public.sales;
  v_sale_item public.sale_items;
  v_has_sale_item BOOLEAN := false;
  v_max_ret INTEGER;
  v_bottles INTEGER;
  v_ret_no TEXT;
  v_ret_id UUID;
  v_cust_id UUID := p_customer_id;
  v_applied_refund BIGINT := GREATEST(0, COALESCE(p_refund_paise, 0));
  v_cogs_reduction BIGINT := 0;
  v_new_total BIGINT;
  v_old_paid BIGINT;
  v_old_due BIGINT;
  v_req_method TEXT := COALESCE(UPPER(NULLIF(TRIM(p_refund_method), '')), 'AUTO');
  v_new_cash BIGINT;
  v_new_upi BIGINT;
  v_from_cash BIGINT := 0;
  v_from_upi BIGINT := 0;
  v_excess BIGINT := 0;
  v_overflow BIGINT := 0;
  v_actual_refund_method TEXT := 'NONE';
  v_new_paid BIGINT;
  v_new_pay_status TEXT;
  v_new_pay_method TEXT;
  v_row public.returns;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_quantity <= 0 THEN RAISE EXCEPTION 'Return quantity must be positive'; END IF;

  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;

  v_bottles := CASE WHEN p_unit = 'CASE' THEN p_quantity * v_prod.bottles_per_case ELSE p_quantity END;
  v_ret_no := COALESCE(NULLIF(TRIM(p_return_no), ''), 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || floor(random()*90+10)::text);

  IF p_sale_id IS NOT NULL THEN
    SELECT * INTO v_sale FROM public.sales WHERE id = p_sale_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found or unauthorized'; END IF;
    IF v_sale.status = 'CANCELLED' THEN RAISE EXCEPTION 'Cannot record return on a cancelled invoice'; END IF;

    v_cust_id := COALESCE(p_customer_id, v_sale.customer_id);

    IF p_sale_item_id IS NOT NULL THEN
      SELECT * INTO v_sale_item FROM public.sale_items
      WHERE id = p_sale_item_id AND sale_id = p_sale_id
      FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Invoice item not found for this invoice'; END IF;
      v_has_sale_item := true;
    ELSE
      SELECT * INTO v_sale_item FROM public.sale_items
      WHERE sale_id = p_sale_id AND product_id = p_product_id
      ORDER BY (paid_bottles + free_bottles - returned_bottles) DESC
      LIMIT 1
      FOR UPDATE;
      IF FOUND THEN
        v_has_sale_item := true;
      END IF;
    END IF;

    IF v_has_sale_item THEN
      v_max_ret := GREATEST(0, (v_sale_item.paid_bottles + v_sale_item.free_bottles) - v_sale_item.returned_bottles);
      IF v_bottles > v_max_ret THEN
        RAISE EXCEPTION 'Return quantity (% bottles) exceeds remaining invoiced quantity (% bottles) for %',
          v_bottles, v_max_ret, v_prod.name;
      END IF;

      IF (v_sale_item.paid_bottles + v_sale_item.free_bottles) > 0 THEN
        v_cogs_reduction := LEAST(
          v_sale.cogs_paise,
          ROUND((v_sale_item.cost_snapshot_paise::NUMERIC * v_bottles) / GREATEST(1, v_sale_item.paid_bottles + v_sale_item.free_bottles))
        );
      END IF;
    ELSE
      v_cogs_reduction := LEAST(v_sale.cogs_paise, v_bottles::BIGINT * public.get_effective_unit_cost_per_bottle(p_product_id));
    END IF;

    v_applied_refund := LEAST(v_sale.total_revenue_paise, v_applied_refund);

    IF v_has_sale_item THEN
      UPDATE public.sale_items
      SET returned_bottles = returned_bottles + v_bottles,
          returned_amount_paise = LEAST(line_revenue_paise, returned_amount_paise + v_applied_refund)
      WHERE id = v_sale_item.id;
    END IF;

    v_new_total := GREATEST(0, v_sale.total_revenue_paise - v_applied_refund);
    v_old_paid := v_sale.paid_cash_paise + v_sale.paid_upi_paise;
    v_old_due := GREATEST(0, v_sale.total_revenue_paise - v_old_paid);
    v_new_cash := v_sale.paid_cash_paise;
    v_new_upi := v_sale.paid_upi_paise;

    IF v_applied_refund = 0 THEN
      v_actual_refund_method := 'NONE';
    ELSIF v_req_method = 'CASH' THEN
      v_from_cash := LEAST(v_new_cash, v_applied_refund);
      v_new_cash := v_new_cash - v_from_cash;
      IF (v_new_cash + v_new_upi) > v_new_total THEN
        v_overflow := (v_new_cash + v_new_upi) - v_new_total;
        v_from_upi := LEAST(v_new_upi, v_overflow);
        v_new_upi := v_new_upi - v_from_upi;
      END IF;
      v_actual_refund_method := CASE
        WHEN v_from_cash > 0 THEN 'CASH'
        WHEN v_from_upi > 0 THEN 'UPI'
        ELSE 'DUE_ADJUSTMENT'
      END;
    ELSIF v_req_method = 'UPI' THEN
      v_from_upi := LEAST(v_new_upi, v_applied_refund);
      v_new_upi := v_new_upi - v_from_upi;
      IF (v_new_cash + v_new_upi) > v_new_total THEN
        v_overflow := (v_new_cash + v_new_upi) - v_new_total;
        v_from_cash := LEAST(v_new_cash, v_overflow);
        v_new_cash := v_new_cash - v_from_cash;
      END IF;
      v_actual_refund_method := CASE
        WHEN v_from_upi > 0 THEN 'UPI'
        WHEN v_from_cash > 0 THEN 'CASH'
        ELSE 'DUE_ADJUSTMENT'
      END;
    ELSIF v_req_method = 'DUE_ADJUSTMENT' THEN
      IF (v_new_cash + v_new_upi) > v_new_total THEN
        v_overflow := (v_new_cash + v_new_upi) - v_new_total;
        v_from_cash := LEAST(v_new_cash, v_overflow);
        v_new_cash := v_new_cash - v_from_cash;
        v_overflow := v_overflow - v_from_cash;
        v_from_upi := LEAST(v_new_upi, v_overflow);
        v_new_upi := v_new_upi - v_from_upi;
        v_actual_refund_method := CASE WHEN v_from_cash >= v_from_upi AND v_from_cash > 0 THEN 'CASH' WHEN v_from_upi > 0 THEN 'UPI' ELSE 'DUE_ADJUSTMENT' END;
      ELSE
        v_actual_refund_method := 'DUE_ADJUSTMENT';
      END IF;
    ELSE
      -- AUTO: subtract unpaid credit due first, then subtract the rest from Cash or UPI paid
      IF v_old_due >= v_applied_refund THEN
        v_actual_refund_method := 'DUE_ADJUSTMENT';
      ELSE
        v_excess := v_applied_refund - v_old_due;
        IF v_new_cash >= v_new_upi THEN
          v_from_cash := LEAST(v_new_cash, v_excess);
          v_new_cash := v_new_cash - v_from_cash;
          v_excess := v_excess - v_from_cash;
          v_from_upi := LEAST(v_new_upi, v_excess);
          v_new_upi := v_new_upi - v_from_upi;
        ELSE
          v_from_upi := LEAST(v_new_upi, v_excess);
          v_new_upi := v_new_upi - v_from_upi;
          v_excess := v_excess - v_from_upi;
          v_from_cash := LEAST(v_new_cash, v_excess);
          v_new_cash := v_new_cash - v_from_cash;
        END IF;
        v_actual_refund_method := CASE
          WHEN v_from_cash > 0 AND v_from_cash >= v_from_upi THEN 'CASH'
          WHEN v_from_upi > 0 THEN 'UPI'
          ELSE 'DUE_ADJUSTMENT'
        END;
      END IF;
    END IF;

    v_new_paid := v_new_cash + v_new_upi;
    v_new_pay_status := CASE
      WHEN v_new_total = 0 OR v_new_paid >= v_new_total THEN 'PAID'
      WHEN v_new_paid > 0 THEN 'PARTIAL'
      ELSE 'UNPAID'
    END;
    v_new_pay_method := CASE
      WHEN v_new_cash > 0 AND v_new_upi > 0 THEN 'CASH_AND_UPI'
      WHEN v_new_cash > 0 THEN 'CASH'
      WHEN v_new_upi > 0 THEN 'UPI'
      ELSE 'UNPAID'
    END;

    UPDATE public.sales
    SET returned_amount_paise = returned_amount_paise + v_applied_refund,
        total_revenue_paise = v_new_total,
        cogs_paise = GREATEST(0, cogs_paise - v_cogs_reduction),
        paid_cash_paise = v_new_cash,
        paid_upi_paise = v_new_upi,
        payment_status = v_new_pay_status,
        payment_method = v_new_pay_method,
        updated_at = now()
    WHERE id = p_sale_id;
  ELSE
    v_actual_refund_method := CASE
      WHEN v_applied_refund = 0 THEN 'NONE'
      WHEN v_req_method IN ('CASH', 'UPI', 'DUE_ADJUSTMENT') THEN v_req_method
      ELSE 'CASH'
    END;
  END IF;

  INSERT INTO public.returns (
    created_by, return_no, sale_id, sale_item_id, customer_id, product_id, quantity, unit,
    normalized_bottles, condition, refund_paise, refund_method, return_date, reason, import_batch_id
  ) VALUES (
    v_uid, v_ret_no, p_sale_id, CASE WHEN v_has_sale_item THEN v_sale_item.id ELSE NULL END,
    v_cust_id, p_product_id, p_quantity, p_unit,
    v_bottles, p_condition, v_applied_refund, v_actual_refund_method, p_return_date,
    COALESCE(NULLIF(TRIM(p_reason), ''), 'Customer return'), p_import_batch_id
  )
  RETURNING id INTO v_ret_id;

  IF p_condition = 'RESALABLE' THEN
    PERFORM public.apply_stock_movement(
      p_product_id, 'SALES_RETURN', p_quantity, p_unit, v_bottles, NULL,
      'SALES_RETURN', v_ret_id, p_return_date, p_import_batch_id,
      'Resalable return ' || v_ret_no || COALESCE(' (' || v_sale.invoice_no || ')', '') || ': ' || COALESCE(p_reason, '')
    );
  END IF;

  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (
    v_uid, 'Distributor User', 'SALES_RETURN', 'return', v_ret_id,
    'Return ' || v_ret_no || ' · ' || p_quantity || ' ' || p_unit || ' ' || v_prod.name ||
    COALESCE(' on ' || v_sale.invoice_no, '')
  );

  SELECT * INTO v_row FROM public.returns WHERE id = v_ret_id;
  RETURN v_row;
END;
$$;
