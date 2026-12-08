-- ============================================================================
-- Migration 0004: Free Bottle Charge on Sales Invoices
-- ============================================================================

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS free_bottle_charge_paise BIGINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_free_bottle_charge_nonneg') THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT sales_free_bottle_charge_nonneg CHECK (free_bottle_charge_paise >= 0);
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.record_sale(UUID, TEXT, DATE, JSONB, TEXT, BOOLEAN, BIGINT, TEXT, UUID, TEXT, TEXT, BIGINT, BIGINT);
DROP FUNCTION IF EXISTS public.record_sale(UUID, TEXT, DATE, JSONB, TEXT, BOOLEAN, BIGINT, TEXT, UUID, TEXT, TEXT, BIGINT, BIGINT, BIGINT);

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
  p_paid_upi_paise BIGINT DEFAULT NULL,
  p_free_bottle_charge_paise BIGINT DEFAULT 0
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
  v_free_charge BIGINT := GREATEST(0, COALESCE(p_free_bottle_charge_paise, 0));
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
    delivery_amount_paise, free_bottle_charge_paise, notes, import_batch_id, source_fingerprint
  ) VALUES (
    v_uid, v_inv, p_customer_id, v_cust_name, p_sale_date,
    CASE WHEN p_reporting_only THEN 'REPORTING_ONLY' ELSE 'COMPLETED' END,
    v_deliv, v_free_charge, COALESCE(p_notes, ''), p_import_batch_id, p_source_fingerprint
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

  v_rev_total := GREATEST(0, v_sub - v_disc_total) + v_free_charge + CASE WHEN v_settings.delivery_policy = 'CUSTOMER_CHARGE' THEN v_deliv ELSE 0 END;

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
      free_bottle_charge_paise = v_free_charge,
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
