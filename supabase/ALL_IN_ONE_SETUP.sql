-- ============================================================================
-- AquaLedger Beverage Distribution Management System
-- Migration 0001: Core PostgreSQL Schema, Constraints, Indexes, Triggers & RLS
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Shared updated_at trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. User Profiles & Role Management (Invitation-Only Auth)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  organization_name TEXT NOT NULL DEFAULT 'Sri Srinivasam Enterprises',
  role TEXT NOT NULL DEFAULT 'operator' CHECK (role IN ('admin', 'operator', 'viewer')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Helper functions for RLS (SECURITY DEFINER to safely inspect profiles without recursion)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_active = true
  );
$$;

-- Automatically provision profile row when a user is invited/created in Supabase Auth.
-- The first provisioned user automatically receives 'admin' role; subsequent users default to 'operator'.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing_count INTEGER;
  assigned_role TEXT;
BEGIN
  SELECT COUNT(*) INTO existing_count FROM public.profiles;
  IF existing_count = 0 THEN
    assigned_role := 'admin';
  ELSE
    assigned_role := 'operator';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(COALESCE(NEW.email, 'User'), '@', 1)),
    assigned_role
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill profiles for any auth.users that already existed prior to running this migration
INSERT INTO public.profiles (id, email, full_name, role)
SELECT
  u.id,
  COALESCE(u.email, ''),
  COALESCE(u.raw_user_meta_data->>'full_name', split_part(COALESCE(u.email, 'User'), '@', 1)),
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM public.profiles) AND ROW_NUMBER() OVER (ORDER BY u.created_at) = 1
      THEN 'admin'
    ELSE 'operator'
  END
FROM auth.users u
WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Business Settings (per distributor user/tenant)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL DEFAULT 'Sri Srinivasam Enterprises',
  currency_symbol TEXT NOT NULL DEFAULT '₹',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  costing_policy TEXT NOT NULL DEFAULT 'WEIGHTED_AVERAGE' CHECK (costing_policy IN ('WEIGHTED_AVERAGE', 'LAST_PURCHASE_COST')),
  delivery_policy TEXT NOT NULL DEFAULT 'CUSTOMER_CHARGE' CHECK (delivery_policy IN ('CUSTOMER_CHARGE', 'DISTRIBUTOR_EXPENSE', 'DISABLED')),
  negative_stock_policy TEXT NOT NULL DEFAULT 'BLOCK' CHECK (negative_stock_policy IN ('BLOCK', 'ALLOW_WITH_WARNING')),
  historical_sales_mode TEXT NOT NULL DEFAULT 'REPORTING_ONLY' CHECK (historical_sales_mode IN ('REPORTING_ONLY', 'AFFECT_STOCK')),
  company_free_cost_policy TEXT NOT NULL DEFAULT 'ZERO_COST' CHECK (company_free_cost_policy IN ('ZERO_COST', 'ALLOCATED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (created_by)
);

DROP TRIGGER IF EXISTS trg_business_settings_updated_at ON public.business_settings;
CREATE TRIGGER trg_business_settings_updated_at
  BEFORE UPDATE ON public.business_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Master Data: Products, Customers, Suppliers
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  barcode TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Cool Drinks',
  unit_label TEXT NOT NULL DEFAULT 'Case',
  base_unit_label TEXT NOT NULL DEFAULT 'Bottle',
  bottles_per_case INTEGER NOT NULL CHECK (bottles_per_case >= 1),
  purchase_price_paise BIGINT NOT NULL DEFAULT 0 CHECK (purchase_price_paise >= 0),
  selling_price_paise BIGINT NOT NULL DEFAULT 0 CHECK (selling_price_paise >= 0),
  low_stock_threshold_cases INTEGER NOT NULL DEFAULT 10 CHECK (low_stock_threshold_cases >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (created_by, sku)
);

DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  shop_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  gst_number TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (created_by, code)
);

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  contact_person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (created_by, code)
);

DROP TRIGGER IF EXISTS trg_suppliers_updated_at ON public.suppliers;
CREATE TRIGGER trg_suppliers_updated_at
  BEFORE UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Excel Import Batches & Templates (created before transactions for FK refs)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.import_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  destination_category TEXT NOT NULL,
  headers_signature TEXT NOT NULL,
  mappings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  stock_mode TEXT NOT NULL DEFAULT 'NONE',
  auto_approved BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);

DROP TRIGGER IF EXISTS trg_import_templates_updated_at ON public.import_templates;
CREATE TRIGGER trg_import_templates_updated_at
  BEFORE UPDATE ON public.import_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.excel_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'ASSISTED' CHECK (mode IN ('ASSISTED', 'AUTO_APPROVED')),
  status TEXT NOT NULL DEFAULT 'ANALYSED' CHECK (status IN ('ANALYSED', 'IMPORTED', 'PARTIAL', 'REVERSED', 'FAILED')),
  sheet_count INTEGER NOT NULL DEFAULT 0,
  total_rows INTEGER NOT NULL DEFAULT 0,
  imported_rows INTEGER NOT NULL DEFAULT 0,
  skipped_duplicates INTEGER NOT NULL DEFAULT 0,
  rejected_rows INTEGER NOT NULL DEFAULT 0,
  warning_rows INTEGER NOT NULL DEFAULT 0,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  template_id UUID REFERENCES public.import_templates(id) ON DELETE SET NULL,
  actor TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reversed_at TIMESTAMPTZ
);

DROP TRIGGER IF EXISTS trg_excel_import_batches_updated_at ON public.excel_import_batches;
CREATE TRIGGER trg_excel_import_batches_updated_at
  BEFORE UPDATE ON public.excel_import_batches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.excel_import_rows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES public.excel_import_batches(id) ON DELETE CASCADE,
  sheet_name TEXT NOT NULL,
  row_number INTEGER NOT NULL,
  destination_category TEXT NOT NULL,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  mapped_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('IMPORTED', 'DUPLICATE_SKIPPED', 'INVALID', 'REVERSED')),
  message TEXT NOT NULL DEFAULT '',
  target_entity_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. Purchases & Receiving
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  reference_no TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  purchase_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'RECEIVED', 'CANCELLED')),
  total_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_paise >= 0),
  notes TEXT NOT NULL DEFAULT '',
  import_batch_id UUID REFERENCES public.excel_import_batches(id) ON DELETE SET NULL,
  source_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  received_at TIMESTAMPTZ,
  UNIQUE (created_by, reference_no)
);

DROP TRIGGER IF EXISTS trg_purchases_updated_at ON public.purchases;
CREATE TRIGGER trg_purchases_updated_at
  BEFORE UPDATE ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.purchase_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  purchase_id UUID NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL CHECK (unit IN ('CASE', 'BOTTLE')),
  normalized_bottles INTEGER NOT NULL CHECK (normalized_bottles > 0),
  unit_cost_paise BIGINT NOT NULL CHECK (unit_cost_paise >= 0),
  line_total_paise BIGINT NOT NULL CHECK (line_total_paise >= 0),
  received_bottles INTEGER NOT NULL DEFAULT 0 CHECK (received_bottles >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 6. Sales, Schemes, Fulfilments & Returns
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.schemes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('COMPANY_TO_DISTRIBUTOR', 'DISTRIBUTOR_TO_CUSTOMER')),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  buy_qty INTEGER NOT NULL CHECK (buy_qty > 0),
  buy_unit TEXT NOT NULL DEFAULT 'CASE' CHECK (buy_unit IN ('CASE', 'BOTTLE')),
  free_qty INTEGER NOT NULL CHECK (free_qty > 0),
  free_unit TEXT NOT NULL DEFAULT 'BOTTLE' CHECK (free_unit IN ('CASE', 'BOTTLE')),
  free_product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'EXPIRED')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_schemes_updated_at ON public.schemes;
CREATE TRIGGER trg_schemes_updated_at
  BEFORE UPDATE ON public.schemes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  invoice_no TEXT NOT NULL,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name_snapshot TEXT NOT NULL,
  sale_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED', 'REPORTING_ONLY', 'CANCELLED')),
  subtotal_paise BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_paise >= 0),
  discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  delivery_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (delivery_amount_paise >= 0),
  total_revenue_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_revenue_paise >= 0),
  cogs_paise BIGINT NOT NULL DEFAULT 0 CHECK (cogs_paise >= 0),
  notes TEXT NOT NULL DEFAULT '',
  import_batch_id UUID REFERENCES public.excel_import_batches(id) ON DELETE SET NULL,
  source_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (created_by, invoice_no)
);

DROP TRIGGER IF EXISTS trg_sales_updated_at ON public.sales;
CREATE TRIGGER trg_sales_updated_at
  BEFORE UPDATE ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.sale_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  sale_id UUID NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  paid_qty INTEGER NOT NULL DEFAULT 0 CHECK (paid_qty >= 0),
  paid_unit TEXT NOT NULL DEFAULT 'CASE' CHECK (paid_unit IN ('CASE', 'BOTTLE')),
  paid_bottles INTEGER NOT NULL DEFAULT 0 CHECK (paid_bottles >= 0),
  free_qty INTEGER NOT NULL DEFAULT 0 CHECK (free_qty >= 0),
  free_unit TEXT NOT NULL DEFAULT 'CASE' CHECK (free_unit IN ('CASE', 'BOTTLE')),
  free_bottles INTEGER NOT NULL DEFAULT 0 CHECK (free_bottles >= 0),
  unit_price_paise BIGINT NOT NULL DEFAULT 0 CHECK (unit_price_paise >= 0),
  discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  line_revenue_paise BIGINT NOT NULL DEFAULT 0 CHECK (line_revenue_paise >= 0),
  cost_snapshot_paise BIGINT NOT NULL DEFAULT 0 CHECK (cost_snapshot_paise >= 0),
  scheme_id UUID REFERENCES public.schemes(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scheme_fulfilments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  scheme_id UUID REFERENCES public.schemes(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('COMPANY_TO_DISTRIBUTOR', 'DISTRIBUTOR_TO_CUSTOMER')),
  party_name TEXT NOT NULL,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL CHECK (unit IN ('CASE', 'BOTTLE')),
  normalized_bottles INTEGER NOT NULL CHECK (normalized_bottles > 0),
  fulfilment_date DATE NOT NULL,
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  cost_treatment TEXT NOT NULL DEFAULT 'ZERO_COST',
  notes TEXT NOT NULL DEFAULT '',
  import_batch_id UUID REFERENCES public.excel_import_batches(id) ON DELETE SET NULL,
  source_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  return_no TEXT NOT NULL,
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL CHECK (unit IN ('CASE', 'BOTTLE')),
  normalized_bottles INTEGER NOT NULL CHECK (normalized_bottles > 0),
  condition TEXT NOT NULL CHECK (condition IN ('RESALABLE', 'DAMAGED')),
  refund_paise BIGINT NOT NULL DEFAULT 0 CHECK (refund_paise >= 0),
  return_date DATE NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  import_batch_id UUID REFERENCES public.excel_import_batches(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (created_by, return_no)
);

-- ----------------------------------------------------------------------------
-- 7. Operating Expenses & Delivery Amounts
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
  expense_date DATE NOT NULL,
  reference_no TEXT NOT NULL DEFAULT '',
  is_delivery_record BOOLEAN NOT NULL DEFAULT false,
  delivery_direction TEXT NOT NULL DEFAULT 'NONE' CHECK (delivery_direction IN ('EXPENSE', 'COLLECTED', 'NONE')),
  import_batch_id UUID REFERENCES public.excel_import_batches(id) ON DELETE SET NULL,
  source_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_expenses_updated_at ON public.expenses;
CREATE TRIGGER trg_expenses_updated_at
  BEFORE UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Immutable Stock Ledger & Inventory Balances
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'OPENING_BALANCE', 'PURCHASE_RECEIPT', 'SALE', 'CUSTOMER_FREE_ITEM',
    'COMPANY_FREE_RECEIPT', 'SALES_RETURN', 'DAMAGE', 'ADJUSTMENT', 'REVERSAL'
  )),
  quantity_input INTEGER NOT NULL,
  unit_input TEXT NOT NULL CHECK (unit_input IN ('CASE', 'BOTTLE')),
  delta_bottles INTEGER NOT NULL,
  unit_cost_paise BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost_paise >= 0),
  source_type TEXT NOT NULL,
  source_id UUID,
  movement_date DATE NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  import_batch_id UUID REFERENCES public.excel_import_batches(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inventory_balances (
  product_id UUID PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  current_bottles INTEGER NOT NULL DEFAULT 0,
  avg_cost_per_bottle_paise BIGINT NOT NULL DEFAULT 0,
  last_cost_per_bottle_paise BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  actor TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  summary TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 9. Performance Indexes
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_products_user ON public.products(created_by, is_active, name);
CREATE INDEX IF NOT EXISTS idx_customers_user ON public.customers(created_by, is_active, name);
CREATE INDEX IF NOT EXISTS idx_movements_product_date ON public.stock_movements(created_by, product_id, movement_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_user_date ON public.sales(created_by, sale_date DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_user_date ON public.purchases(created_by, purchase_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON public.expenses(created_by, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_fingerprint ON public.purchases(created_by, source_fingerprint) WHERE source_fingerprint IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_fingerprint ON public.sales(created_by, source_fingerprint) WHERE source_fingerprint IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_fingerprint ON public.expenses(created_by, source_fingerprint) WHERE source_fingerprint IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_batches_hash ON public.excel_import_batches(created_by, file_hash);

-- ----------------------------------------------------------------------------
-- 10. Row Level Security (RLS) Enable & Strict Policies
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.excel_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.excel_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schemes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheme_fulfilments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Profiles policies (users read/edit own non-role profile fields; admins manage all)
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (
    public.is_admin()
    OR (
      id = auth.uid()
      AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
      AND is_active = (SELECT p.is_active FROM public.profiles p WHERE p.id = auth.uid())
    )
  );

-- Standard strict user-scoped + admin-oversight policies for all business tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'business_settings', 'products', 'customers', 'suppliers',
    'import_templates', 'excel_import_batches', 'excel_import_rows',
    'purchases', 'purchase_items', 'schemes', 'sales', 'sale_items',
    'scheme_fulfilments', 'returns', 'expenses', 'stock_movements',
    'inventory_balances', 'audit_logs'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', tbl || '_select', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (created_by = auth.uid() OR public.is_admin());',
      tbl || '_select', tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', tbl || '_insert', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid() AND public.is_active_user());',
      tbl || '_insert', tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', tbl || '_update', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (created_by = auth.uid() OR public.is_admin()) WITH CHECK (created_by = auth.uid() OR public.is_admin());',
      tbl || '_update', tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', tbl || '_delete', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (created_by = auth.uid() OR public.is_admin());',
      tbl || '_delete', tbl
    );
  END LOOP;
END $$;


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


-- ============================================================================
-- Migration 0005: Vehicle Load Status ('LOADED') on Sales & Returns
-- ============================================================================

ALTER TABLE public.sales DROP CONSTRAINT IF EXISTS sales_payment_status_check;
ALTER TABLE public.sales
  ADD CONSTRAINT sales_payment_status_check
  CHECK (payment_status IN ('PAID', 'PARTIAL', 'UNPAID', 'LOADED'));

ALTER TABLE public.sales DROP CONSTRAINT IF EXISTS sales_payment_method_check;
ALTER TABLE public.sales
  ADD CONSTRAINT sales_payment_method_check
  CHECK (payment_method IN ('CASH', 'UPI', 'CASH_AND_UPI', 'UNPAID', 'LOADED'));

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
  IF v_req_pm = 'LOADED' THEN
    v_cash := 0;
    v_upi := 0;
    v_pay_status := 'LOADED';
    v_pay_method := 'LOADED';
  ELSE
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
  END IF;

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
  VALUES (v_uid, 'Distributor User', CASE WHEN p_reporting_only THEN 'RECORD_HISTORICAL_SALE' WHEN v_pay_status = 'LOADED' THEN 'LOAD_VEHICLE_STOCK' ELSE 'RECORD_SALE' END, 'sale', v_sale_id, 'Recorded ' || v_inv || ' (' || v_cust_name || ') · ' || v_pay_method);

  SELECT * INTO v_row FROM public.sales WHERE id = v_sale_id;
  RETURN v_row;
END;
$$;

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
    IF v_sale.payment_status = 'LOADED' AND v_new_paid = 0 THEN
      v_new_pay_status := 'LOADED';
      v_new_pay_method := 'LOADED';
    ELSE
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
    END IF;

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


-- ============================================================================
-- Migration 0006: Confirm & Finalize Vehicle Loaded Invoices (Return + Payment)
-- ============================================================================

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS customer_phone_snapshot TEXT NOT NULL DEFAULT '';

DROP FUNCTION IF EXISTS public.confirm_loaded_invoice(UUID, JSONB, TEXT, BIGINT, BIGINT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.confirm_loaded_invoice(
  p_sale_id UUID,
  p_return_items JSONB DEFAULT '[]'::jsonb,
  p_payment_method TEXT DEFAULT 'CASH',
  p_paid_cash_paise BIGINT DEFAULT 0,
  p_paid_upi_paise BIGINT DEFAULT 0,
  p_customer_name TEXT DEFAULT NULL,
  p_customer_phone TEXT DEFAULT ''
)
RETURNS public.sales
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_sale public.sales;
  v_entry JSONB;
  v_item public.sale_items;
  v_prod public.products;
  v_ret_paid_qty INTEGER;
  v_ret_free_qty INTEGER;
  v_ret_paid_btls INTEGER;
  v_ret_free_btls INTEGER;
  v_ret_total_btls INTEGER;
  v_max_ret INTEGER;
  v_line_ret_val BIGINT;
  v_item_cogs_red BIGINT;
  v_total_ret_val BIGINT := 0;
  v_total_cogs_red BIGINT := 0;
  v_ret_id UUID;
  v_ret_no TEXT;
  v_load_amount BIGINT;
  v_net_total BIGINT;
  v_req_pm TEXT;
  v_cash BIGINT := 0;
  v_upi BIGINT := 0;
  v_paid BIGINT := 0;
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

    v_ret_paid_qty := GREATEST(0, COALESCE((v_entry->>'return_paid_qty')::INTEGER, 0));
    v_ret_free_qty := GREATEST(0, COALESCE((v_entry->>'return_free_qty')::INTEGER, 0));

    IF v_ret_paid_qty > v_item.paid_qty THEN
      RAISE EXCEPTION 'Returned paid quantity (%) exceeds loaded quantity (%) for %',
        v_ret_paid_qty, v_item.paid_qty, v_prod.name;
    END IF;
    IF v_ret_free_qty > v_item.free_qty THEN
      RAISE EXCEPTION 'Returned free quantity (%) exceeds loaded free quantity (%) for %',
        v_ret_free_qty, v_item.free_qty, v_prod.name;
    END IF;

    v_ret_paid_btls := CASE WHEN v_item.paid_unit = 'CASE' THEN v_ret_paid_qty * v_prod.bottles_per_case ELSE v_ret_paid_qty END;
    v_ret_free_btls := CASE WHEN v_item.free_unit = 'CASE' THEN v_ret_free_qty * v_prod.bottles_per_case ELSE v_ret_free_qty END;
    v_ret_total_btls := v_ret_paid_btls + v_ret_free_btls;

    IF v_ret_total_btls > 0 THEN
      v_max_ret := GREATEST(0, (v_item.paid_bottles + v_item.free_bottles) - v_item.returned_bottles);
      IF v_ret_total_btls > v_max_ret THEN
        RAISE EXCEPTION 'Total returned bottles (%) exceed remaining loaded bottles (%) for %',
          v_ret_total_btls, v_max_ret, v_prod.name;
      END IF;

      v_line_ret_val := v_ret_paid_qty::BIGINT * v_item.unit_price_paise;
      v_total_ret_val := v_total_ret_val + v_line_ret_val;

      v_item_cogs_red := 0;
      IF (v_item.paid_bottles + v_item.free_bottles) > 0 THEN
        v_item_cogs_red := ROUND(
          (v_item.cost_snapshot_paise::NUMERIC * v_ret_total_btls) / GREATEST(1, v_item.paid_bottles + v_item.free_bottles)
        );
      END IF;
      v_total_cogs_red := v_total_cogs_red + v_item_cogs_red;

      UPDATE public.sale_items
      SET returned_bottles = returned_bottles + v_ret_total_btls,
          returned_amount_paise = LEAST(line_revenue_paise, returned_amount_paise + v_line_ret_val)
      WHERE id = v_item.id;

      IF v_ret_paid_btls > 0 THEN
        v_ret_no := 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
        INSERT INTO public.returns (
          created_by, return_no, sale_id, sale_item_id, customer_id, product_id, quantity, unit,
          normalized_bottles, condition, refund_paise, refund_method, return_date, reason, import_batch_id
        ) VALUES (
          v_uid, v_ret_no, p_sale_id, v_item.id, v_sale.customer_id, v_item.product_id,
          v_ret_paid_qty, v_item.paid_unit, v_ret_paid_btls, 'RESALABLE', v_line_ret_val, 'DUE_ADJUSTMENT',
          CURRENT_DATE, 'Unsold stock returned from vehicle load ' || v_sale.invoice_no, v_sale.import_batch_id
        )
        RETURNING id INTO v_ret_id;

        PERFORM public.apply_stock_movement(
          v_item.product_id, 'SALES_RETURN', v_ret_paid_qty, v_item.paid_unit, v_ret_paid_btls, NULL,
          'SALES_RETURN', v_ret_id, CURRENT_DATE, v_sale.import_batch_id,
          'Unsold paid stock returned on ' || v_sale.invoice_no || ' (' || v_ret_no || ')'
        );
      END IF;

      IF v_ret_free_btls > 0 THEN
        v_ret_no := 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
        INSERT INTO public.returns (
          created_by, return_no, sale_id, sale_item_id, customer_id, product_id, quantity, unit,
          normalized_bottles, condition, refund_paise, refund_method, return_date, reason, import_batch_id
        ) VALUES (
          v_uid, v_ret_no, p_sale_id, v_item.id, v_sale.customer_id, v_item.product_id,
          v_ret_free_qty, v_item.free_unit, v_ret_free_btls, 'RESALABLE', 0, 'NONE',
          CURRENT_DATE, 'Unsold free scheme stock returned from vehicle load ' || v_sale.invoice_no, v_sale.import_batch_id
        )
        RETURNING id INTO v_ret_id;

        PERFORM public.apply_stock_movement(
          v_item.product_id, 'SALES_RETURN', v_ret_free_qty, v_item.free_unit, v_ret_free_btls, NULL,
          'SALES_RETURN', v_ret_id, CURRENT_DATE, v_sale.import_batch_id,
          'Unsold free stock returned on ' || v_sale.invoice_no || ' (' || v_ret_no || ')'
        );
      END IF;
    END IF;
  END LOOP;

  v_load_amount := v_sale.subtotal_paise;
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

  v_cust_name := COALESCE(NULLIF(TRIM(p_customer_name), ''), v_sale.customer_name_snapshot);
  v_cust_phone := COALESCE(NULLIF(TRIM(p_customer_phone), ''), v_sale.customer_phone_snapshot);

  UPDATE public.sales
  SET returned_amount_paise = returned_amount_paise + v_total_ret_val,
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

  IF v_sale.customer_id IS NOT NULL AND v_cust_phone <> '' THEN
    UPDATE public.customers
    SET phone = v_cust_phone
    WHERE id = v_sale.customer_id AND (phone = '' OR phone IS NULL);
  END IF;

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


-- ============================================================================
-- Migration 0007: Repeatable Per-Customer Due Entries Linked to Invoices
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.invoice_dues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  sale_id UUID NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  due_amount_paise BIGINT NOT NULL CHECK (due_amount_paise > 0),
  paid_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (paid_amount_paise >= 0),
  status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID', 'PARTIAL', 'PAID')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_invoice_dues_updated_at ON public.invoice_dues;
CREATE TRIGGER trg_invoice_dues_updated_at
  BEFORE UPDATE ON public.invoice_dues
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_invoice_dues_sale ON public.invoice_dues(created_by, sale_id);

ALTER TABLE public.invoice_dues ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS invoice_dues_select ON public.invoice_dues;
CREATE POLICY invoice_dues_select ON public.invoice_dues
  FOR SELECT TO authenticated
  USING (created_by = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS invoice_dues_insert ON public.invoice_dues;
CREATE POLICY invoice_dues_insert ON public.invoice_dues
  FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid() AND public.is_active_user());

DROP POLICY IF EXISTS invoice_dues_update ON public.invoice_dues;
CREATE POLICY invoice_dues_update ON public.invoice_dues
  FOR UPDATE TO authenticated
  USING (created_by = auth.uid() OR public.is_admin())
  WITH CHECK (created_by = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS invoice_dues_delete ON public.invoice_dues;
CREATE POLICY invoice_dues_delete ON public.invoice_dues
  FOR DELETE TO authenticated
  USING (created_by = auth.uid() OR public.is_admin());

DROP FUNCTION IF EXISTS public.confirm_loaded_invoice(UUID, JSONB, TEXT, BIGINT, BIGINT, TEXT, TEXT);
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
  v_uid UUID := auth.uid();
  v_sale public.sales;
  v_entry JSONB;
  v_due_entry JSONB;
  v_item public.sale_items;
  v_prod public.products;
  v_ret_paid_qty INTEGER;
  v_ret_free_qty INTEGER;
  v_ret_paid_btls INTEGER;
  v_ret_free_btls INTEGER;
  v_ret_total_btls INTEGER;
  v_max_ret INTEGER;
  v_line_ret_val BIGINT;
  v_item_cogs_red BIGINT;
  v_total_ret_val BIGINT := 0;
  v_total_cogs_red BIGINT := 0;
  v_ret_id UUID;
  v_ret_no TEXT;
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

    v_ret_paid_qty := GREATEST(0, COALESCE((v_entry->>'return_paid_qty')::INTEGER, 0));
    v_ret_free_qty := GREATEST(0, COALESCE((v_entry->>'return_free_qty')::INTEGER, 0));

    IF v_ret_paid_qty > v_item.paid_qty THEN
      RAISE EXCEPTION 'Returned paid quantity (%) exceeds loaded quantity (%) for %',
        v_ret_paid_qty, v_item.paid_qty, v_prod.name;
    END IF;
    IF v_ret_free_qty > v_item.free_qty THEN
      RAISE EXCEPTION 'Returned free quantity (%) exceeds loaded free quantity (%) for %',
        v_ret_free_qty, v_item.free_qty, v_prod.name;
    END IF;

    v_ret_paid_btls := CASE WHEN v_item.paid_unit = 'CASE' THEN v_ret_paid_qty * v_prod.bottles_per_case ELSE v_ret_paid_qty END;
    v_ret_free_btls := CASE WHEN v_item.free_unit = 'CASE' THEN v_ret_free_qty * v_prod.bottles_per_case ELSE v_ret_free_qty END;
    v_ret_total_btls := v_ret_paid_btls + v_ret_free_btls;

    IF v_ret_total_btls > 0 THEN
      v_max_ret := GREATEST(0, (v_item.paid_bottles + v_item.free_bottles) - v_item.returned_bottles);
      IF v_ret_total_btls > v_max_ret THEN
        RAISE EXCEPTION 'Total returned bottles (%) exceed remaining loaded bottles (%) for %',
          v_ret_total_btls, v_max_ret, v_prod.name;
      END IF;

      v_line_ret_val := v_ret_paid_qty::BIGINT * v_item.unit_price_paise;
      v_total_ret_val := v_total_ret_val + v_line_ret_val;

      v_item_cogs_red := 0;
      IF (v_item.paid_bottles + v_item.free_bottles) > 0 THEN
        v_item_cogs_red := ROUND(
          (v_item.cost_snapshot_paise::NUMERIC * v_ret_total_btls) / GREATEST(1, v_item.paid_bottles + v_item.free_bottles)
        );
      END IF;
      v_total_cogs_red := v_total_cogs_red + v_item_cogs_red;

      UPDATE public.sale_items
      SET returned_bottles = returned_bottles + v_ret_total_btls,
          returned_amount_paise = LEAST(line_revenue_paise, returned_amount_paise + v_line_ret_val)
      WHERE id = v_item.id;

      IF v_ret_paid_btls > 0 THEN
        v_ret_no := 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
        INSERT INTO public.returns (
          created_by, return_no, sale_id, sale_item_id, customer_id, product_id, quantity, unit,
          normalized_bottles, condition, refund_paise, refund_method, return_date, reason, import_batch_id
        ) VALUES (
          v_uid, v_ret_no, p_sale_id, v_item.id, v_sale.customer_id, v_item.product_id,
          v_ret_paid_qty, v_item.paid_unit, v_ret_paid_btls, 'RESALABLE', v_line_ret_val, 'DUE_ADJUSTMENT',
          CURRENT_DATE, 'Unsold stock returned from vehicle load ' || v_sale.invoice_no, v_sale.import_batch_id
        )
        RETURNING id INTO v_ret_id;

        PERFORM public.apply_stock_movement(
          v_item.product_id, 'SALES_RETURN', v_ret_paid_qty, v_item.paid_unit, v_ret_paid_btls, NULL,
          'SALES_RETURN', v_ret_id, CURRENT_DATE, v_sale.import_batch_id,
          'Unsold paid stock returned on ' || v_sale.invoice_no || ' (' || v_ret_no || ')'
        );
      END IF;

      IF v_ret_free_btls > 0 THEN
        v_ret_no := 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
        INSERT INTO public.returns (
          created_by, return_no, sale_id, sale_item_id, customer_id, product_id, quantity, unit,
          normalized_bottles, condition, refund_paise, refund_method, return_date, reason, import_batch_id
        ) VALUES (
          v_uid, v_ret_no, p_sale_id, v_item.id, v_sale.customer_id, v_item.product_id,
          v_ret_free_qty, v_item.free_unit, v_ret_free_btls, 'RESALABLE', 0, 'NONE',
          CURRENT_DATE, 'Unsold free scheme stock returned from vehicle load ' || v_sale.invoice_no, v_sale.import_batch_id
        )
        RETURNING id INTO v_ret_id;

        PERFORM public.apply_stock_movement(
          v_item.product_id, 'SALES_RETURN', v_ret_free_qty, v_item.free_unit, v_ret_free_btls, NULL,
          'SALES_RETURN', v_ret_id, CURRENT_DATE, v_sale.import_batch_id,
          'Unsold free stock returned on ' || v_sale.invoice_no || ' (' || v_ret_no || ')'
        );
      END IF;
    END IF;
  END LOOP;

  v_load_amount := v_sale.subtotal_paise;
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


-- ============================================================================
-- Migration 0008: Loose Bottle Returns on Confirm Loaded Invoice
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
  v_line_ret_val BIGINT;
  v_item_cogs_red BIGINT;
  v_total_ret_val BIGINT := 0;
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
        v_line_ret_val := (v_ret_paid_qty::BIGINT * v_item.unit_price_paise)
          + ROUND((v_item.unit_price_paise::NUMERIC * v_ret_paid_extra) / v_bpc);
      ELSE
        v_line_ret_val := (v_ret_paid_qty + v_ret_paid_extra)::BIGINT * v_item.unit_price_paise;
      END IF;
      v_total_ret_val := v_total_ret_val + v_line_ret_val;

      v_item_cogs_red := 0;
      IF (v_item.paid_bottles + v_item.free_bottles) > 0 THEN
        v_item_cogs_red := ROUND(
          (v_item.cost_snapshot_paise::NUMERIC * v_ret_total_btls) / GREATEST(1, v_item.paid_bottles + v_item.free_bottles)
        );
      END IF;
      v_total_cogs_red := v_total_cogs_red + v_item_cogs_red;

      UPDATE public.sale_items
      SET returned_bottles = returned_bottles + v_ret_total_btls,
          returned_amount_paise = LEAST(line_revenue_paise, returned_amount_paise + v_line_ret_val)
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
          v_ret_rec_qty, v_ret_rec_unit, v_ret_paid_btls, 'RESALABLE', v_line_ret_val, 'DUE_ADJUSTMENT',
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
          v_ret_rec_qty, v_ret_rec_unit, v_ret_free_btls, 'RESALABLE', 0, 'NONE',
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

  v_load_amount := v_sale.subtotal_paise;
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




-- ============================================================================
-- Migration 0010: Per-Customer Due Collection Tracking & Confirmed Invoice Return Updates
-- ============================================================================

ALTER TABLE public.invoice_dues
  ADD COLUMN IF NOT EXISTS collected_date DATE NULL;

ALTER TABLE public.sale_items
  ADD COLUMN IF NOT EXISTS returned_paid_bottles INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS returned_free_bottles INTEGER NOT NULL DEFAULT 0;

-- Backfill returned_paid_bottles & returned_free_bottles for existing rows
DO $$
DECLARE
  r RECORD;
  v_free_btls INTEGER;
  v_paid_btls INTEGER;
BEGIN
  FOR r IN
    SELECT id, paid_bottles, free_bottles, returned_bottles
    FROM public.sale_items
    WHERE returned_bottles > 0
      AND returned_paid_bottles = 0
      AND returned_free_bottles = 0
  LOOP
    SELECT COALESCE(SUM(normalized_bottles), 0) INTO v_free_btls
    FROM public.returns
    WHERE sale_item_id = r.id
      AND reason ILIKE 'Unsold free%';

    v_free_btls := LEAST(r.free_bottles, GREATEST(0, v_free_btls));
    v_paid_btls := LEAST(r.paid_bottles, GREATEST(0, r.returned_bottles - v_free_btls));

    UPDATE public.sale_items
    SET returned_paid_bottles = v_paid_btls,
        returned_free_bottles = v_free_btls
    WHERE id = r.id;
  END LOOP;
END $$;

-- Update confirm_loaded_invoice to track returned_paid_bottles & returned_free_bottles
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
      SET returned_paid_bottles = returned_paid_bottles + v_ret_paid_btls,
          returned_free_bottles = returned_free_bottles + v_ret_free_btls,
          returned_bottles = returned_bottles + v_ret_total_btls,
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

-- RPC 2: Update returns & settlement on an already-confirmed invoice
DROP FUNCTION IF EXISTS public.update_confirmed_invoice_returns(UUID, JSONB, TEXT, BIGINT, BIGINT, JSONB);

CREATE OR REPLACE FUNCTION public.update_confirmed_invoice_returns(
  p_sale_id UUID,
  p_return_items JSONB DEFAULT '[]'::jsonb,
  p_payment_method TEXT DEFAULT 'CASH',
  p_paid_cash_paise BIGINT DEFAULT 0,
  p_paid_upi_paise BIGINT DEFAULT 0,
  p_due_entries JSONB DEFAULT '[]'::jsonb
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
  v_new_paid_btls INTEGER;
  v_new_free_btls INTEGER;
  v_new_total_btls INTEGER;
  v_delta_paid INTEGER;
  v_delta_free INTEGER;
  v_line_paid_ret_val BIGINT;
  v_line_free_ret_val BIGINT;
  v_line_ret_val BIGINT;
  v_item_cogs_red BIGINT;
  v_total_ret_val BIGINT := 0;
  v_total_free_ret_val BIGINT := 0;
  v_total_cogs_red BIGINT := 0;
  v_orig_load_amount BIGINT := 0;
  v_orig_free_charge BIGINT := 0;
  v_orig_cogs BIGINT := 0;
  v_prev_free_ret_btls INTEGER := 0;
  v_ret_id UUID;
  v_ret_no TEXT;
  v_ret_rec_qty INTEGER;
  v_ret_rec_unit TEXT;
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
  v_row public.sales;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_sale FROM public.sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found or unauthorized'; END IF;
  IF v_sale.status = 'CANCELLED' THEN RAISE EXCEPTION 'Cannot update a cancelled invoice'; END IF;
  IF v_sale.payment_status = 'LOADED' THEN RAISE EXCEPTION 'Use Confirm to finalize a vehicle load first'; END IF;

  v_orig_load_amount := v_sale.total_revenue_paise + v_sale.returned_amount_paise;

  SELECT COALESCE(SUM(cost_snapshot_paise), 0), COALESCE(SUM(returned_free_bottles), 0)
  INTO v_orig_cogs, v_prev_free_ret_btls
  FROM public.sale_items
  WHERE sale_id = p_sale_id;

  v_orig_free_charge := v_sale.free_bottle_charge_paise + (v_prev_free_ret_btls::BIGINT * v_free_charge_per_bottle);

  FOR v_entry IN SELECT * FROM jsonb_array_elements(COALESCE(p_return_items, '[]'::jsonb))
  LOOP
    SELECT * INTO v_item FROM public.sale_items
    WHERE id = (v_entry->>'sale_item_id')::UUID AND sale_id = p_sale_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invoice item not found'; END IF;

    SELECT * INTO v_prod FROM public.products WHERE id = v_item.product_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;

    v_bpc := GREATEST(1, v_prod.bottles_per_case);
    v_ret_paid_qty := GREATEST(0, COALESCE((v_entry->>'return_paid_qty')::INTEGER, 0));
    v_ret_paid_extra := GREATEST(0, COALESCE((v_entry->>'return_paid_bottles')::INTEGER, 0));
    v_ret_free_qty := GREATEST(0, COALESCE((v_entry->>'return_free_qty')::INTEGER, 0));
    v_ret_free_extra := GREATEST(0, COALESCE((v_entry->>'return_free_bottles')::INTEGER, 0));

    v_new_paid_btls := (CASE WHEN v_item.paid_unit = 'CASE' THEN v_ret_paid_qty * v_bpc ELSE v_ret_paid_qty END) + v_ret_paid_extra;
    v_new_free_btls := (CASE WHEN v_item.free_unit = 'CASE' THEN v_ret_free_qty * v_bpc ELSE v_ret_free_qty END) + v_ret_free_extra;

    IF v_new_paid_btls > v_item.paid_bottles THEN
      RAISE EXCEPTION 'Returned paid quantity (% bottles) exceeds billed quantity (% bottles) for %',
        v_new_paid_btls, v_item.paid_bottles, v_prod.name;
    END IF;
    IF v_new_free_btls > v_item.free_bottles THEN
      RAISE EXCEPTION 'Returned free quantity (% bottles) exceeds billed free quantity (% bottles) for %',
        v_new_free_btls, v_item.free_bottles, v_prod.name;
    END IF;

    v_new_total_btls := v_new_paid_btls + v_new_free_btls;

    IF v_item.paid_unit = 'CASE' THEN
      v_line_paid_ret_val := (v_ret_paid_qty::BIGINT * v_item.unit_price_paise)
        + ROUND((v_item.unit_price_paise::NUMERIC * v_ret_paid_extra) / v_bpc);
    ELSE
      v_line_paid_ret_val := (v_ret_paid_qty + v_ret_paid_extra)::BIGINT * v_item.unit_price_paise;
    END IF;

    v_line_free_ret_val := v_new_free_btls::BIGINT * v_free_charge_per_bottle;
    v_line_ret_val := v_line_paid_ret_val + v_line_free_ret_val;
    v_total_ret_val := v_total_ret_val + v_line_ret_val;
    v_total_free_ret_val := v_total_free_ret_val + v_line_free_ret_val;

    v_item_cogs_red := 0;
    IF (v_item.paid_bottles + v_item.free_bottles) > 0 AND v_new_total_btls > 0 THEN
      v_item_cogs_red := ROUND(
        (v_item.cost_snapshot_paise::NUMERIC * v_new_total_btls) / GREATEST(1, v_item.paid_bottles + v_item.free_bottles)
      );
    END IF;
    v_total_cogs_red := v_total_cogs_red + v_item_cogs_red;

    v_delta_paid := v_new_paid_btls - v_item.returned_paid_bottles;
    v_delta_free := v_new_free_btls - v_item.returned_free_bottles;

    IF v_delta_paid <> 0 OR v_delta_free <> 0 THEN
      DELETE FROM public.returns WHERE sale_item_id = v_item.id;

      IF v_delta_paid > 0 THEN
        PERFORM public.apply_stock_movement(
          v_item.product_id, 'SALES_RETURN', v_delta_paid, 'BOTTLE', v_delta_paid, NULL,
          'SALES_RETURN', v_item.id, CURRENT_DATE, v_sale.import_batch_id,
          'Updated paid return (+' || v_delta_paid || ' btl) on ' || v_sale.invoice_no
        );
      ELSIF v_delta_paid < 0 THEN
        PERFORM public.apply_stock_movement(
          v_item.product_id, 'REVERSAL', ABS(v_delta_paid), 'BOTTLE', v_delta_paid, NULL,
          'SALES_RETURN', v_item.id, CURRENT_DATE, v_sale.import_batch_id,
          'Adjusted paid return (' || v_delta_paid || ' btl) on ' || v_sale.invoice_no
        );
      END IF;

      IF v_delta_free > 0 THEN
        PERFORM public.apply_stock_movement(
          v_item.product_id, 'SALES_RETURN', v_delta_free, 'BOTTLE', v_delta_free, NULL,
          'SALES_RETURN', v_item.id, CURRENT_DATE, v_sale.import_batch_id,
          'Updated free return (+' || v_delta_free || ' btl) on ' || v_sale.invoice_no
        );
      ELSIF v_delta_free < 0 THEN
        PERFORM public.apply_stock_movement(
          v_item.product_id, 'REVERSAL', ABS(v_delta_free), 'BOTTLE', v_delta_free, NULL,
          'SALES_RETURN', v_item.id, CURRENT_DATE, v_sale.import_batch_id,
          'Adjusted free return (' || v_delta_free || ' btl) on ' || v_sale.invoice_no
        );
      END IF;

      IF v_new_paid_btls > 0 THEN
        IF v_item.paid_unit = 'CASE' AND v_ret_paid_extra = 0 THEN
          v_ret_rec_qty := v_ret_paid_qty;
          v_ret_rec_unit := 'CASE';
        ELSE
          v_ret_rec_qty := v_new_paid_btls;
          v_ret_rec_unit := 'BOTTLE';
        END IF;

        v_ret_no := 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
        INSERT INTO public.returns (
          created_by, return_no, sale_id, sale_item_id, customer_id, product_id, quantity, unit,
          normalized_bottles, condition, refund_paise, refund_method, return_date, reason, import_batch_id
        ) VALUES (
          v_uid, v_ret_no, p_sale_id, v_item.id, v_sale.customer_id, v_item.product_id,
          v_ret_rec_qty, v_ret_rec_unit, v_new_paid_btls, 'RESALABLE', v_line_paid_ret_val, 'DUE_ADJUSTMENT',
          CURRENT_DATE, 'Unsold stock returned from invoice ' || v_sale.invoice_no, v_sale.import_batch_id
        );
      END IF;

      IF v_new_free_btls > 0 THEN
        IF v_item.free_unit = 'CASE' AND v_ret_free_extra = 0 THEN
          v_ret_rec_qty := v_ret_free_qty;
          v_ret_rec_unit := 'CASE';
        ELSE
          v_ret_rec_qty := v_new_free_btls;
          v_ret_rec_unit := 'BOTTLE';
        END IF;

        v_ret_no := 'RET-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
        INSERT INTO public.returns (
          created_by, return_no, sale_id, sale_item_id, customer_id, product_id, quantity, unit,
          normalized_bottles, condition, refund_paise, refund_method, return_date, reason, import_batch_id
        ) VALUES (
          v_uid, v_ret_no, p_sale_id, v_item.id, v_sale.customer_id, v_item.product_id,
          v_ret_rec_qty, v_ret_rec_unit, v_new_free_btls, 'RESALABLE', v_line_free_ret_val,
          CASE WHEN v_line_free_ret_val > 0 THEN 'DUE_ADJUSTMENT' ELSE 'NONE' END,
          CURRENT_DATE, 'Unsold free scheme stock returned from invoice ' || v_sale.invoice_no, v_sale.import_batch_id
        );
      END IF;
    END IF;

    UPDATE public.sale_items
    SET returned_paid_bottles = v_new_paid_btls,
        returned_free_bottles = v_new_free_btls,
        returned_bottles = v_new_total_btls,
        returned_amount_paise = LEAST(line_revenue_paise, v_line_paid_ret_val)
    WHERE id = v_item.id;
  END LOOP;

  v_net_total := GREATEST(0, v_orig_load_amount - v_total_ret_val);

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

  DELETE FROM public.invoice_dues WHERE sale_id = p_sale_id AND status <> 'PAID';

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
    END LOOP;

    IF v_due_count = 0 THEN
      RAISE EXCEPTION 'Please enter at least one due entry matching the Due Amount';
    END IF;

    IF v_due_sum <> v_due_total THEN
      RAISE EXCEPTION 'Sum of due entries (% paise) must equal invoice Due Amount (% paise)',
        v_due_sum, v_due_total;
    END IF;
  END IF;

  UPDATE public.sales
  SET returned_amount_paise = v_total_ret_val,
      free_bottle_charge_paise = GREATEST(0, v_orig_free_charge - v_total_free_ret_val),
      total_revenue_paise = v_net_total,
      cogs_paise = GREATEST(0, v_orig_cogs - v_total_cogs_red),
      payment_status = v_pay_status,
      payment_method = v_pay_method,
      paid_cash_paise = v_cash,
      paid_upi_paise = v_upi,
      updated_at = now()
  WHERE id = p_sale_id;

  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (
    v_uid,
    'Distributor User',
    'UPDATE_INVOICE_RETURNS',
    'sale',
    p_sale_id,
    'Updated returns on invoice ' || v_sale.invoice_no || ' · Net ' || v_net_total || ' paise (' || v_pay_status || ')'
  );

  SELECT * INTO v_row FROM public.sales WHERE id = p_sale_id;
  RETURN v_row;
END;
$$;

-- RPC 3: Record a per-customer due collection
DROP FUNCTION IF EXISTS public.record_due_collection(UUID, UUID, BIGINT, DATE);

CREATE OR REPLACE FUNCTION public.record_due_collection(
  p_sale_id UUID,
  p_due_id UUID DEFAULT NULL,
  p_collected_paise BIGINT DEFAULT 0,
  p_collected_date DATE DEFAULT CURRENT_DATE
)
RETURNS public.sales
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_sale public.sales;
  v_due public.invoice_dues;
  v_coll_date DATE := COALESCE(p_collected_date, CURRENT_DATE);
  v_rem BIGINT;
  v_new_paid BIGINT;
  v_new_rem BIGINT;
  v_new_cash BIGINT;
  v_new_upi BIGINT;
  v_total_paid BIGINT;
  v_remaining_dues BIGINT;
  v_pay_status TEXT;
  v_pay_method TEXT;
  v_cust_label TEXT;
  v_row public.sales;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_collected_paise IS NULL OR p_collected_paise <= 0 THEN
    RAISE EXCEPTION 'Collected amount must be greater than zero';
  END IF;

  SELECT * INTO v_sale FROM public.sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found or unauthorized'; END IF;
  IF v_sale.status = 'CANCELLED' THEN RAISE EXCEPTION 'Cannot collect due on a cancelled invoice'; END IF;
  IF v_sale.payment_status = 'LOADED' THEN RAISE EXCEPTION 'Confirm invoice before collecting due'; END IF;

  IF p_due_id IS NOT NULL THEN
    SELECT * INTO v_due FROM public.invoice_dues
    WHERE id = p_due_id AND sale_id = p_sale_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Due entry not found'; END IF;

    v_rem := GREATEST(0, v_due.due_amount_paise - v_due.paid_amount_paise);
    IF v_rem <= 0 THEN
      RAISE EXCEPTION 'This due entry is already fully collected';
    END IF;
    IF p_collected_paise > v_rem THEN
      RAISE EXCEPTION 'Collected amount (% paise) exceeds remaining due (% paise)', p_collected_paise, v_rem;
    END IF;

    v_new_paid := v_due.paid_amount_paise + p_collected_paise;
    v_new_rem := GREATEST(0, v_due.due_amount_paise - v_new_paid);
    v_cust_label := v_due.customer_name;

    UPDATE public.invoice_dues
    SET paid_amount_paise = v_new_paid,
        status = CASE WHEN v_new_rem = 0 THEN 'PAID' ELSE 'PARTIAL' END,
        collected_date = v_coll_date,
        updated_at = now()
    WHERE id = v_due.id;
  ELSE
    v_rem := GREATEST(0, v_sale.total_revenue_paise - (v_sale.paid_cash_paise + v_sale.paid_upi_paise));
    IF v_rem <= 0 THEN
      RAISE EXCEPTION 'Invoice has no outstanding due balance';
    END IF;
    IF p_collected_paise > v_rem THEN
      RAISE EXCEPTION 'Collected amount (% paise) exceeds remaining invoice due (% paise)', p_collected_paise, v_rem;
    END IF;

    v_cust_label := v_sale.customer_name_snapshot;
    INSERT INTO public.invoice_dues (
      created_by, sale_id, customer_name, customer_phone, due_amount_paise, paid_amount_paise, status, collected_date
    ) VALUES (
      v_uid, p_sale_id, v_cust_label, COALESCE(v_sale.customer_phone_snapshot, ''), v_rem, p_collected_paise,
      CASE WHEN p_collected_paise >= v_rem THEN 'PAID' ELSE 'PARTIAL' END,
      v_coll_date
    );
  END IF;

  v_new_cash := v_sale.paid_cash_paise + p_collected_paise;
  v_new_upi := v_sale.paid_upi_paise;
  v_total_paid := v_new_cash + v_new_upi;

  SELECT COALESCE(SUM(GREATEST(0, due_amount_paise - paid_amount_paise)), 0)
  INTO v_remaining_dues
  FROM public.invoice_dues
  WHERE sale_id = p_sale_id;

  v_pay_status := CASE
    WHEN (v_sale.total_revenue_paise = 0 OR v_total_paid >= v_sale.total_revenue_paise) AND v_remaining_dues = 0 THEN 'PAID'
    WHEN v_total_paid > 0 THEN 'PARTIAL'
    ELSE 'UNPAID'
  END;

  v_pay_method := CASE
    WHEN v_new_cash > 0 AND v_new_upi > 0 THEN 'CASH_AND_UPI'
    WHEN v_new_cash > 0 THEN 'CASH'
    WHEN v_new_upi > 0 THEN 'UPI'
    ELSE 'UNPAID'
  END;

  UPDATE public.sales
  SET paid_cash_paise = v_new_cash,
      payment_status = v_pay_status,
      payment_method = v_pay_method,
      updated_at = now()
  WHERE id = p_sale_id;

  INSERT INTO public.audit_logs (created_by, actor, action, entity_type, entity_id, summary)
  VALUES (
    v_uid,
    'Distributor User',
    'RECORD_DUE_COLLECTION',
    'sale',
    p_sale_id,
    'Collected ' || p_collected_paise || ' paise due from ' || v_cust_label || ' on ' || v_coll_date || ' (' || v_sale.invoice_no || ')'
  );

  SELECT * INTO v_row FROM public.sales WHERE id = p_sale_id;
  RETURN v_row;
END;
$$;
