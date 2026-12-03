-- ============================================================================
-- AquaLedger Beverage Distribution Management System
-- Migration 0002: Transactional Ledger RPCs & Optional Sample Seed RPC
-- All functions run with SECURITY INVOKER so PostgreSQL RLS is always enforced.
-- ============================================================================

-- Internal helper to ensure business_settings exists for current user
CREATE OR REPLACE FUNCTION public.ensure_user_settings()
RETURNS public.business_settings
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_row public.business_settings;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  INSERT INTO public.business_settings (created_by)
  VALUES (v_uid)
  ON CONFLICT (created_by) DO NOTHING;

  SELECT * INTO v_row FROM public.business_settings WHERE created_by = v_uid LIMIT 1;
  RETURN v_row;
END;
$$;

-- Helper: compute effective unit cost per bottle (paise)
CREATE OR REPLACE FUNCTION public.get_effective_unit_cost_per_bottle(p_product_id UUID)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_settings public.business_settings;
  v_bal public.inventory_balances;
  v_prod public.products;
BEGIN
  v_settings := public.ensure_user_settings();
  SELECT * INTO v_bal FROM public.inventory_balances WHERE product_id = p_product_id;
  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  IF v_settings.costing_policy = 'LAST_PURCHASE_COST' AND v_bal.last_cost_per_bottle_paise IS NOT NULL AND v_bal.last_cost_per_bottle_paise > 0 THEN
    RETURN v_bal.last_cost_per_bottle_paise;
  END IF;

  IF v_bal.avg_cost_per_bottle_paise IS NOT NULL AND v_bal.avg_cost_per_bottle_paise > 0 THEN
    RETURN v_bal.avg_cost_per_bottle_paise;
  END IF;

  RETURN ROUND(v_prod.purchase_price_paise::NUMERIC / GREATEST(1, v_prod.bottles_per_case));
END;
$$;

-- Helper: apply stock movement + update inventory_balances atomically
CREATE OR REPLACE FUNCTION public.apply_stock_movement(
  p_product_id UUID,
  p_movement_type TEXT,
  p_quantity_input INTEGER,
  p_unit_input TEXT,
  p_delta_bottles INTEGER,
  p_unit_cost_per_bottle BIGINT,
  p_source_type TEXT,
  p_source_id UUID,
  p_movement_date DATE,
  p_import_batch_id UUID DEFAULT NULL,
  p_reason TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_settings public.business_settings;
  v_bal public.inventory_balances;
  v_prod public.products;
  v_curr INTEGER := 0;
  v_next INTEGER;
  v_cost BIGINT;
  v_next_avg BIGINT;
  v_next_last BIGINT;
  v_mv_id UUID;
  v_actor TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_settings := public.ensure_user_settings();
  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product % not found or unauthorized', p_product_id;
  END IF;

  SELECT * INTO v_bal FROM public.inventory_balances WHERE product_id = p_product_id FOR UPDATE;
  IF FOUND THEN
    v_curr := v_bal.current_bottles;
  END IF;

  v_next := v_curr + p_delta_bottles;
  IF p_delta_bottles < 0 AND v_next < 0 AND v_settings.negative_stock_policy = 'BLOCK' AND p_movement_type <> 'REVERSAL' THEN
    RAISE EXCEPTION 'Insufficient godown stock for %: available % bottles, attempted outflow % bottles.',
      v_prod.name, v_curr, ABS(p_delta_bottles);
  END IF;

  v_cost := COALESCE(p_unit_cost_per_bottle, public.get_effective_unit_cost_per_bottle(p_product_id));
  SELECT COALESCE(NULLIF(full_name, ''), email, 'Distributor User') INTO v_actor FROM public.profiles WHERE id = v_uid;

  INSERT INTO public.stock_movements (
    created_by, product_id, movement_type, quantity_input, unit_input,
    delta_bottles, unit_cost_paise, source_type, source_id, movement_date,
    actor, import_batch_id, reason
  ) VALUES (
    v_uid, p_product_id, p_movement_type, p_quantity_input, p_unit_input,
    p_delta_bottles, v_cost, p_source_type, p_source_id, p_movement_date,
    COALESCE(v_actor, 'Distributor User'), p_import_batch_id, COALESCE(p_reason, '')
  )
  RETURNING id INTO v_mv_id;

  v_next_avg := COALESCE(v_bal.avg_cost_per_bottle_paise, v_cost);
  v_next_last := COALESCE(v_bal.last_cost_per_bottle_paise, v_cost);

  IF p_delta_bottles > 0 AND p_unit_cost_per_bottle IS NOT NULL THEN
    IF p_movement_type IN ('PURCHASE_RECEIPT', 'OPENING_BALANCE') THEN
      v_next_avg := ROUND(
        ((GREATEST(0, v_curr)::NUMERIC * COALESCE(v_bal.avg_cost_per_bottle_paise, p_unit_cost_per_bottle))
        + (p_delta_bottles::NUMERIC * p_unit_cost_per_bottle))
        / GREATEST(1, GREATEST(0, v_curr) + p_delta_bottles)
      );
      IF p_unit_cost_per_bottle > 0 THEN
        v_next_last := p_unit_cost_per_bottle;
      END IF;
    ELSIF p_movement_type = 'COMPANY_FREE_RECEIPT' AND v_settings.company_free_cost_policy = 'ZERO_COST' THEN
      v_next_avg := ROUND(
        (GREATEST(0, v_curr)::NUMERIC * COALESCE(v_bal.avg_cost_per_bottle_paise, 0))
        / GREATEST(1, GREATEST(0, v_curr) + p_delta_bottles)
      );
    END IF;
  END IF;

  INSERT INTO public.inventory_balances (
    product_id, created_by, current_bottles, avg_cost_per_bottle_paise, last_cost_per_bottle_paise
  ) VALUES (
    p_product_id, v_uid, v_next, v_next_avg, v_next_last
  )
  ON CONFLICT (product_id) DO UPDATE SET
    current_bottles = EXCLUDED.current_bottles,
    avg_cost_per_bottle_paise = EXCLUDED.avg_cost_per_bottle_paise,
    last_cost_per_bottle_paise = EXCLUDED.last_cost_per_bottle_paise,
    updated_at = now();

  RETURN v_mv_id;
END;
$$;

-- RPC: Stock Adjustment / Opening Balance
CREATE OR REPLACE FUNCTION public.record_stock_adjustment(
  p_product_id UUID,
  p_direction TEXT,
  p_quantity INTEGER,
  p_unit TEXT,
  p_movement_type TEXT DEFAULT NULL,
  p_movement_date DATE DEFAULT CURRENT_DATE,
  p_reason TEXT DEFAULT '',
  p_unit_cost_paise BIGINT DEFAULT NULL,
  p_import_batch_id UUID DEFAULT NULL
)
RETURNS public.stock_movements
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prod public.products;
  v_bottles INTEGER;
  v_delta INTEGER;
  v_type TEXT;
  v_cost_per_btl BIGINT;
  v_mv_id UUID;
  v_row public.stock_movements;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_quantity <= 0 THEN RAISE EXCEPTION 'Quantity must be positive'; END IF;

  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;

  v_bottles := CASE WHEN p_unit = 'CASE' THEN p_quantity * v_prod.bottles_per_case ELSE p_quantity END;
  v_delta := CASE WHEN p_direction = 'OUTBOUND' THEN -v_bottles ELSE v_bottles END;
  v_type := COALESCE(p_movement_type, CASE WHEN p_direction = 'OPENING_BALANCE' THEN 'OPENING_BALANCE' ELSE 'ADJUSTMENT' END);

  IF p_unit_cost_paise IS NOT NULL THEN
    v_cost_per_btl := CASE WHEN p_unit = 'CASE' THEN ROUND(p_unit_cost_paise::NUMERIC / GREATEST(1, v_prod.bottles_per_case)) ELSE p_unit_cost_paise END;
  ELSIF v_type = 'OPENING_BALANCE' THEN
    v_cost_per_btl := ROUND(v_prod.purchase_price_paise::NUMERIC / GREATEST(1, v_prod.bottles_per_case));
  END IF;

  v_mv_id := public.apply_stock_movement(
    p_product_id, v_type, p_quantity, p_unit, v_delta, v_cost_per_btl,
    CASE WHEN v_type = 'OPENING_BALANCE' THEN 'OPENING_BALANCE' ELSE 'MANUAL_ADJUSTMENT' END,
    NULL, p_movement_date, p_import_batch_id, p_reason
  );

  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (v_uid, 'Distributor User', 'STOCK_ADJUSTMENT', 'stock_movement', v_mv_id, v_type || ': ' || v_delta || ' bottles for ' || v_prod.name);

  SELECT * INTO v_row FROM public.stock_movements WHERE id = v_mv_id;
  RETURN v_row;
END;
$$;

-- RPC: Record Purchase (Draft or Immediate Receive)
CREATE OR REPLACE FUNCTION public.record_purchase(
  p_supplier_name TEXT,
  p_purchase_date DATE,
  p_receive_immediately BOOLEAN,
  p_items JSONB,
  p_reference_no TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT '',
  p_import_batch_id UUID DEFAULT NULL,
  p_source_fingerprint TEXT DEFAULT NULL
)
RETURNS public.purchases
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_ref TEXT;
  v_pur_id UUID;
  v_total BIGINT := 0;
  v_item JSONB;
  v_prod public.products;
  v_qty INTEGER;
  v_unit TEXT;
  v_cost BIGINT;
  v_bottles INTEGER;
  v_line_total BIGINT;
  v_cost_per_btl BIGINT;
  v_row public.purchases;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  v_ref := COALESCE(NULLIF(TRIM(p_reference_no), ''), 'PUR-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || floor(random()*90+10)::text);

  INSERT INTO public.purchases (
    created_by, reference_no, supplier_name, purchase_date, status, total_paise, notes,
    import_batch_id, source_fingerprint, received_at
  ) VALUES (
    v_uid, v_ref, TRIM(p_supplier_name), p_purchase_date,
    CASE WHEN p_receive_immediately THEN 'RECEIVED' ELSE 'DRAFT' END,
    0, COALESCE(p_notes, ''), p_import_batch_id, p_source_fingerprint,
    CASE WHEN p_receive_immediately THEN now() ELSE NULL END
  )
  RETURNING id INTO v_pur_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::UUID;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
    v_qty := (v_item->>'quantity')::INTEGER;
    v_unit := COALESCE(v_item->>'unit', 'CASE');
    v_cost := (v_item->>'unit_cost_paise')::BIGINT;
    v_bottles := CASE WHEN v_unit = 'CASE' THEN v_qty * v_prod.bottles_per_case ELSE v_qty END;
    v_line_total := v_qty::BIGINT * v_cost;
    v_total := v_total + v_line_total;
    v_cost_per_btl := CASE WHEN v_unit = 'CASE' THEN ROUND(v_cost::NUMERIC / GREATEST(1, v_prod.bottles_per_case)) ELSE v_cost END;

    INSERT INTO public.purchase_items (
      created_by, purchase_id, product_id, quantity, unit, normalized_bottles,
      unit_cost_paise, line_total_paise, received_bottles
    ) VALUES (
      v_uid, v_pur_id, v_prod.id, v_qty, v_unit, v_bottles,
      v_cost, v_line_total, CASE WHEN p_receive_immediately THEN v_bottles ELSE 0 END
    );

    IF p_receive_immediately THEN
      PERFORM public.apply_stock_movement(
        v_prod.id, 'PURCHASE_RECEIPT', v_qty, v_unit, v_bottles, v_cost_per_btl,
        'PURCHASE', v_pur_id, p_purchase_date, p_import_batch_id,
        'Purchase ' || v_ref || ' from ' || TRIM(p_supplier_name)
      );
    END IF;
  END LOOP;

  UPDATE public.purchases SET total_paise = v_total WHERE id = v_pur_id;

  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (v_uid, 'Distributor User', CASE WHEN p_receive_immediately THEN 'CREATE_AND_RECEIVE_PURCHASE' ELSE 'CREATE_DRAFT_PURCHASE' END, 'purchase', v_pur_id, 'Purchase ' || v_ref || ' (' || TRIM(p_supplier_name) || ')');

  SELECT * INTO v_row FROM public.purchases WHERE id = v_pur_id;
  RETURN v_row;
END;
$$;

-- RPC: Mark Draft Purchase as Received
CREATE OR REPLACE FUNCTION public.receive_purchase(p_purchase_id UUID)
RETURNS public.purchases
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_pur public.purchases;
  v_pi RECORD;
  v_cost_per_btl BIGINT;
  v_row public.purchases;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT * INTO v_pur FROM public.purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found'; END IF;
  IF v_pur.status <> 'DRAFT' THEN RAISE EXCEPTION 'Only DRAFT purchases can be received'; END IF;

  FOR v_pi IN
    SELECT pi.*, p.bottles_per_case
    FROM public.purchase_items pi
    JOIN public.products p ON p.id = pi.product_id
    WHERE pi.purchase_id = p_purchase_id
  LOOP
    v_cost_per_btl := CASE WHEN v_pi.unit = 'CASE' THEN ROUND(v_pi.unit_cost_paise::NUMERIC / GREATEST(1, v_pi.bottles_per_case)) ELSE v_pi.unit_cost_paise END;
    UPDATE public.purchase_items SET received_bottles = v_pi.normalized_bottles WHERE id = v_pi.id;
    PERFORM public.apply_stock_movement(
      v_pi.product_id, 'PURCHASE_RECEIPT', v_pi.quantity, v_pi.unit, v_pi.normalized_bottles,
      v_cost_per_btl, 'PURCHASE', p_purchase_id, v_pur.purchase_date, v_pur.import_batch_id,
      'Received purchase ' || v_pur.reference_no
    );
  END LOOP;

  UPDATE public.purchases SET status = 'RECEIVED', received_at = now() WHERE id = p_purchase_id;
  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (v_uid, 'Distributor User', 'RECEIVE_PURCHASE', 'purchase', p_purchase_id, 'Marked purchase ' || v_pur.reference_no || ' received');

  SELECT * INTO v_row FROM public.purchases WHERE id = p_purchase_id;
  RETURN v_row;
END;
$$;

-- RPC: Record Sale (Paid + Free separated cleanly)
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
  p_source_fingerprint TEXT DEFAULT NULL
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

  UPDATE public.sales
  SET subtotal_paise = v_sub, discount_paise = v_disc_total, total_revenue_paise = v_rev_total, cogs_paise = v_cogs_total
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
  VALUES (v_uid, 'Distributor User', CASE WHEN p_reporting_only THEN 'RECORD_HISTORICAL_SALE' ELSE 'RECORD_SALE' END, 'sale', v_sale_id, 'Recorded sale ' || v_inv || ' (' || v_cust_name || ')');

  SELECT * INTO v_row FROM public.sales WHERE id = v_sale_id;
  RETURN v_row;
END;
$$;

-- RPC: Record Scheme Fulfilment (Company->Distributor or Distributor->Customer)
CREATE OR REPLACE FUNCTION public.record_scheme_fulfilment(
  p_direction TEXT,
  p_party_name TEXT,
  p_product_id UUID,
  p_quantity INTEGER,
  p_unit TEXT,
  p_fulfilment_date DATE,
  p_scheme_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT '',
  p_import_batch_id UUID DEFAULT NULL,
  p_source_fingerprint TEXT DEFAULT NULL
)
RETURNS public.scheme_fulfilments
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_settings public.business_settings;
  v_prod public.products;
  v_bottles INTEGER;
  v_delta INTEGER;
  v_cost_treat TEXT;
  v_mv_type TEXT;
  v_ful_id UUID;
  v_row public.scheme_fulfilments;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  v_settings := public.ensure_user_settings();
  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;

  v_bottles := CASE WHEN p_unit = 'CASE' THEN p_quantity * v_prod.bottles_per_case ELSE p_quantity END;
  v_cost_treat := CASE WHEN p_direction = 'COMPANY_TO_DISTRIBUTOR' THEN v_settings.company_free_cost_policy ELSE 'ZERO_PAID_REVENUE' END;

  INSERT INTO public.scheme_fulfilments (
    created_by, scheme_id, direction, party_name, product_id, quantity, unit,
    normalized_bottles, fulfilment_date, cost_treatment, notes, import_batch_id, source_fingerprint
  ) VALUES (
    v_uid, p_scheme_id, p_direction, TRIM(p_party_name), p_product_id, p_quantity, p_unit,
    v_bottles, p_fulfilment_date, v_cost_treat, COALESCE(p_notes, ''), p_import_batch_id, p_source_fingerprint
  )
  RETURNING id INTO v_ful_id;

  v_delta := CASE WHEN p_direction = 'COMPANY_TO_DISTRIBUTOR' THEN v_bottles ELSE -v_bottles END;
  v_mv_type := CASE WHEN p_direction = 'COMPANY_TO_DISTRIBUTOR' THEN 'COMPANY_FREE_RECEIPT' ELSE 'CUSTOMER_FREE_ITEM' END;

  PERFORM public.apply_stock_movement(
    p_product_id, v_mv_type, p_quantity, p_unit, v_delta,
    CASE WHEN p_direction = 'COMPANY_TO_DISTRIBUTOR' AND v_cost_treat = 'ZERO_COST' THEN 0 ELSE NULL END,
    'SCHEME_FULFILMENT', v_ful_id, p_fulfilment_date, p_import_batch_id,
    CASE WHEN p_direction = 'COMPANY_TO_DISTRIBUTOR' THEN 'Company promo stock from ' || TRIM(p_party_name)
         ELSE 'Customer free stock to ' || TRIM(p_party_name) || ' (No paid revenue)' END
  );

  SELECT * INTO v_row FROM public.scheme_fulfilments WHERE id = v_ful_id;
  RETURN v_row;
END;
$$;

-- RPC: Record Sales Return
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
  p_import_batch_id UUID DEFAULT NULL
)
RETURNS public.returns
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_prod public.products;
  v_bottles INTEGER;
  v_ret_no TEXT;
  v_ret_id UUID;
  v_row public.returns;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;

  v_bottles := CASE WHEN p_unit = 'CASE' THEN p_quantity * v_prod.bottles_per_case ELSE p_quantity END;
  v_ret_no := COALESCE(NULLIF(TRIM(p_return_no), ''), 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS'));

  INSERT INTO public.returns (
    created_by, return_no, sale_id, customer_id, product_id, quantity, unit,
    normalized_bottles, condition, refund_paise, return_date, reason, import_batch_id
  ) VALUES (
    v_uid, v_ret_no, p_sale_id, p_customer_id, p_product_id, p_quantity, p_unit,
    v_bottles, p_condition, GREATEST(0, COALESCE(p_refund_paise, 0)), p_return_date, COALESCE(p_reason, ''), p_import_batch_id
  )
  RETURNING id INTO v_ret_id;

  IF p_condition = 'RESALABLE' THEN
    PERFORM public.apply_stock_movement(
      p_product_id, 'SALES_RETURN', p_quantity, p_unit, v_bottles, NULL,
      'SALES_RETURN', v_ret_id, p_return_date, p_import_batch_id,
      'Resalable return ' || v_ret_no || ': ' || COALESCE(p_reason, '')
    );
  END IF;

  SELECT * INTO v_row FROM public.returns WHERE id = v_ret_id;
  RETURN v_row;
END;
$$;

-- RPC: Reverse Import Batch
CREATE OR REPLACE FUNCTION public.reverse_import_batch(p_batch_id UUID)
RETURNS public.excel_import_batches
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_batch public.excel_import_batches;
  v_mv RECORD;
  v_row public.excel_import_batches;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT * INTO v_batch FROM public.excel_import_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Import batch not found'; END IF;
  IF v_batch.status = 'REVERSED' THEN RAISE EXCEPTION 'Batch already reversed'; END IF;

  FOR v_mv IN SELECT * FROM public.stock_movements WHERE import_batch_id = p_batch_id LOOP
    INSERT INTO public.stock_movements (
      created_by, product_id, movement_type, quantity_input, unit_input,
      delta_bottles, unit_cost_paise, source_type, source_id, movement_date,
      actor, import_batch_id, reason
    ) VALUES (
      v_mv.created_by, v_mv.product_id, 'REVERSAL', v_mv.quantity_input, v_mv.unit_input,
      -v_mv.delta_bottles, 0, 'BATCH_REVERSAL', p_batch_id, CURRENT_DATE,
      'Distributor Admin', p_batch_id, 'Reversal of Batch ' || p_batch_id
    );

    UPDATE public.inventory_balances
    SET current_bottles = current_bottles - v_mv.delta_bottles, updated_at = now()
    WHERE product_id = v_mv.product_id;
  END LOOP;

  UPDATE public.purchases SET status = 'CANCELLED' WHERE import_batch_id = p_batch_id;
  UPDATE public.sales SET status = 'CANCELLED' WHERE import_batch_id = p_batch_id;
  DELETE FROM public.expenses WHERE import_batch_id = p_batch_id;
  UPDATE public.excel_import_rows SET status = 'REVERSED' WHERE batch_id = p_batch_id AND status = 'IMPORTED';
  UPDATE public.excel_import_batches SET status = 'REVERSED', reversed_at = now() WHERE id = p_batch_id;

  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (v_uid, 'Distributor Admin', 'REVERSE_IMPORT_BATCH', 'excel_import_batch', p_batch_id, 'Reversed batch ' || v_batch.filename);

  SELECT * INTO v_row FROM public.excel_import_batches WHERE id = p_batch_id;
  RETURN v_row;
END;
$$;

-- RPC: Optional Idempotent Sample Starter Data for Newly Signed-In Distributor
CREATE OR REPLACE FUNCTION public.seed_distributor_demo_data()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_cnt INTEGER;
  v_p1 UUID; v_p2 UUID; v_p3 UUID; v_p4 UUID; v_p5 UUID; v_p6 UUID;
  v_c1 UUID; v_c2 UUID;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  PERFORM public.ensure_user_settings();

  SELECT COUNT(*) INTO v_cnt FROM public.products WHERE created_by = v_uid;
  IF v_cnt > 0 THEN
    RETURN 0;
  END IF;

  INSERT INTO public.products (created_by, sku, barcode, name, brand, category, bottles_per_case, purchase_price_paise, selling_price_paise, low_stock_threshold_cases)
  VALUES
    (v_uid, 'CD-TU-750', '8901764012011', 'Thums Up 750ml PET', 'Thums Up', 'Cool Drinks', 24, 62000, 74000, 15) RETURNING id INTO v_p1;
  INSERT INTO public.products (created_by, sku, barcode, name, brand, category, bottles_per_case, purchase_price_paise, selling_price_paise, low_stock_threshold_cases)
  VALUES
    (v_uid, 'CD-SP-750', '8901764022010', 'Sprite 750ml PET', 'Sprite', 'Cool Drinks', 24, 61000, 73000, 15) RETURNING id INTO v_p2;
  INSERT INTO public.products (created_by, sku, barcode, name, brand, category, bottles_per_case, purchase_price_paise, selling_price_paise, low_stock_threshold_cases)
  VALUES
    (v_uid, 'CD-CK-250', '8901764032507', 'Coca-Cola 250ml PET', 'Coca-Cola', 'Cool Drinks', 24, 38000, 46000, 20) RETURNING id INTO v_p3;
  INSERT INTO public.products (created_by, sku, barcode, name, brand, category, bottles_per_case, purchase_price_paise, selling_price_paise, low_stock_threshold_cases)
  VALUES
    (v_uid, 'WT-KN-1000', '8901764051003', 'Kinley Drinking Water 1L', 'Kinley', 'Water', 12, 14000, 19000, 25) RETURNING id INTO v_p4;
  INSERT INTO public.products (created_by, sku, barcode, name, brand, category, bottles_per_case, purchase_price_paise, selling_price_paise, low_stock_threshold_cases)
  VALUES
    (v_uid, 'JC-MZ-600', '8901764076006', 'Maaza Mango 600ml PET', 'Maaza', 'Juice', 24, 66000, 78000, 12) RETURNING id INTO v_p5;
  INSERT INTO public.products (created_by, sku, barcode, name, brand, category, bottles_per_case, purchase_price_paise, selling_price_paise, low_stock_threshold_cases)
  VALUES
    (v_uid, 'WT-SD-600', '8901764096004', 'Kinley Club Soda 750ml', 'Kinley', 'Soda & Mixers', 12, 16000, 21000, 15) RETURNING id INTO v_p6;

  INSERT INTO public.customers (created_by, code, name, shop_name, phone, area)
  VALUES (v_uid, 'RET-001', 'Kiran Kumar', 'Sri Balaji Super Market', '9848112233', 'Madhapur Main Rd') RETURNING id INTO v_c1;
  INSERT INTO public.customers (created_by, code, name, shop_name, phone, area)
  VALUES (v_uid, 'RET-002', 'Mohan Rao', 'Annapurna Tiffins & Bakers', '9849055667', 'Kukatpally Bus Stop') RETURNING id INTO v_c2;

  PERFORM public.record_stock_adjustment(v_p1, 'OPENING_BALANCE', 40, 'CASE', 'OPENING_BALANCE', CURRENT_DATE - 10, 'Initial Opening Balance');
  PERFORM public.record_stock_adjustment(v_p2, 'OPENING_BALANCE', 32, 'CASE', 'OPENING_BALANCE', CURRENT_DATE - 10, 'Initial Opening Balance');
  PERFORM public.record_stock_adjustment(v_p3, 'OPENING_BALANCE', 50, 'CASE', 'OPENING_BALANCE', CURRENT_DATE - 10, 'Initial Opening Balance');
  PERFORM public.record_stock_adjustment(v_p4, 'OPENING_BALANCE', 65, 'CASE', 'OPENING_BALANCE', CURRENT_DATE - 10, 'Initial Opening Balance');
  PERFORM public.record_stock_adjustment(v_p5, 'OPENING_BALANCE', 18, 'CASE', 'OPENING_BALANCE', CURRENT_DATE - 10, 'Initial Opening Balance');
  PERFORM public.record_stock_adjustment(v_p6, 'OPENING_BALANCE', 12, 'CASE', 'OPENING_BALANCE', CURRENT_DATE - 10, 'Initial Opening Balance');

  PERFORM public.record_purchase(
    'Hindustan Coca-Cola Beverages Pvt Ltd',
    CURRENT_DATE - 5,
    true,
    jsonb_build_array(
      jsonb_build_object('product_id', v_p1, 'quantity', 25, 'unit', 'CASE', 'unit_cost_paise', 62000),
      jsonb_build_object('product_id', v_p2, 'quantity', 15, 'unit', 'CASE', 'unit_cost_paise', 61000)
    ),
    'PUR-2026-101',
    'Weekly truckload receipt'
  );

  PERFORM public.record_sale(
    v_c1,
    'Sri Balaji Super Market',
    CURRENT_DATE,
    jsonb_build_array(
      jsonb_build_object('product_id', v_p1, 'paid_qty', 10, 'paid_unit', 'CASE', 'free_qty', 1, 'free_unit', 'CASE', 'unit_price_paise', 74000),
      jsonb_build_object('product_id', v_p4, 'paid_qty', 12, 'paid_unit', 'CASE', 'free_qty', 0, 'free_unit', 'CASE', 'unit_price_paise', 19000)
    ),
    'INV-2026-041',
    false,
    15000,
    'Morning route dispatch'
  );

  INSERT INTO public.expenses (created_by, category, description, amount_paise, expense_date, reference_no)
  VALUES
    (v_uid, 'Tempo Diesel & Fuel', 'Delivery van diesel refill', 280000, CURRENT_DATE - 1, 'EXP-101'),
    (v_uid, 'Loading & Unloading Labour', 'Godown hamali charges', 145000, CURRENT_DATE, 'EXP-102');

  RETURN 6;
END;
$$;
