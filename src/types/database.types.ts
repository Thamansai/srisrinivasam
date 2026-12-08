export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type UserProfile = {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  organization_name: string;
  role: 'admin' | 'operator' | 'viewer';
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: '12';
  };
  public: {
    Tables: {
      profiles: {
        Row: UserProfile;
        Insert: Partial<UserProfile> & { id: string; email: string };
        Update: Partial<Pick<UserProfile, 'full_name' | 'phone' | 'organization_name'>>;
        Relationships: [];
      };
      business_settings: {
        Row: {
          id: string;
          created_by: string;
          business_name: string;
          currency_symbol: string;
          timezone: string;
          costing_policy: 'WEIGHTED_AVERAGE' | 'LAST_PURCHASE_COST';
          delivery_policy: 'CUSTOMER_CHARGE' | 'DISTRIBUTOR_EXPENSE' | 'DISABLED';
          negative_stock_policy: 'BLOCK' | 'ALLOW_WITH_WARNING';
          historical_sales_mode: 'REPORTING_ONLY' | 'AFFECT_STOCK';
          company_free_cost_policy: 'ZERO_COST' | 'ALLOCATED';
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      products: {
        Row: {
          id: string;
          created_by: string;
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
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      customers: {
        Row: {
          id: string;
          created_by: string;
          code: string;
          name: string;
          shop_name: string;
          phone: string;
          area: string;
          gst_number: string;
          notes: string;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      purchases: {
        Row: {
          id: string;
          created_by: string;
          reference_no: string;
          supplier_name: string;
          purchase_date: string;
          status: 'DRAFT' | 'RECEIVED' | 'CANCELLED';
          total_paise: number;
          notes: string;
          import_batch_id: string | null;
          source_fingerprint: string | null;
          created_at: string;
          updated_at: string;
          received_at: string | null;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      purchase_items: {
        Row: {
          id: string;
          created_by: string;
          purchase_id: string;
          product_id: string;
          quantity: number;
          unit: 'CASE' | 'BOTTLE';
          normalized_bottles: number;
          unit_cost_paise: number;
          line_total_paise: number;
          received_bottles: number;
          created_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [
          {
            foreignKeyName: 'purchase_items_purchase_id_fkey';
            columns: ['purchase_id'];
            isOneToOne: false;
            referencedRelation: 'purchases';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'purchase_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
        ];
      };
      sales: {
        Row: {
          id: string;
          created_by: string;
          invoice_no: string;
          customer_id: string | null;
          customer_name_snapshot: string;
          customer_phone_snapshot: string;
          sale_date: string;
          status: 'COMPLETED' | 'REPORTING_ONLY' | 'CANCELLED';
          subtotal_paise: number;
          discount_paise: number;
          delivery_amount_paise: number;
          free_bottle_charge_paise: number;
          total_revenue_paise: number;
          cogs_paise: number;
          payment_status: 'PAID' | 'PARTIAL' | 'UNPAID' | 'LOADED';
          payment_method: 'CASH' | 'UPI' | 'CASH_AND_UPI' | 'UNPAID' | 'LOADED';
          paid_cash_paise: number;
          paid_upi_paise: number;
          returned_amount_paise: number;
          notes: string;
          import_batch_id: string | null;
          source_fingerprint: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      sale_items: {
        Row: {
          id: string;
          created_by: string;
          sale_id: string;
          product_id: string;
          paid_qty: number;
          paid_unit: 'CASE' | 'BOTTLE';
          paid_bottles: number;
          free_qty: number;
          free_unit: 'CASE' | 'BOTTLE';
          free_bottles: number;
          unit_price_paise: number;
          discount_paise: number;
          line_revenue_paise: number;
          cost_snapshot_paise: number;
          returned_bottles: number;
          returned_paid_bottles: number;
          returned_free_bottles: number;
          returned_amount_paise: number;
          scheme_id: string | null;
          created_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [
          {
            foreignKeyName: 'sale_items_sale_id_fkey';
            columns: ['sale_id'];
            isOneToOne: false;
            referencedRelation: 'sales';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'sale_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
        ];
      };
      invoice_dues: {
        Row: {
          id: string;
          created_by: string;
          sale_id: string;
          customer_name: string;
          customer_phone: string;
          due_amount_paise: number;
          paid_amount_paise: number;
          status: 'UNPAID' | 'PARTIAL' | 'PAID';
          collected_date: string | null;
          notes: string;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [
          {
            foreignKeyName: 'invoice_dues_sale_id_fkey';
            columns: ['sale_id'];
            isOneToOne: false;
            referencedRelation: 'sales';
            referencedColumns: ['id'];
          },
        ];
      };
      schemes: {
        Row: {
          id: string;
          created_by: string;
          name: string;
          direction: 'COMPANY_TO_DISTRIBUTOR' | 'DISTRIBUTOR_TO_CUSTOMER';
          product_id: string;
          buy_qty: number;
          buy_unit: 'CASE' | 'BOTTLE';
          free_qty: number;
          free_unit: 'CASE' | 'BOTTLE';
          free_product_id: string;
          start_date: string;
          end_date: string;
          status: 'ACTIVE' | 'PAUSED' | 'EXPIRED';
          notes: string;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [
          {
            foreignKeyName: 'schemes_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'schemes_free_product_id_fkey';
            columns: ['free_product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
        ];
      };
      scheme_fulfilments: {
        Row: {
          id: string;
          created_by: string;
          scheme_id: string | null;
          direction: 'COMPANY_TO_DISTRIBUTOR' | 'DISTRIBUTOR_TO_CUSTOMER';
          party_name: string;
          product_id: string;
          quantity: number;
          unit: 'CASE' | 'BOTTLE';
          normalized_bottles: number;
          fulfilment_date: string;
          sale_id: string | null;
          cost_treatment: string;
          notes: string;
          import_batch_id: string | null;
          source_fingerprint: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [
          {
            foreignKeyName: 'scheme_fulfilments_scheme_id_fkey';
            columns: ['scheme_id'];
            isOneToOne: false;
            referencedRelation: 'schemes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'scheme_fulfilments_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
        ];
      };
      returns: {
        Row: {
          id: string;
          created_by: string;
          return_no: string;
          sale_id: string | null;
          sale_item_id: string | null;
          customer_id: string | null;
          product_id: string;
          quantity: number;
          unit: 'CASE' | 'BOTTLE';
          normalized_bottles: number;
          condition: 'RESALABLE' | 'DAMAGED';
          refund_paise: number;
          refund_method: 'CASH' | 'UPI' | 'DUE_ADJUSTMENT' | 'NONE';
          return_date: string;
          reason: string;
          import_batch_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [
          {
            foreignKeyName: 'returns_sale_id_fkey';
            columns: ['sale_id'];
            isOneToOne: false;
            referencedRelation: 'sales';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'returns_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'returns_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
        ];
      };
      expenses: {
        Row: {
          id: string;
          created_by: string;
          category: string;
          description: string;
          amount_paise: number;
          expense_date: string;
          reference_no: string;
          is_delivery_record: boolean;
          delivery_direction: 'EXPENSE' | 'COLLECTED' | 'NONE';
          import_batch_id: string | null;
          source_fingerprint: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      stock_movements: {
        Row: {
          id: string;
          created_by: string;
          product_id: string;
          movement_type: string;
          quantity_input: number;
          unit_input: 'CASE' | 'BOTTLE';
          delta_bottles: number;
          unit_cost_paise: number;
          source_type: string;
          source_id: string | null;
          movement_date: string;
          actor: string;
          import_batch_id: string | null;
          reason: string;
          created_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [
          {
            foreignKeyName: 'stock_movements_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
        ];
      };
      inventory_balances: {
        Row: {
          product_id: string;
          created_by: string;
          current_bottles: number;
          avg_cost_per_bottle_paise: number;
          last_cost_per_bottle_paise: number;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      excel_import_batches: {
        Row: {
          id: string;
          created_by: string;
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
          summary_json: Json;
          template_id: string | null;
          actor: string;
          created_at: string;
          updated_at: string;
          reversed_at: string | null;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      excel_import_rows: {
        Row: {
          id: string;
          created_by: string;
          batch_id: string;
          sheet_name: string;
          row_number: number;
          destination_category: string;
          raw_json: Json;
          mapped_json: Json;
          status: 'IMPORTED' | 'DUPLICATE_SKIPPED' | 'INVALID' | 'REVERSED';
          message: string;
          target_entity_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      import_templates: {
        Row: {
          id: string;
          created_by: string;
          name: string;
          destination_category: string;
          headers_signature: string;
          mappings_json: Json;
          stock_mode: string;
          auto_approved: boolean;
          created_at: string;
          updated_at: string;
          last_used_at: string | null;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          created_by: string;
          actor: string;
          action: string;
          entity_type: string;
          entity_id: string | null;
          summary: string;
          details_json: Json;
          created_at: string;
        };
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      ensure_user_settings: { Args: Record<string, never>; Returns: Database['public']['Tables']['business_settings']['Row'] };
      record_stock_adjustment: { Args: Record<string, unknown>; Returns: Database['public']['Tables']['stock_movements']['Row'] };
      record_purchase: { Args: Record<string, unknown>; Returns: Database['public']['Tables']['purchases']['Row'] };
      receive_purchase: { Args: { p_purchase_id: string }; Returns: Database['public']['Tables']['purchases']['Row'] };
      record_sale: { Args: Record<string, unknown>; Returns: Database['public']['Tables']['sales']['Row'] };
      confirm_loaded_invoice: { Args: Record<string, unknown>; Returns: Database['public']['Tables']['sales']['Row'] };
      update_confirmed_invoice_returns: { Args: Record<string, unknown>; Returns: Database['public']['Tables']['sales']['Row'] };
      record_due_collection: { Args: Record<string, unknown>; Returns: Database['public']['Tables']['sales']['Row'] };
      update_sale_payment: { Args: Record<string, unknown>; Returns: Database['public']['Tables']['sales']['Row'] };
      record_scheme_fulfilment: { Args: Record<string, unknown>; Returns: Database['public']['Tables']['scheme_fulfilments']['Row'] };
      record_sales_return: { Args: Record<string, unknown>; Returns: Database['public']['Tables']['returns']['Row'] };
      reverse_import_batch: { Args: { p_batch_id: string }; Returns: Database['public']['Tables']['excel_import_batches']['Row'] };
      seed_distributor_demo_data: { Args: Record<string, never>; Returns: number };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
