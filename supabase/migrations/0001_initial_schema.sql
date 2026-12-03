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
