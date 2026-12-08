export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      department_members: {
        Row: {
          department_id: string
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          department_id: string
          role?: string
          user_id: string
        }
        Update: {
          department_id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "department_members_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "department_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      department_preferences: {
        Row: {
          department_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          department_id: string
          user_id: string
        }
        Update: {
          department_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "department_preferences_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "department_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      department_sap_settings: {
        Row: {
          api_endpoint: string | null
          auth_method: string
          base_url: string | null
          department_id: string
          mock_mode: boolean
          plant: string | null
          sap_client: string | null
          secret: string | null
          storage_location: string | null
          system_id: string | null
          timeout_ms: number
          updated_at: string
          updated_by: string | null
          username: string | null
        }
        ComputedFields: never
        Insert: {
          api_endpoint?: string | null
          auth_method?: string
          base_url?: string | null
          department_id: string
          mock_mode?: boolean
          plant?: string | null
          sap_client?: string | null
          secret?: string | null
          storage_location?: string | null
          system_id?: string | null
          timeout_ms?: number
          updated_at?: string
          updated_by?: string | null
          username?: string | null
        }
        Update: {
          api_endpoint?: string | null
          auth_method?: string
          base_url?: string | null
          department_id?: string
          mock_mode?: boolean
          plant?: string | null
          sap_client?: string | null
          secret?: string | null
          storage_location?: string | null
          system_id?: string | null
          timeout_ms?: number
          updated_at?: string
          updated_by?: string | null
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "department_sap_settings_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: true
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      departments: {
        Row: {
          created_at: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      indents: {
        Row: {
          actual_qty: number | null
          baseline_qty: number | null
          code: string | null
          converted_at: string | null
          converted_by: string | null
          created_at: string
          department_id: string | null
          description: string | null
          id: number
          images: NonNullable<Json>
          indent_no: string
          name_of_materials: string | null
          note: string | null
          notified_qty: number
          ordered_date: string | null
          pr: string | null
          quantity_no: number
          sp: string | null
          status: string | null
          supplied: boolean
          supplied_at: string | null
          supplied_by: string | null
          supplied_qty: number | null
          supply_note: string | null
          supply_status: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actual_qty?: number | null
          baseline_qty?: number | null
          code?: string | null
          converted_at?: string | null
          converted_by?: string | null
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: number
          images?: NonNullable<Json>
          indent_no: string
          name_of_materials?: string | null
          note?: string | null
          notified_qty?: number
          ordered_date?: string | null
          pr?: string | null
          quantity_no?: number
          sp?: string | null
          status?: string | null
          supplied?: boolean
          supplied_at?: string | null
          supplied_by?: string | null
          supplied_qty?: number | null
          supply_note?: string | null
          supply_status?: string | null
          updated_at?: string
        }
        Update: {
          actual_qty?: number | null
          baseline_qty?: number | null
          code?: string | null
          converted_at?: string | null
          converted_by?: string | null
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: number
          images?: NonNullable<Json>
          indent_no?: string
          name_of_materials?: string | null
          note?: string | null
          notified_qty?: number
          ordered_date?: string | null
          pr?: string | null
          quantity_no?: number
          sp?: string | null
          status?: string | null
          supplied?: boolean
          supplied_at?: string | null
          supplied_by?: string | null
          supplied_qty?: number | null
          supply_note?: string | null
          supply_status?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "indents_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      local_orders: {
        Row: {
          created_at: string
          created_by: string | null
          department_id: string | null
          id: number
          linked_material_number: string | null
          manufacturer_part_no: string | null
          material: string | null
          notes: string | null
          purchase_order: string | null
          purchase_requisition: string | null
          quantity_requested: number
          release_date: string | null
          short_text: string | null
          total_value: number | null
          unit_of_measure: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          id?: number
          linked_material_number?: string | null
          manufacturer_part_no?: string | null
          material?: string | null
          notes?: string | null
          purchase_order?: string | null
          purchase_requisition?: string | null
          quantity_requested?: number
          release_date?: string | null
          short_text?: string | null
          total_value?: number | null
          unit_of_measure?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          id?: number
          linked_material_number?: string | null
          manufacturer_part_no?: string | null
          material?: string | null
          notes?: string | null
          purchase_order?: string | null
          purchase_requisition?: string | null
          quantity_requested?: number
          release_date?: string | null
          short_text?: string | null
          total_value?: number | null
          unit_of_measure?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "local_orders_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      material_image_embeddings: {
        Row: {
          created_at: string
          department_id: string | null
          embedding: string
          id: number
          image_key: string
          material_id: number
          model: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id?: string | null
          embedding: string
          id?: number
          image_key: string
          material_id: number
          model?: string
        }
        Update: {
          created_at?: string
          department_id?: string | null
          embedding?: string
          id?: number
          image_key?: string
          material_id?: number
          model?: string
        }
        Relationships: [
          {
            foreignKeyName: "material_image_embeddings_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "material_image_embeddings_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
        ]
      }
      material_orders: {
        Row: {
          added_by: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          department_id: string | null
          id: number
          material_number: string
          notes: string | null
          requested_qty: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          department_id?: string | null
          id?: number
          material_number: string
          notes?: string | null
          requested_qty?: number
          status?: string
          updated_at?: string
        }
        Update: {
          added_by?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          department_id?: string | null
          id?: number
          material_number?: string
          notes?: string | null
          requested_qty?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "material_orders_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      materials: {
        Row: {
          created_at: string
          department_id: string | null
          description: string | null
          id: number
          images: NonNullable<Json>
          location: string | null
          manufacturer_number: string | null
          material_number: string
          name: string
          quantity: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: number
          images?: NonNullable<Json>
          location?: string | null
          manufacturer_number?: string | null
          material_number: string
          name: string
          quantity?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: number
          images?: NonNullable<Json>
          location?: string | null
          manufacturer_number?: string | null
          material_number?: string
          name?: string
          quantity?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "materials_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          actor: string | null
          body: string | null
          change: number
          created_at: string
          department_id: string | null
          id: number
          material_id: number | null
          material_name: string | null
          material_number: string
          quantity_after: number
          quantity_before: number
          read: boolean
          title: string
          type: string
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          body?: string | null
          change?: number
          created_at?: string
          department_id?: string | null
          id?: number
          material_id?: number | null
          material_name?: string | null
          material_number: string
          quantity_after?: number
          quantity_before?: number
          read?: boolean
          title: string
          type: string
        }
        Update: {
          actor?: string | null
          body?: string | null
          change?: number
          created_at?: string
          department_id?: string | null
          id?: number
          material_id?: number | null
          material_name?: string | null
          material_number?: string
          quantity_after?: number
          quantity_before?: number
          read?: boolean
          title?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          created_at: string
          department_id: string | null
          id: number
          material_number: string
          order_number: string
          order_status: string
          quantity: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id?: string | null
          id?: number
          material_number: string
          order_number: string
          order_status: string
          quantity?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          department_id?: string | null
          id?: number
          material_number?: string
          order_number?: string
          order_status?: string
          quantity?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          email: string | null
          full_name: string | null
          id: string
          is_super_admin: boolean
          updated_at: string
          username: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          full_name?: string | null
          id: string
          is_super_admin?: boolean
          updated_at?: string
          username: string
        }
        Update: {
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          is_super_admin?: boolean
          updated_at?: string
          username?: string
        }
        Relationships: []
      }
      sap_integration_settings: {
        Row: {
          api_endpoint: string | null
          auth_method: string
          base_url: string | null
          id: number
          mock_mode: boolean
          plant: string | null
          sap_client: string | null
          secret: string | null
          storage_location: string | null
          system_id: string | null
          timeout_ms: number
          updated_at: string
          updated_by: string | null
          username: string | null
        }
        ComputedFields: never
        Insert: {
          api_endpoint?: string | null
          auth_method?: string
          base_url?: string | null
          id?: number
          mock_mode?: boolean
          plant?: string | null
          sap_client?: string | null
          secret?: string | null
          storage_location?: string | null
          system_id?: string | null
          timeout_ms?: number
          updated_at?: string
          updated_by?: string | null
          username?: string | null
        }
        Update: {
          api_endpoint?: string | null
          auth_method?: string
          base_url?: string | null
          id?: number
          mock_mode?: boolean
          plant?: string | null
          sap_client?: string | null
          secret?: string | null
          storage_location?: string | null
          system_id?: string | null
          timeout_ms?: number
          updated_at?: string
          updated_by?: string | null
          username?: string | null
        }
        Relationships: []
      }
      sap_sync_logs: {
        Row: {
          changes_diff: NonNullable<Json>
          created_at: string
          department_id: string | null
          duration_ms: number
          failed_count: number
          id: string
          message: string | null
          mock: boolean
          new_count: number
          status: string
          total: number
          unchanged_count: number
          updated_count: number
          user_id: string | null
          user_name: string | null
        }
        ComputedFields: never
        Insert: {
          changes_diff?: NonNullable<Json>
          created_at?: string
          department_id?: string | null
          duration_ms?: number
          failed_count?: number
          id?: string
          message?: string | null
          mock?: boolean
          new_count?: number
          status: string
          total?: number
          unchanged_count?: number
          updated_count?: number
          user_id?: string | null
          user_name?: string | null
        }
        Update: {
          changes_diff?: NonNullable<Json>
          created_at?: string
          department_id?: string | null
          duration_ms?: number
          failed_count?: number
          id?: string
          message?: string | null
          mock?: boolean
          new_count?: number
          status?: string
          total?: number
          unchanged_count?: number
          updated_count?: number
          user_id?: string | null
          user_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sap_sync_logs_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      stagnant_access_logs: {
        Row: {
          created_at: string
          department_id: string | null
          id: number
          note: string | null
          success: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id?: string | null
          id?: number
          note?: string | null
          success: boolean
        }
        Update: {
          created_at?: string
          department_id?: string | null
          id?: number
          note?: string | null
          success?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "stagnant_access_logs_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      stagnant_imports: {
        Row: {
          created_at: string
          department_id: string | null
          filename: string
          id: number
          import_year: number | null
          rows_count: number
          rows_inserted: number
          rows_skipped: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id?: string | null
          filename: string
          id?: number
          import_year?: number | null
          rows_count?: number
          rows_inserted?: number
          rows_skipped?: number
        }
        Update: {
          created_at?: string
          department_id?: string | null
          filename?: string
          id?: number
          import_year?: number | null
          rows_count?: number
          rows_inserted?: number
          rows_skipped?: number
        }
        Relationships: [
          {
            foreignKeyName: "stagnant_imports_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      stagnant_items_movements: {
        Row: {
          amount: number
          created_at: string
          department_id: string | null
          id: number
          import_id: number | null
          import_year: number | null
          material_name: string | null
          material_number: string
          posting_date: string
          quantity: number
          row_hash: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          department_id?: string | null
          id?: number
          import_id?: number | null
          import_year?: number | null
          material_name?: string | null
          material_number: string
          posting_date: string
          quantity?: number
          row_hash: string
        }
        Update: {
          amount?: number
          created_at?: string
          department_id?: string | null
          id?: number
          import_id?: number | null
          import_year?: number | null
          material_name?: string | null
          material_number?: string
          posting_date?: string
          quantity?: number
          row_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "stagnant_items_movements_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      stagnant_movements: {
        Row: {
          amount: number
          created_at: string
          department_id: string | null
          id: number
          import_id: number | null
          material_name: string | null
          material_number: string
          posting_date: string
          quantity: number
          row_hash: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          department_id?: string | null
          id?: number
          import_id?: number | null
          material_name?: string | null
          material_number: string
          posting_date: string
          quantity?: number
          row_hash: string
        }
        Update: {
          amount?: number
          created_at?: string
          department_id?: string | null
          id?: number
          import_id?: number | null
          material_name?: string | null
          material_number?: string
          posting_date?: string
          quantity?: number
          row_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "stagnant_movements_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stagnant_movements_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "stagnant_imports"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          change: number
          created_at: string
          department_id: string | null
          id: number
          material_id: number | null
          material_name: string | null
          material_number: string
          quantity_after: number
          quantity_before: number
          reason: string | null
          reference: string | null
        }
        ComputedFields: never
        Insert: {
          change: number
          created_at?: string
          department_id?: string | null
          id?: number
          material_id?: number | null
          material_name?: string | null
          material_number: string
          quantity_after?: number
          quantity_before?: number
          reason?: string | null
          reference?: string | null
        }
        Update: {
          change?: number
          created_at?: string
          department_id?: string | null
          id?: number
          material_id?: number | null
          material_name?: string | null
          material_number?: string
          quantity_after?: number
          quantity_before?: number
          reason?: string | null
          reference?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      user_permissions: {
        Row: {
          created_at: string
          id: string
          permission: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          permission: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          permission?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: string
          user_id: string
        }
        Update: {
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: []
      }
      visual_index_state: {
        Row: {
          id: number
          lease_token: string | null
          lease_until: string | null
          pause_kind: string | null
          pause_message: string | null
          paused: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          lease_token?: string | null
          lease_until?: string | null
          pause_kind?: string | null
          pause_message?: string | null
          paused?: boolean
          updated_at?: string
        }
        Update: {
          id?: number
          lease_token?: string | null
          lease_until?: string | null
          pause_kind?: string | null
          pause_message?: string | null
          paused?: boolean
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      acquire_visual_index_lease: { Args: { token: string }; Returns: boolean }
      can_manage_department_user: {
        Args: { _target: string }
        Returns: boolean
      }
      can_read_inventory: { Args: { _user_id: string }; Returns: boolean }
      current_department: { Args: Record<PropertyKey, never>; Returns: string }
      department_image_access: { Args: { _path: string }; Returns: boolean }
      ensure_profile: {
        Args: { _username: string }
        Returns: {
          created_at: string
          email: string | null
          full_name: string | null
          id: string
          is_super_admin: boolean
          updated_at: string
          username: string
        }
        SetofOptions: {
          from: "*"
          to: "profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      has_any_permission: {
        Args: { _permissions: string[]; _user_id: string }
        Returns: boolean
      }
      has_permission: {
        Args: { _permission: string; _user_id: string }
        Returns: boolean
      }
      is_department_manager: {
        Args: { _department_id: string; _user_id: string }
        Returns: boolean
      }
      is_super_admin: { Args: { _user_id: string }; Returns: boolean }
      latest_material_supply_prices: {
        Args: Record<PropertyKey, never>
        Returns: {
          amount: number
          material_number: string
          quantity: number
          supply_date: string
        }[]
      }
      match_material_images: {
        Args: { match_count?: number; query_embedding: string }
        Returns: {
          image_key: string
          material_id: number
          similarity: number
        }[]
      }
      needs_bootstrap: { Args: Record<PropertyKey, never>; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
