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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      attendance_sessions: {
        Row: {
          check_in_latitude: number | null
          check_in_longitude: number | null
          check_out_latitude: number | null
          check_out_longitude: number | null
          checked_in_at: string
          checked_out_at: string | null
          created_at: string
          id: string
          organization_id: string
          team_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          check_in_latitude?: number | null
          check_in_longitude?: number | null
          check_out_latitude?: number | null
          check_out_longitude?: number | null
          checked_in_at?: string
          checked_out_at?: string | null
          created_at?: string
          id?: string
          organization_id: string
          team_id?: string | null
          user_id: string
        }
        Update: {
          check_in_latitude?: number | null
          check_in_longitude?: number | null
          check_out_latitude?: number | null
          check_out_longitude?: number | null
          checked_in_at?: string
          checked_out_at?: string | null
          created_at?: string
          id?: string
          organization_id?: string
          team_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_sessions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
          new_values: Json | null
          old_values: Json | null
          organization_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          organization_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          organization_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_account_secrets: {
        Row: {
          account_id: string
          ciphertext: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          ciphertext: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          ciphertext?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "comm_account_secrets_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "comm_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_accounts: {
        Row: {
          address: string
          channel: Database["public"]["Enums"]["comm_channel"]
          created_at: string
          created_by: string | null
          display_name: string
          id: string
          last_error: string | null
          last_synced_at: string | null
          organization_id: string
          owner_id: string | null
          settings: NonNullable<Json>
          status: string
          sync_cursor: NonNullable<Json>
          sync_status: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address: string
          channel: Database["public"]["Enums"]["comm_channel"]
          created_at?: string
          created_by?: string | null
          display_name: string
          id?: string
          last_error?: string | null
          last_synced_at?: string | null
          organization_id: string
          owner_id?: string | null
          settings?: NonNullable<Json>
          status?: string
          sync_cursor?: NonNullable<Json>
          sync_status?: string | null
          updated_at?: string
        }
        Update: {
          address?: string
          channel?: Database["public"]["Enums"]["comm_channel"]
          created_at?: string
          created_by?: string | null
          display_name?: string
          id?: string
          last_error?: string | null
          last_synced_at?: string | null
          organization_id?: string
          owner_id?: string | null
          settings?: NonNullable<Json>
          status?: string
          sync_cursor?: NonNullable<Json>
          sync_status?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "comm_accounts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_accounts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_accounts_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_attachments: {
        Row: {
          attempts: number
          bucket: string
          created_at: string
          file_name: string
          id: string
          last_error: string | null
          message_id: string
          mime_type: string
          next_attempt_at: string
          organization_id: string
          provider_media_id: string | null
          saved_asset_id: string | null
          size_bytes: number | null
          source_asset_id: string | null
          status: string
          storage_path: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          bucket?: string
          created_at?: string
          file_name?: string
          id?: string
          last_error?: string | null
          message_id: string
          mime_type?: string
          next_attempt_at?: string
          organization_id: string
          provider_media_id?: string | null
          saved_asset_id?: string | null
          size_bytes?: number | null
          source_asset_id?: string | null
          status?: string
          storage_path?: string | null
        }
        Update: {
          attempts?: number
          bucket?: string
          created_at?: string
          file_name?: string
          id?: string
          last_error?: string | null
          message_id?: string
          mime_type?: string
          next_attempt_at?: string
          organization_id?: string
          provider_media_id?: string | null
          saved_asset_id?: string | null
          size_bytes?: number | null
          source_asset_id?: string | null
          status?: string
          storage_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "comm_attachments_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "comm_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_attachments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_attachments_saved_asset_id_fkey"
            columns: ["saved_asset_id"]
            isOneToOne: false
            referencedRelation: "lead_assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_attachments_source_asset_id_fkey"
            columns: ["source_asset_id"]
            isOneToOne: false
            referencedRelation: "lead_assets"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_conversations: {
        Row: {
          account_id: string
          assigned_to: string | null
          channel: Database["public"]["Enums"]["comm_channel"]
          contact_address: string
          contact_name: string | null
          created_at: string
          created_by: string | null
          id: string
          last_direction: Database["public"]["Enums"]["comm_direction"] | null
          last_inbound_at: string | null
          last_message_at: string | null
          last_message_preview: string | null
          last_outbound_at: string | null
          lead_id: string | null
          lead_match: string
          organization_id: string
          subject: string | null
          thread_key: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          assigned_to?: string | null
          channel: Database["public"]["Enums"]["comm_channel"]
          contact_address: string
          contact_name?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          last_direction?: Database["public"]["Enums"]["comm_direction"] | null
          last_inbound_at?: string | null
          last_message_at?: string | null
          last_message_preview?: string | null
          last_outbound_at?: string | null
          lead_id?: string | null
          lead_match?: string
          organization_id: string
          subject?: string | null
          thread_key: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          assigned_to?: string | null
          channel?: Database["public"]["Enums"]["comm_channel"]
          contact_address?: string
          contact_name?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          last_direction?: Database["public"]["Enums"]["comm_direction"] | null
          last_inbound_at?: string | null
          last_message_at?: string | null
          last_message_preview?: string | null
          last_outbound_at?: string | null
          lead_id?: string | null
          lead_match?: string
          organization_id?: string
          subject?: string | null
          thread_key?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "comm_conversations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "comm_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_conversations_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_conversations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_conversations_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_conversations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_drafts: {
        Row: {
          bcc_addresses: string[]
          body: string
          cc_addresses: string[]
          conversation_id: string
          created_at: string
          id: string
          is_forward: boolean
          organization_id: string
          subject: string | null
          to_addresses: string[]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          bcc_addresses?: string[]
          body?: string
          cc_addresses?: string[]
          conversation_id: string
          created_at?: string
          id?: string
          is_forward?: boolean
          organization_id: string
          subject?: string | null
          to_addresses?: string[]
          updated_at?: string
          user_id?: string
        }
        Update: {
          bcc_addresses?: string[]
          body?: string
          cc_addresses?: string[]
          conversation_id?: string
          created_at?: string
          id?: string
          is_forward?: boolean
          organization_id?: string
          subject?: string | null
          to_addresses?: string[]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comm_drafts_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "comm_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_drafts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_drafts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_messages: {
        Row: {
          account_id: string
          bcc_addresses: string[]
          body: string
          cc_addresses: string[]
          conversation_id: string
          created_at: string
          direction: Database["public"]["Enums"]["comm_direction"]
          email_references: string[]
          error: Json | null
          from_address: string | null
          id: string
          in_reply_to: string | null
          kind: string
          organization_id: string
          provider_message_id: string | null
          provider_timestamp: string | null
          sender_id: string | null
          status: string
          status_times: NonNullable<Json>
          subject: string | null
          template_name: string | null
          to_addresses: string[]
        }
        ComputedFields: never
        Insert: {
          account_id: string
          bcc_addresses?: string[]
          body?: string
          cc_addresses?: string[]
          conversation_id: string
          created_at?: string
          direction: Database["public"]["Enums"]["comm_direction"]
          email_references?: string[]
          error?: Json | null
          from_address?: string | null
          id?: string
          in_reply_to?: string | null
          kind?: string
          organization_id: string
          provider_message_id?: string | null
          provider_timestamp?: string | null
          sender_id?: string | null
          status: string
          status_times?: NonNullable<Json>
          subject?: string | null
          template_name?: string | null
          to_addresses?: string[]
        }
        Update: {
          account_id?: string
          bcc_addresses?: string[]
          body?: string
          cc_addresses?: string[]
          conversation_id?: string
          created_at?: string
          direction?: Database["public"]["Enums"]["comm_direction"]
          email_references?: string[]
          error?: Json | null
          from_address?: string | null
          id?: string
          in_reply_to?: string | null
          kind?: string
          organization_id?: string
          provider_message_id?: string | null
          provider_timestamp?: string | null
          sender_id?: string | null
          status?: string
          status_times?: NonNullable<Json>
          subject?: string | null
          template_name?: string | null
          to_addresses?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "comm_messages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "comm_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "comm_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_messages_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_notes: {
        Row: {
          author_id: string | null
          body: string
          conversation_id: string
          created_at: string
          id: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          body: string
          conversation_id: string
          created_at?: string
          id?: string
          organization_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          conversation_id?: string
          created_at?: string
          id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comm_notes_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_notes_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "comm_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_notes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_preferences: {
        Row: {
          created_at: string
          notify_assigned: boolean
          notify_email: boolean
          notify_whatsapp: boolean
          organization_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          notify_assigned?: boolean
          notify_email?: boolean
          notify_whatsapp?: boolean
          organization_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          notify_assigned?: boolean
          notify_email?: boolean
          notify_whatsapp?: boolean
          organization_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comm_preferences_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_reads: {
        Row: {
          archived_at: string | null
          conversation_id: string
          last_read_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          conversation_id: string
          last_read_at?: string
          user_id: string
        }
        Update: {
          archived_at?: string | null
          conversation_id?: string
          last_read_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comm_reads_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "comm_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_reads_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_status_updates: {
        Row: {
          created_at: string
          delivery_id: string
          errors: Json | null
          id: string
          item_index: number
          provider_message_id: string
          provider_timestamp: string | null
          recipient: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivery_id: string
          errors?: Json | null
          id?: string
          item_index: number
          provider_message_id: string
          provider_timestamp?: string | null
          recipient?: string | null
          status: string
        }
        Update: {
          created_at?: string
          delivery_id?: string
          errors?: Json | null
          id?: string
          item_index?: number
          provider_message_id?: string
          provider_timestamp?: string | null
          recipient?: string | null
          status?: string
        }
        Relationships: []
      }
      employee_locations: {
        Row: {
          accuracy_m: number | null
          id: string
          is_sharing: boolean
          latitude: number
          longitude: number
          organization_id: string
          recorded_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accuracy_m?: number | null
          id?: string
          is_sharing?: boolean
          latitude: number
          longitude: number
          organization_id: string
          recorded_at?: string
          user_id: string
        }
        Update: {
          accuracy_m?: number | null
          id?: string
          is_sharing?: boolean
          latitude?: number
          longitude?: number
          organization_id?: string
          recorded_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_locations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_locations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_activities: {
        Row: {
          created_at: string
          description: string
          id: string
          lead_id: string
          metadata: NonNullable<Json>
          occurred_at: string
          organization_id: string
          type: Database["public"]["Enums"]["activity_type"]
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string
          id?: string
          lead_id: string
          metadata?: NonNullable<Json>
          occurred_at?: string
          organization_id: string
          type: Database["public"]["Enums"]["activity_type"]
          user_id?: string | null
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          lead_id?: string
          metadata?: NonNullable<Json>
          occurred_at?: string
          organization_id?: string
          type?: Database["public"]["Enums"]["activity_type"]
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_activities_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_activities_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_activities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_assets: {
        Row: {
          category: string
          created_at: string
          direction: string
          id: string
          lead_id: string
          mime_type: string
          name: string
          organization_id: string
          ready: boolean
          size_bytes: number
          storage_path: string
          uploaded_by: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          direction: string
          id?: string
          lead_id: string
          mime_type: string
          name: string
          organization_id: string
          ready?: boolean
          size_bytes: number
          storage_path: string
          uploaded_by: string
        }
        Update: {
          category?: string
          created_at?: string
          direction?: string
          id?: string
          lead_id?: string
          mime_type?: string
          name?: string
          organization_id?: string
          ready?: boolean
          size_bytes?: number
          storage_path?: string
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_assets_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assets_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assets_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_assignments: {
        Row: {
          assigned_by: string | null
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["assignment_kind"]
          lead_id: string
          new_owner_id: string | null
          new_team_id: string | null
          notes: string | null
          organization_id: string
          previous_owner_id: string | null
          previous_team_id: string | null
          reason: Database["public"]["Enums"]["transfer_reason"] | null
          transfer_request_id: string | null
        }
        ComputedFields: never
        Insert: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          kind: Database["public"]["Enums"]["assignment_kind"]
          lead_id: string
          new_owner_id?: string | null
          new_team_id?: string | null
          notes?: string | null
          organization_id: string
          previous_owner_id?: string | null
          previous_team_id?: string | null
          reason?: Database["public"]["Enums"]["transfer_reason"] | null
          transfer_request_id?: string | null
        }
        Update: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["assignment_kind"]
          lead_id?: string
          new_owner_id?: string | null
          new_team_id?: string | null
          notes?: string | null
          organization_id?: string
          previous_owner_id?: string | null
          previous_team_id?: string | null
          reason?: Database["public"]["Enums"]["transfer_reason"] | null
          transfer_request_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_assignments_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assignments_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assignments_new_owner_id_fkey"
            columns: ["new_owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assignments_new_team_id_fkey"
            columns: ["new_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assignments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assignments_previous_owner_id_fkey"
            columns: ["previous_owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_assignments_previous_team_id_fkey"
            columns: ["previous_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_collaborators: {
        Row: {
          added_by: string | null
          created_at: string
          id: string
          lead_id: string
          organization_id: string
          role: Database["public"]["Enums"]["collaborator_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          created_at?: string
          id?: string
          lead_id: string
          organization_id: string
          role?: Database["public"]["Enums"]["collaborator_role"]
          user_id: string
        }
        Update: {
          added_by?: string | null
          created_at?: string
          id?: string
          lead_id?: string
          organization_id?: string
          role?: Database["public"]["Enums"]["collaborator_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_collaborators_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_collaborators_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_collaborators_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_collaborators_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_status_history: {
        Row: {
          changed_by: string | null
          created_at: string
          from_status: Database["public"]["Enums"]["lead_status"] | null
          id: string
          lead_id: string
          lost_reason: Database["public"]["Enums"]["lost_reason"] | null
          notes: string | null
          organization_id: string
          to_status: Database["public"]["Enums"]["lead_status"]
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string
          from_status?: Database["public"]["Enums"]["lead_status"] | null
          id?: string
          lead_id: string
          lost_reason?: Database["public"]["Enums"]["lost_reason"] | null
          notes?: string | null
          organization_id: string
          to_status: Database["public"]["Enums"]["lead_status"]
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          from_status?: Database["public"]["Enums"]["lead_status"] | null
          id?: string
          lead_id?: string
          lost_reason?: Database["public"]["Enums"]["lost_reason"] | null
          notes?: string | null
          organization_id?: string
          to_status?: Database["public"]["Enums"]["lead_status"]
        }
        Relationships: [
          {
            foreignKeyName: "lead_status_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_status_history_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_status_history_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_transfer_requests: {
        Row: {
          created_at: string
          from_owner_id: string | null
          from_team_id: string | null
          id: string
          is_cross_team: boolean
          lead_id: string
          notes: string | null
          organization_id: string
          reason: Database["public"]["Enums"]["transfer_reason"]
          requested_by: string | null
          review_notes: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["transfer_request_status"]
          to_owner_id: string
          to_team_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          from_owner_id?: string | null
          from_team_id?: string | null
          id?: string
          is_cross_team?: boolean
          lead_id: string
          notes?: string | null
          organization_id: string
          reason: Database["public"]["Enums"]["transfer_reason"]
          requested_by?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["transfer_request_status"]
          to_owner_id: string
          to_team_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          from_owner_id?: string | null
          from_team_id?: string | null
          id?: string
          is_cross_team?: boolean
          lead_id?: string
          notes?: string | null
          organization_id?: string
          reason?: Database["public"]["Enums"]["transfer_reason"]
          requested_by?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["transfer_request_status"]
          to_owner_id?: string
          to_team_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_transfer_requests_from_owner_id_fkey"
            columns: ["from_owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_transfer_requests_from_team_id_fkey"
            columns: ["from_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_transfer_requests_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_transfer_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_transfer_requests_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_transfer_requests_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_transfer_requests_to_owner_id_fkey"
            columns: ["to_owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_transfer_requests_to_team_id_fkey"
            columns: ["to_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          locked_in_value: number | null
          locked_in_at: string | null
          locked_in_by: string | null
          lock_in_method: string | null
          unlocked_at: string | null
          unlocked_by: string | null
          lock_change_reason: string | null
          address: string | null
          assigned_at: string | null
          assigned_by: string | null
          boq_notes: string | null
          boq_status: string | null
          company_name: string | null
          contact_person: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          description: string | null
          email: string | null
          estimated_value: number | null
          follow_up_notified_for: string | null
          id: string
          latitude: number | null
          lead_date: string
          lead_number: number
          location: unknown
          longitude: number | null
          lost_notes: string | null
          lost_reason: Database["public"]["Enums"]["lost_reason"] | null
          name: string
          next_follow_up_at: string | null
          organization_id: string
          owner_id: string | null
          phone: string | null
          phone_normalized: string | null
          priority: Database["public"]["Enums"]["lead_priority"]
          progress: number
          progress_updated_at: string | null
          progress_updated_by: string | null
          project_type: string | null
          source: string | null
          status: Database["public"]["Enums"]["lead_status"]
          team_id: string | null
          territory_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          locked_in_value?: number | null
          locked_in_at?: string | null
          locked_in_by?: string | null
          lock_in_method?: string | null
          unlocked_at?: string | null
          unlocked_by?: string | null
          lock_change_reason?: string | null
          address?: string | null
          assigned_at?: string | null
          assigned_by?: string | null
          boq_notes?: string | null
          boq_status?: string | null
          company_name?: string | null
          contact_person?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          description?: string | null
          email?: string | null
          estimated_value?: number | null
          follow_up_notified_for?: string | null
          id?: string
          latitude?: number | null
          lead_date?: string
          lead_number?: never
          location?: unknown
          longitude?: number | null
          lost_notes?: string | null
          lost_reason?: Database["public"]["Enums"]["lost_reason"] | null
          name: string
          next_follow_up_at?: string | null
          organization_id: string
          owner_id?: string | null
          phone?: string | null
          phone_normalized?: string | null
          priority?: Database["public"]["Enums"]["lead_priority"]
          progress?: number
          progress_updated_at?: string | null
          progress_updated_by?: string | null
          project_type?: string | null
          source?: string | null
          status?: Database["public"]["Enums"]["lead_status"]
          team_id?: string | null
          territory_id?: string | null
          updated_at?: string
        }
        Update: {
          locked_in_value?: number | null
          locked_in_at?: string | null
          locked_in_by?: string | null
          lock_in_method?: string | null
          unlocked_at?: string | null
          unlocked_by?: string | null
          lock_change_reason?: string | null
          address?: string | null
          assigned_at?: string | null
          assigned_by?: string | null
          boq_notes?: string | null
          boq_status?: string | null
          company_name?: string | null
          contact_person?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          description?: string | null
          email?: string | null
          estimated_value?: number | null
          follow_up_notified_for?: string | null
          id?: string
          latitude?: number | null
          lead_date?: string
          lead_number?: never
          location?: unknown
          longitude?: number | null
          lost_notes?: string | null
          lost_reason?: Database["public"]["Enums"]["lost_reason"] | null
          name?: string
          next_follow_up_at?: string | null
          organization_id?: string
          owner_id?: string | null
          phone?: string | null
          phone_normalized?: string | null
          priority?: Database["public"]["Enums"]["lead_priority"]
          progress?: number
          progress_updated_at?: string | null
          progress_updated_by?: string | null
          project_type?: string | null
          source?: string | null
          status?: Database["public"]["Enums"]["lead_status"]
          team_id?: string | null
          territory_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_locked_in_by_fkey"
            columns: ["locked_in_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_unlocked_by_fkey"
            columns: ["unlocked_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_progress_updated_by_fkey"
            columns: ["progress_updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_territory_id_fkey"
            columns: ["territory_id"]
            isOneToOne: false
            referencedRelation: "territories"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          link: string | null
          organization_id: string
          read_at: string | null
          title: string
          type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          link?: string | null
          organization_id: string
          read_at?: string | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          link?: string | null
          organization_id?: string
          read_at?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_settings: {
        Row: {
          admins_can_grant_owner: boolean
          attendance_geofence_enabled: boolean
          location_stale_minutes: number
          location_update_seconds: number
          map_center_lat: number
          map_center_lng: number
          map_default_zoom: number
          map_tile_attribution: string
          map_tile_url: string
          office_latitude: number | null
          office_longitude: number | null
          office_radius_m: number
          organization_id: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admins_can_grant_owner?: boolean
          attendance_geofence_enabled?: boolean
          location_stale_minutes?: number
          location_update_seconds?: number
          map_center_lat?: number
          map_center_lng?: number
          map_default_zoom?: number
          map_tile_attribution?: string
          map_tile_url?: string
          office_latitude?: number | null
          office_longitude?: number | null
          office_radius_m?: number
          organization_id: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          admins_can_grant_owner?: boolean
          attendance_geofence_enabled?: boolean
          location_stale_minutes?: number
          location_update_seconds?: number
          map_center_lat?: number
          map_center_lng?: number
          map_default_zoom?: number
          map_tile_attribution?: string
          map_tile_url?: string
          office_latitude?: number | null
          office_longitude?: number | null
          office_radius_m?: number
          organization_id?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_settings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          created_at: string
          id: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      personal_notes: {
        Row: {
          content: string
          created_at: string
          id: string
          organization_id: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content?: string
          created_at?: string
          id?: string
          organization_id: string
          title: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          organization_id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "personal_notes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_notes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          avatar_path: string | null
          avatar_url: string | null
          created_at: string
          email: string
          email_verified_at: string | null
          full_name: string
          gender: string | null
          id: string
          job_title: string | null
          last_active_at: string | null
          location_sharing: boolean
          onboarding_completed_at: string | null
          organization_id: string
          phone: string | null
          primary_team_id: string | null
          rejection_reason: string | null
          status: Database["public"]["Enums"]["account_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          avatar_path?: string | null
          avatar_url?: string | null
          created_at?: string
          email: string
          email_verified_at?: string | null
          full_name?: string
          gender?: string | null
          id: string
          job_title?: string | null
          last_active_at?: string | null
          location_sharing?: boolean
          onboarding_completed_at?: string | null
          organization_id: string
          phone?: string | null
          primary_team_id?: string | null
          rejection_reason?: string | null
          status?: Database["public"]["Enums"]["account_status"]
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          avatar_path?: string | null
          avatar_url?: string | null
          created_at?: string
          email?: string
          email_verified_at?: string | null
          full_name?: string
          gender?: string | null
          id?: string
          job_title?: string | null
          last_active_at?: string | null
          location_sharing?: boolean
          onboarding_completed_at?: string | null
          organization_id?: string
          phone?: string | null
          primary_team_id?: string | null
          rejection_reason?: string | null
          status?: Database["public"]["Enums"]["account_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_primary_team_fk"
            columns: ["primary_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          assigned_to: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          description: string | null
          due_at: string | null
          id: string
          kind: Database["public"]["Enums"]["task_kind"]
          lead_id: string | null
          organization_id: string
          overdue_notified_at: string | null
          priority: Database["public"]["Enums"]["lead_priority"]
          status: Database["public"]["Enums"]["task_status"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_at?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["task_kind"]
          lead_id?: string | null
          organization_id: string
          overdue_notified_at?: string | null
          priority?: Database["public"]["Enums"]["lead_priority"]
          status?: Database["public"]["Enums"]["task_status"]
          title: string
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_at?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["task_kind"]
          lead_id?: string | null
          organization_id?: string
          overdue_notified_at?: string | null
          priority?: Database["public"]["Enums"]["lead_priority"]
          status?: Database["public"]["Enums"]["task_status"]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      team_memberships: {
        Row: {
          created_at: string
          id: string
          is_primary: boolean
          organization_id: string
          role: Database["public"]["Enums"]["team_member_role"]
          team_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_primary?: boolean
          organization_id: string
          role?: Database["public"]["Enums"]["team_member_role"]
          team_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_primary?: boolean
          organization_id?: string
          role?: Database["public"]["Enums"]["team_member_role"]
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_memberships_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_memberships_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_memberships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          color: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          is_active: boolean
          name: string
          organization_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          color?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          name: string
          organization_id: string
          updated_at?: string
        }
        Update: {
          color?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          name?: string
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "teams_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "teams_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      territories: {
        Row: {
          area_sq_km: number | null
          assigned_to: string | null
          boundary: unknown
          boundary_geojson: NonNullable<Json>
          color: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          name: string
          organization_id: string
          status: Database["public"]["Enums"]["territory_status"]
          team_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          area_sq_km?: number | null
          assigned_to?: string | null
          boundary: unknown
          boundary_geojson: NonNullable<Json>
          color?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name: string
          organization_id: string
          status?: Database["public"]["Enums"]["territory_status"]
          team_id?: string | null
          updated_at?: string
        }
        Update: {
          area_sq_km?: number | null
          assigned_to?: string | null
          boundary?: unknown
          boundary_geojson?: NonNullable<Json>
          color?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name?: string
          organization_id?: string
          status?: Database["public"]["Enums"]["territory_status"]
          team_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "territories_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territories_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territories_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territories_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      territory_assignments: {
        Row: {
          assigned_by: string | null
          assigned_to: string | null
          created_at: string
          id: string
          organization_id: string
          team_id: string | null
          territory_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_by?: string | null
          assigned_to?: string | null
          created_at?: string
          id?: string
          organization_id: string
          team_id?: string | null
          territory_id: string
        }
        Update: {
          assigned_by?: string | null
          assigned_to?: string | null
          created_at?: string
          id?: string
          organization_id?: string
          team_id?: string | null
          territory_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "territory_assignments_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territory_assignments_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territory_assignments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territory_assignments_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territory_assignments_territory_id_fkey"
            columns: ["territory_id"]
            isOneToOne: false
            referencedRelation: "territories"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          organization_id: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          organization_id: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          organization_id?: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_webhook_events: {
        Row: {
          attempts: number
          delivery_id: string
          event: string
          id: string
          next_attempt_at: string
          organization_id: string | null
          payload: NonNullable<Json>
          processed_at: string | null
          processing_error: string | null
          received_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          delivery_id: string
          event: string
          id?: string
          next_attempt_at?: string
          organization_id?: string | null
          payload: NonNullable<Json>
          processed_at?: string | null
          processing_error?: string | null
          received_at?: string
        }
        Update: {
          attempts?: number
          delivery_id?: string
          event?: string
          id?: string
          next_attempt_at?: string
          organization_id?: string | null
          payload?: NonNullable<Json>
          processed_at?: string | null
          processing_error?: string | null
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_webhook_events_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      add_lead_collaborator: {
        Args: {
          _lead_id: string
          _role: Database["public"]["Enums"]["collaborator_role"]
          _user_id: string
        }
        Returns: undefined
      }
      add_team_manager: {
        Args: { _team_id: string; _user_id: string }
        Returns: undefined
      }
      approve_member: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _team_id: string
          _user_id: string
        }
        Returns: undefined
      }
      cancel_lead_transfer: {
        Args: { _request_id: string }
        Returns: undefined
      }
      change_lead_lock_in: {
        Args: { _lead: string; _action: string; _expected: string; _value?: string; _reason?: string }
        Returns: undefined
      }
      change_lead_status: {
        Args: {
          _follow_up_at?: string
          _lead_id: string
          _lost_reason?: Database["public"]["Enums"]["lost_reason"]
          _notes?: string
          _status: Database["public"]["Enums"]["lead_status"]
        }
        Returns: undefined
      }
      check_territory_overlaps: {
        Args: { _exclude_id?: string; _geojson: Json }
        Returns: {
          id: string
          name: string
          overlap_sq_km: number
        }[]
      }
      comm_add_note: {
        Args: { _body: string; _conversation: string }
        Returns: string
      }
      comm_assign: {
        Args: { _conversation: string; _user: string }
        Returns: undefined
      }
      comm_delete_note: { Args: { _note: string }; Returns: undefined }
      comm_disconnect_account: {
        Args: { _account: string }
        Returns: undefined
      }
      comm_ingest: { Args: { _account: string; _m: Json }; Returns: Json }
      comm_link_lead: {
        Args: { _conversation: string; _lead: string }
        Returns: undefined
      }
      comm_log_template_change: {
        Args: { _action: string; _name: string }
        Returns: undefined
      }
      comm_mark_attachment_saved: {
        Args: { _asset: string; _attachment: string }
        Returns: undefined
      }
      comm_mark_outbound: {
        Args: {
          _error: Json
          _message: string
          _ok: boolean
          _provider_id: string
        }
        Returns: undefined
      }
      comm_mark_read: { Args: { _conversation: string }; Returns: undefined }
      comm_mark_unread: { Args: { _conversation: string }; Returns: undefined }
      comm_prepare_outbound: {
        Args: {
          _asset_ids: string[]
          _bcc: string[]
          _body: string
          _cc: string[]
          _conversation: string
          _in_reply_to: string
          _kind: string
          _references: string[]
          _subject: string
          _template_name: string
          _to: string[]
          _uploads: Json
        }
        Returns: string
      }
      comm_record_status: {
        Args: {
          _delivery: string
          _errors: Json
          _idx: number
          _pid: string
          _recipient: string
          _status: string
          _ts: string
        }
        Returns: undefined
      }
      comm_register_account: {
        Args: {
          _address: string
          _channel: Database["public"]["Enums"]["comm_channel"]
          _display_name: string
          _settings: Json
        }
        Returns: string
      }
      comm_set_archived: {
        Args: { _archived: boolean; _conversation: string }
        Returns: undefined
      }
      comm_start_conversation: {
        Args: {
          _account: string
          _contact: string
          _lead: string
          _name: string
          _subject: string
          _thread_key: string
        }
        Returns: string
      }
      complete_lead_asset: { Args: { _id: string }; Returns: undefined }
      delete_lead_asset: { Args: { _id: string }; Returns: undefined }
      delete_team: { Args: { _team_id: string }; Returns: undefined }
      delete_territory: { Args: { _id: string }; Returns: undefined }
      find_lead_duplicates: {
        Args: { _email: string; _exclude_id?: string; _phone: string }
        Returns: {
          accessible: boolean
          company_name: string
          id: string
          match: string
          name: string
        }[]
      }
      get_latest_locations: {
        Args: Record<PropertyKey, never>
        Returns: {
          accuracy_m: number
          is_sharing: boolean
          latitude: number
          longitude: number
          recorded_at: string
          user_id: string
        }[]
      }
      get_member_stats: {
        Args: Record<PropertyKey, never>
        Returns: {
          last_activity_at: string
          open_leads: number
          open_tasks: number
          overdue_tasks: number
          user_id: string
          won_leads: number
        }[]
      }
      get_leads_log: {
        Args: {
          _period?: string
          _from?: string
          _to?: string
          _actor?: string
          _category?: string
          _team?: string
          _source?: string
          _search?: string
          _lead_search?: string
          _oldest?: boolean
          _page?: number
          _export?: boolean
        }
        Returns: Json
      }
      get_report_summary: {
        Args: { _since?: string; _team_id?: string }
        Returns: Json
      }
      my_lead_access: { Args: { _lead_id: string }; Returns: string }
      reassign_member_leads: {
        Args: { _from_user: string; _to_user: string }
        Returns: number
      }
      record_attendance: {
        Args: { _action: string; _latitude?: number; _longitude?: number }
        Returns: string
      }
      reject_member: {
        Args: { _reason: string; _user_id: string }
        Returns: undefined
      }
      remove_lead_collaborator: {
        Args: { _lead_id: string; _user_id: string }
        Returns: undefined
      }
      remove_team_manager: {
        Args: { _team_id: string; _user_id: string }
        Returns: undefined
      }
      request_lead_transfer: {
        Args: {
          _lead_id: string
          _notes?: string
          _reason: Database["public"]["Enums"]["transfer_reason"]
          _to_owner_id: string
        }
        Returns: string
      }
      reserve_lead_asset: {
        Args: {
          _category: string
          _direction: string
          _lead_id: string
          _mime_type: string
          _name: string
          _size: number
        }
        Returns: {
          category: string
          created_at: string
          direction: string
          id: string
          lead_id: string
          mime_type: string
          name: string
          organization_id: string
          ready: boolean
          size_bytes: number
          storage_path: string
          uploaded_by: string
        }
        SetofOptions: {
          from: "*"
          to: "lead_assets"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reset_member_onboarding: {
        Args: { _user_id: string }
        Returns: undefined
      }
      review_lead_transfer: {
        Args: { _approve: boolean; _notes?: string; _request_id: string }
        Returns: undefined
      }
      save_attendance_settings: {
        Args: {
          _enabled: boolean
          _latitude?: number
          _longitude?: number
          _radius?: number
          _timezone: string
        }
        Returns: undefined
      }
      save_my_profile: {
        Args: {
          _avatar_path?: string
          _gender?: string
          _job_title?: string
          _name: string
          _phone?: string
        }
        Returns: undefined
      }
      save_territory: {
        Args: {
          _assigned_to: string
          _color: string
          _description: string
          _geojson: Json
          _id: string
          _name: string
          _status: Database["public"]["Enums"]["territory_status"]
          _team_id: string
        }
        Returns: string
      }
      secured_projects: {
        Args: {
          _employee?: string
          _team?: string
          _territory?: string
          _search?: string
          _from?: string
          _to?: string
          _sort?: string
          _page?: number
          _include_rows?: boolean
          _eligible?: boolean
        }
        Returns: Json
      }
      set_lead_progress: {
        Args: { _lead_id: string; _progress: number }
        Returns: undefined
      }
      set_member_primary_team: {
        Args: { _team_id: string; _user_id: string }
        Returns: undefined
      }
      set_member_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: undefined
      }
      set_member_status: {
        Args: {
          _status: Database["public"]["Enums"]["account_status"]
          _user_id: string
        }
        Returns: undefined
      }
      soft_delete_lead: { Args: { _lead_id: string }; Returns: undefined }
      transfer_lead: {
        Args: {
          _lead_id: string
          _new_owner_id: string
          _notes?: string
          _reason?: Database["public"]["Enums"]["transfer_reason"]
        }
        Returns: undefined
      }
    }
    Enums: {
      account_status:
        | "pending_verification"
        | "pending_approval"
        | "active"
        | "rejected"
        | "suspended"
        | "deactivated"
      activity_type:
        | "project_lock_in"
        | "call"
        | "meeting"
        | "visit"
        | "note"
        | "email"
        | "check_in"
        | "lead_created"
        | "lead_assignment"
        | "lead_transfer"
        | "status_change"
        | "collaborator_change"
      app_role: "developer" | "admin" | "manager" | "employee"
      assignment_kind:
        | "assignment"
        | "transfer"
        | "cross_team_transfer"
        | "offboarding"
      collaborator_role: "viewer" | "contributor" | "editor"
      comm_channel: "whatsapp" | "email"
      comm_direction: "inbound" | "outbound"
      lead_priority: "low" | "normal" | "high" | "urgent"
      lead_status:
        | "new"
        | "contacted"
        | "qualified"
        | "site_visit_scheduled"
        | "site_visit_completed"
        | "proposal_sent"
        | "negotiation"
        | "on_hold"
        | "won"
        | "lost"
      lost_reason:
        | "price"
        | "competitor"
        | "timing"
        | "budget"
        | "not_qualified"
        | "other"
      task_kind: "manual" | "site_visit" | "on_hold_reminder"
      task_status: "pending" | "in_progress" | "completed" | "cancelled"
      team_member_role: "manager" | "member"
      territory_status: "active" | "inactive"
      transfer_reason:
        | "workload"
        | "territory_reassignment"
        | "employee_unavailable"
        | "employee_departure"
        | "management_decision"
        | "other"
      transfer_request_status: "pending" | "approved" | "rejected" | "cancelled"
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
    Enums: {
      account_status: [
        "pending_verification",
        "pending_approval",
        "active",
        "rejected",
        "suspended",
        "deactivated",
      ],
      activity_type: [
        "project_lock_in",
        "call",
        "meeting",
        "visit",
        "note",
        "email",
        "check_in",
        "lead_created",
        "lead_assignment",
        "lead_transfer",
        "status_change",
        "collaborator_change",
      ],
      app_role: ["developer", "admin", "manager", "employee"],
      assignment_kind: [
        "assignment",
        "transfer",
        "cross_team_transfer",
        "offboarding",
      ],
      collaborator_role: ["viewer", "contributor", "editor"],
      comm_channel: ["whatsapp", "email"],
      comm_direction: ["inbound", "outbound"],
      lead_priority: ["low", "normal", "high", "urgent"],
      lead_status: [
        "new",
        "contacted",
        "qualified",
        "site_visit_scheduled",
        "site_visit_completed",
        "proposal_sent",
        "negotiation",
        "on_hold",
        "won",
        "lost",
      ],
      lost_reason: [
        "price",
        "competitor",
        "timing",
        "budget",
        "not_qualified",
        "other",
      ],
      task_kind: ["manual", "site_visit", "on_hold_reminder"],
      task_status: ["pending", "in_progress", "completed", "cancelled"],
      team_member_role: ["manager", "member"],
      territory_status: ["active", "inactive"],
      transfer_reason: [
        "workload",
        "territory_reassignment",
        "employee_unavailable",
        "employee_departure",
        "management_decision",
        "other",
      ],
      transfer_request_status: ["pending", "approved", "rejected", "cancelled"],
    },
  },
} as const
