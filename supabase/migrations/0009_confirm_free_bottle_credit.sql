-- ============================================================================
-- Migration 0009: Returned Free Bottle Charge Credit in Confirm Loaded Invoice
-- ============================================================================

DROP FUNCTION IF EXISTS public.confirm_loaded_invoice(UUID, JSONB, TEXT, BIGINT, BIGINT, JSONB, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.confirm_loaded_invoice(
  p_sale_id UUID,
  p_return_items JSONB DEFAULT '[]'::jsonb,
  p_payment_method TEXT DEFAULT 'CASH',
  p_paid_cash_paise BIGINT DEFAULT 0,
  p_paid_upi_paise BIGINT DEFAULT 0,
  p_due_entries JSONB DEFAULT '[]'::jsonb,
  p_customer_name TEXT DEFAULT NULL,
  p_customer_phone TEXT DEFAULT ''
)
RETURNS public.sales
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_free_charge_per_bottle CONSTANT BIGINT := 100; -- ₹1 per free/scheme bottle
  v_uid UUID := auth.uid();
  v_sale public.sales;
  v_entry JSONB;
  v_due_entry JSONB;
  v_item public.sale_items;
  v_prod public.products;
  v_bpc INTEGER;
  v_ret_paid_qty INTEGER;
  v_ret_paid_extra INTEGER;
  v_ret_free_qty INTEGER;
  v_ret_free_extra INTEGER;
  v_ret_paid_btls INTEGER;
  v_ret_free_btls INTEGER;
  v_ret_total_btls INTEGER;
  v_max_ret INTEGER;
  v_line_paid_ret_val BIGINT;
  v_line_free_ret_val BIGINT;
  v_line_ret_val BIGINT;
  v_item_cogs_red BIGINT;
  v_total_ret_val BIGINT := 0;
  v_total_free_ret_val BIGINT := 0;
  v_total_cogs_red BIGINT := 0;
  v_ret_id UUID;
  v_ret_no TEXT;
  v_ret_rec_qty INTEGER;
  v_ret_rec_unit TEXT;
  v_load_amount BIGINT;
  v_net_total BIGINT;
  v_req_pm TEXT;
  v_cash BIGINT := 0;
  v_upi BIGINT := 0;
  v_paid BIGINT := 0;
  v_due_total BIGINT := 0;
  v_due_sum BIGINT := 0;
  v_due_name TEXT;
  v_due_phone TEXT;
  v_due_amt BIGINT;
  v_due_count INTEGER := 0;
  v_pay_status TEXT;
  v_pay_method TEXT;
  v_cust_name TEXT;
  v_cust_phone TEXT;
  v_row public.sales;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_sale FROM public.sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found or unauthorized'; END IF;
  IF v_sale.status = 'CANCELLED' THEN RAISE EXCEPTION 'Cannot confirm a cancelled invoice'; END IF;
  IF v_sale.payment_status <> 'LOADED' THEN RAISE EXCEPTION 'Invoice is already finalized'; END IF;

  FOR v_entry IN SELECT * FROM jsonb_array_elements(COALESCE(p_return_items, '[]'::jsonb))
  LOOP
    SELECT * INTO v_item FROM public.sale_items
    WHERE id = (v_entry->>'sale_item_id')::UUID AND sale_id = p_sale_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Loaded invoice item not found'; END IF;

    SELECT * INTO v_prod FROM public.products WHERE id = v_item.product_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;

    v_bpc := GREATEST(1, v_prod.bottles_per_case);
    v_ret_paid_qty := GREATEST(0, COALESCE((v_entry->>'return_paid_qty')::INTEGER, 0));
    v_ret_paid_extra := GREATEST(0, COALESCE((v_entry->>'return_paid_bottles')::INTEGER, 0));
    v_ret_free_qty := GREATEST(0, COALESCE((v_entry->>'return_free_qty')::INTEGER, 0));
    v_ret_free_extra := GREATEST(0, COALESCE((v_entry->>'return_free_bottles')::INTEGER, 0));

    v_ret_paid_btls := (CASE WHEN v_item.paid_unit = 'CASE' THEN v_ret_paid_qty * v_bpc ELSE v_ret_paid_qty END) + v_ret_paid_extra;
    v_ret_free_btls := (CASE WHEN v_item.free_unit = 'CASE' THEN v_ret_free_qty * v_bpc ELSE v_ret_free_qty END) + v_ret_free_extra;

    IF v_ret_paid_btls > v_item.paid_bottles THEN
      RAISE EXCEPTION 'Returned paid quantity (% bottles) exceeds loaded quantity (% bottles) for %',
        v_ret_paid_btls, v_item.paid_bottles, v_prod.name;
    END IF;
    IF v_ret_free_btls > v_item.free_bottles THEN
      RAISE EXCEPTION 'Returned free quantity (% bottles) exceeds loaded free quantity (% bottles) for %',
        v_ret_free_btls, v_item.free_bottles, v_prod.name;
    END IF;

    v_ret_total_btls := v_ret_paid_btls + v_ret_free_btls;

    IF v_ret_total_btls > 0 THEN
      v_max_ret := GREATEST(0, (v_item.paid_bottles + v_item.free_bottles) - v_item.returned_bottles);
      IF v_ret_total_btls > v_max_ret THEN
        RAISE EXCEPTION 'Total returned bottles (%) exceed remaining loaded bottles (%) for %',
          v_ret_total_btls, v_max_ret, v_prod.name;
      END IF;

      IF v_item.paid_unit = 'CASE' THEN
        v_line_paid_ret_val := (v_ret_paid_qty::BIGINT * v_item.unit_price_paise)
          + ROUND((v_item.unit_price_paise::NUMERIC * v_ret_paid_extra) / v_bpc);
      ELSE
        v_line_paid_ret_val := (v_ret_paid_qty + v_ret_paid_extra)::BIGINT * v_item.unit_price_paise;
      END IF;

      v_line_free_ret_val := v_ret_free_btls::BIGINT * v_free_charge_per_bottle;
      v_line_ret_val := v_line_paid_ret_val + v_line_free_ret_val;
      v_total_ret_val := v_total_ret_val + v_line_ret_val;
      v_total_free_ret_val := v_total_free_ret_val + v_line_free_ret_val;

      v_item_cogs_red := 0;
      IF (v_item.paid_bottles + v_item.free_bottles) > 0 THEN
        v_item_cogs_red := ROUND(
          (v_item.cost_snapshot_paise::NUMERIC * v_ret_total_btls) / GREATEST(1, v_item.paid_bottles + v_item.free_bottles)
        );
      END IF;
      v_total_cogs_red := v_total_cogs_red + v_item_cogs_red;

      UPDATE public.sale_items
      SET returned_bottles = returned_bottles + v_ret_total_btls,
          returned_amount_paise = LEAST(line_revenue_paise, returned_amount_paise + v_line_paid_ret_val)
      WHERE id = v_item.id;

      IF v_ret_paid_btls > 0 THEN
        IF v_item.paid_unit = 'CASE' AND v_ret_paid_extra = 0 THEN
          v_ret_rec_qty := v_ret_paid_qty;
          v_ret_rec_unit := 'CASE';
        ELSE
          v_ret_rec_qty := v_ret_paid_btls;
          v_ret_rec_unit := 'BOTTLE';
        END IF;

        v_ret_no := 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
        INSERT INTO public.returns (
          created_by, return_no, sale_id, sale_item_id, customer_id, product_id, quantity, unit,
          normalized_bottles, condition, refund_paise, refund_method, return_date, reason, import_batch_id
        ) VALUES (
          v_uid, v_ret_no, p_sale_id, v_item.id, v_sale.customer_id, v_item.product_id,
          v_ret_rec_qty, v_ret_rec_unit, v_ret_paid_btls, 'RESALABLE', v_line_paid_ret_val, 'DUE_ADJUSTMENT',
          CURRENT_DATE, 'Unsold stock returned from vehicle load ' || v_sale.invoice_no, v_sale.import_batch_id
        )
        RETURNING id INTO v_ret_id;

        PERFORM public.apply_stock_movement(
          v_item.product_id, 'SALES_RETURN', v_ret_rec_qty, v_ret_rec_unit, v_ret_paid_btls, NULL,
          'SALES_RETURN', v_ret_id, CURRENT_DATE, v_sale.import_batch_id,
          'Unsold paid stock returned on ' || v_sale.invoice_no || ' (' || v_ret_no || ')'
        );
      END IF;

      IF v_ret_free_btls > 0 THEN
        IF v_item.free_unit = 'CASE' AND v_ret_free_extra = 0 THEN
          v_ret_rec_qty := v_ret_free_qty;
          v_ret_rec_unit := 'CASE';
        ELSE
          v_ret_rec_qty := v_ret_free_btls;
          v_ret_rec_unit := 'BOTTLE';
        END IF;

        v_ret_no := 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
        INSERT INTO public.returns (
          created_by, return_no, sale_id, sale_item_id, customer_id, product_id, quantity, unit,
          normalized_bottles, condition, refund_paise, refund_method, return_date, reason, import_batch_id
        ) VALUES (
          v_uid, v_ret_no, p_sale_id, v_item.id, v_sale.customer_id, v_item.product_id,
          v_ret_rec_qty, v_ret_rec_unit, v_ret_free_btls, 'RESALABLE', v_line_free_ret_val,
          CASE WHEN v_line_free_ret_val > 0 THEN 'DUE_ADJUSTMENT' ELSE 'NONE' END,
          CURRENT_DATE, 'Unsold free scheme stock returned from vehicle load ' || v_sale.invoice_no, v_sale.import_batch_id
        )
        RETURNING id INTO v_ret_id;

        PERFORM public.apply_stock_movement(
          v_item.product_id, 'SALES_RETURN', v_ret_rec_qty, v_ret_rec_unit, v_ret_free_btls, NULL,
          'SALES_RETURN', v_ret_id, CURRENT_DATE, v_sale.import_batch_id,
          'Unsold free stock returned on ' || v_sale.invoice_no || ' (' || v_ret_no || ')'
        );
      END IF;
    END IF;
  END LOOP;

  v_load_amount := v_sale.subtotal_paise + COALESCE(v_sale.free_bottle_charge_paise, 0);
  v_net_total := GREATEST(0, v_load_amount - v_total_ret_val);

  v_req_pm := COALESCE(UPPER(NULLIF(TRIM(p_payment_method), '')), 'CASH');
  IF v_req_pm = 'CASH' THEN
    v_cash := LEAST(v_net_total, GREATEST(0, COALESCE(p_paid_cash_paise, 0)));
    v_upi := 0;
  ELSIF v_req_pm = 'UPI' THEN
    v_cash := 0;
    v_upi := LEAST(v_net_total, GREATEST(0, COALESCE(p_paid_upi_paise, 0)));
  ELSE
    v_cash := LEAST(v_net_total, GREATEST(0, COALESCE(p_paid_cash_paise, 0)));
    v_upi := LEAST(GREATEST(0, v_net_total - v_cash), GREATEST(0, COALESCE(p_paid_upi_paise, 0)));
  END IF;

  v_paid := v_cash + v_upi;
  v_due_total := GREATEST(0, v_net_total - v_paid);

  v_pay_status := CASE
    WHEN v_net_total = 0 OR v_paid >= v_net_total THEN 'PAID'
    WHEN v_paid > 0 THEN 'PARTIAL'
    ELSE 'UNPAID'
  END;
  v_pay_method := CASE
    WHEN v_cash > 0 AND v_upi > 0 THEN 'CASH_AND_UPI'
    WHEN v_cash > 0 THEN 'CASH'
    WHEN v_upi > 0 THEN 'UPI'
    ELSE 'UNPAID'
  END;

  DELETE FROM public.invoice_dues WHERE sale_id = p_sale_id;

  IF v_due_total > 0 THEN
    FOR v_due_entry IN SELECT * FROM jsonb_array_elements(COALESCE(p_due_entries, '[]'::jsonb))
    LOOP
      v_due_name := TRIM(COALESCE(v_due_entry->>'customer_name', ''));
      v_due_phone := TRIM(COALESCE(v_due_entry->>'customer_phone', ''));
      v_due_amt := GREATEST(0, COALESCE((v_due_entry->>'due_amount_paise')::BIGINT, 0));

      IF v_due_name = '' THEN
        RAISE EXCEPTION 'Each due entry must have a customer name';
      END IF;
      IF v_due_amt <= 0 THEN
        RAISE EXCEPTION 'Each due entry must have a positive due amount';
      END IF;

      INSERT INTO public.invoice_dues (
        created_by, sale_id, customer_name, customer_phone, due_amount_paise, paid_amount_paise, status
      ) VALUES (
        v_uid, p_sale_id, v_due_name, v_due_phone, v_due_amt, 0, 'UNPAID'
      );

      v_due_sum := v_due_sum + v_due_amt;
      v_due_count := v_due_count + 1;
      IF v_due_count = 1 THEN
        v_cust_name := v_due_name;
        v_cust_phone := v_due_phone;
      END IF;
    END LOOP;

    IF v_due_count = 0 THEN
      IF NULLIF(TRIM(COALESCE(p_customer_name, '')), '') IS NOT NULL THEN
        v_cust_name := TRIM(p_customer_name);
        v_cust_phone := TRIM(COALESCE(p_customer_phone, ''));
        INSERT INTO public.invoice_dues (
          created_by, sale_id, customer_name, customer_phone, due_amount_paise, paid_amount_paise, status
        ) VALUES (
          v_uid, p_sale_id, v_cust_name, v_cust_phone, v_due_total, 0, 'UNPAID'
        );
        v_due_sum := v_due_total;
        v_due_count := 1;
      ELSE
        RAISE EXCEPTION 'Please enter at least one due entry matching the Due Amount';
      END IF;
    END IF;

    IF v_due_sum <> v_due_total THEN
      RAISE EXCEPTION 'Sum of due entries (% paise) must equal invoice Due Amount (% paise)',
        v_due_sum, v_due_total;
    END IF;
  END IF;

  v_cust_name := COALESCE(
    CASE WHEN v_due_count = 1 THEN v_cust_name ELSE NULLIF(TRIM(p_customer_name), '') END,
    v_sale.customer_name_snapshot
  );
  v_cust_phone := COALESCE(
    CASE WHEN v_due_count = 1 THEN NULLIF(v_cust_phone, '') ELSE NULLIF(TRIM(p_customer_phone), '') END,
    v_sale.customer_phone_snapshot
  );

  UPDATE public.sales
  SET returned_amount_paise = returned_amount_paise + v_total_ret_val,
      free_bottle_charge_paise = GREATEST(0, free_bottle_charge_paise - v_total_free_ret_val),
      total_revenue_paise = v_net_total,
      cogs_paise = GREATEST(0, cogs_paise - v_total_cogs_red),
      payment_status = v_pay_status,
      payment_method = v_pay_method,
      paid_cash_paise = v_cash,
      paid_upi_paise = v_upi,
      customer_name_snapshot = v_cust_name,
      customer_phone_snapshot = v_cust_phone,
      updated_at = now()
  WHERE id = p_sale_id;

  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (
    v_uid,
    'Distributor User',
    'CONFIRM_LOADED_INVOICE',
    'sale',
    p_sale_id,
    'Confirmed invoice ' || v_sale.invoice_no || ' (' || v_cust_name || ') · ' || v_pay_status || ' (' || v_pay_method || ')'
  );

  SELECT * INTO v_row FROM public.sales WHERE id = p_sale_id;
  RETURN v_row;
END;
$$;
