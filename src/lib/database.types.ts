
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "booking_members": {
                  Row: {
                    "added_at": string,"booking_id": string,"course_id": string | null,"email": string,"id": string,"project_id": string,"reminded_at": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"booking_id": string,"course_id"?: string | null,"email": string,"id"?: string,"project_id": string,"reminded_at"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "added_at"?: string,"booking_id"?: string,"course_id"?: string | null,"email"?: string,"id"?: string,"project_id"?: string,"reminded_at"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "booking_members_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_members_course_project_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "booking_members_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"bookings": {
                  Row: {
                    "admin_note": string | null,"cancel_reason": string | null,"cancelled_at": string | null,"course_id": string | null,"created_at": string,"id": string,"kind": string,"lab_id": string | null,"open_to_join": boolean,"project_id": string,"reminded_at": string | null,"seats": number,"status": string,"team_id": string | null,"turn_id": string,"updated_at": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_note"?: string | null,"cancel_reason"?: string | null,"cancelled_at"?: string | null,"course_id"?: string | null,"created_at"?: string,"id"?: string,"kind": string,"lab_id"?: string | null,"open_to_join"?: boolean,"project_id": string,"reminded_at"?: string | null,"seats": number,"status"?: string,"team_id"?: string | null,"turn_id": string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Update: {
                    "admin_note"?: string | null,"cancel_reason"?: string | null,"cancelled_at"?: string | null,"course_id"?: string | null,"created_at"?: string,"id"?: string,"kind"?: string,"lab_id"?: string | null,"open_to_join"?: boolean,"project_id"?: string,"reminded_at"?: string | null,"seats"?: number,"status"?: string,"team_id"?: string | null,"turn_id"?: string,"updated_at"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "bookings_course_project_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "bookings_lab_project_fkey"
      columns: ["lab_id","project_id"]
isOneToOne: false
      referencedRelation: "labs"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "bookings_project_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "project_teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_turn_project_fkey"
      columns: ["turn_id","project_id"]
isOneToOne: false
      referencedRelation: "turns"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"courses": {
                  Row: {
                    "access_mode": string | null,"allowed_domains": (string)[] | null,"booking_window_days": number | null,"code": string,"coordinator_email": string | null,"created_at": string,"created_by": string | null,"delete_after": string | null,"description": string,"expected_students": number | null,"id": string,"lecturer_name": string | null,"max_bookings_per_hardware": number | null,"max_upcoming_bookings": number | null,"name": string,"previous_slugs": (string)[],"private_schedule": boolean | null,"project_id": string,"purged_at": string | null,"retention_mode": string | null,"slug": string,"sort": number,"status": string,"teams_lock_on_book": boolean | null,"teams_max_size": number | null,"teams_mode": string | null,"term_label": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_mode"?: string | null,"allowed_domains"?: (string)[] | null,"booking_window_days"?: number | null,"code"?: string,"coordinator_email"?: string | null,"created_at"?: string,"created_by"?: string | null,"delete_after"?: string | null,"description"?: string,"expected_students"?: number | null,"id"?: string,"lecturer_name"?: string | null,"max_bookings_per_hardware"?: number | null,"max_upcoming_bookings"?: number | null,"name": string,"previous_slugs"?: (string)[],"private_schedule"?: boolean | null,"project_id": string,"purged_at"?: string | null,"retention_mode"?: string | null,"slug": string,"sort"?: number,"status"?: string,"teams_lock_on_book"?: boolean | null,"teams_max_size"?: number | null,"teams_mode"?: string | null,"term_label"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "access_mode"?: string | null,"allowed_domains"?: (string)[] | null,"booking_window_days"?: number | null,"code"?: string,"coordinator_email"?: string | null,"created_at"?: string,"created_by"?: string | null,"delete_after"?: string | null,"description"?: string,"expected_students"?: number | null,"id"?: string,"lecturer_name"?: string | null,"max_bookings_per_hardware"?: number | null,"max_upcoming_bookings"?: number | null,"name"?: string,"previous_slugs"?: (string)[],"private_schedule"?: boolean | null,"project_id"?: string,"purged_at"?: string | null,"retention_mode"?: string | null,"slug"?: string,"sort"?: number,"status"?: string,"teams_lock_on_book"?: boolean | null,"teams_max_size"?: number | null,"teams_mode"?: string | null,"term_label"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "courses_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"email_usage": {
                  Row: {
                    "alerted_level": number,"auth_count": number,"day": string,"failed_count": number,"sent_count": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alerted_level"?: number,"auth_count"?: number,"day": string,"failed_count"?: number,"sent_count"?: number,"updated_at"?: string
                  }
                  Update: {
                    "alerted_level"?: number,"auth_count"?: number,"day"?: string,"failed_count"?: number,"sent_count"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"kit_loans": {
                  Row: {
                    "approved_at": string | null,"borrower_email": string,"created_at": string,"due_at": string | null,"id": string,"kind": string,"kit_id": string,"location": string | null,"note": string | null,"project_id": string,"returned_at": string | null,"staff_note": string | null,"status": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"borrower_email": string,"created_at"?: string,"due_at"?: string | null,"id"?: string,"kind": string,"kit_id": string,"location"?: string | null,"note"?: string | null,"project_id": string,"returned_at"?: string | null,"staff_note"?: string | null,"status": string,"user_id"?: string | null
                  }
                  Update: {
                    "approved_at"?: string | null,"borrower_email"?: string,"created_at"?: string,"due_at"?: string | null,"id"?: string,"kind"?: string,"kit_id"?: string,"location"?: string | null,"note"?: string | null,"project_id"?: string,"returned_at"?: string | null,"staff_note"?: string | null,"status"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "kit_loans_kit_id_fkey"
      columns: ["kit_id"]
isOneToOne: false
      referencedRelation: "kits"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "kit_loans_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"kits": {
                  Row: {
                    "asset_tag": string | null,"available": boolean,"id": string,"lab_group_id": string,"label": string,"note": string | null,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "asset_tag"?: string | null,"available"?: boolean,"id"?: string,"lab_group_id": string,"label": string,"note"?: string | null,"project_id": string
                  }
                  Update: {
                    "asset_tag"?: string | null,"available"?: boolean,"id"?: string,"lab_group_id"?: string,"label"?: string,"note"?: string | null,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "kits_group_project_fkey"
      columns: ["lab_group_id","project_id"]
isOneToOne: false
      referencedRelation: "lab_groups"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "kits_project_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"lab_group_course_settings": {
                  Row: {
                    "booking_mode": string,"course_id": string,"lab_group_id": string,"max_team_size": number,"project_id": string,"seats_per_turn": number
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_mode": string,"course_id": string,"lab_group_id": string,"max_team_size"?: number,"project_id": string,"seats_per_turn": number
                  }
                  Update: {
                    "booking_mode"?: string,"course_id"?: string,"lab_group_id"?: string,"max_team_size"?: number,"project_id"?: string,"seats_per_turn"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "lab_group_course_settings_course_id_project_id_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "lab_group_course_settings_lab_group_id_project_id_fkey"
      columns: ["lab_group_id","project_id"]
isOneToOne: false
      referencedRelation: "lab_groups"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "lab_group_course_settings_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"lab_groups": {
                  Row: {
                    "allow_unit_choice": boolean,"booking_mode": string,"course_ids": (string)[] | null,"id": string,"max_team_size": number,"name": string,"note": string | null,"project_id": string,"seats_per_turn": number,"sort": number,"turns_needed": number
                  }
                  ComputedFields: never
                  Insert: {
                    "allow_unit_choice"?: boolean,"booking_mode"?: string,"course_ids"?: (string)[] | null,"id"?: string,"max_team_size"?: number,"name": string,"note"?: string | null,"project_id": string,"seats_per_turn"?: number,"sort"?: number,"turns_needed"?: number
                  }
                  Update: {
                    "allow_unit_choice"?: boolean,"booking_mode"?: string,"course_ids"?: (string)[] | null,"id"?: string,"max_team_size"?: number,"name"?: string,"note"?: string | null,"project_id"?: string,"seats_per_turn"?: number,"sort"?: number,"turns_needed"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "lab_groups_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"labs": {
                  Row: {
                    "active": boolean,"code": string,"id": string,"lab_group_id": string,"note": string | null,"project_id": string,"recommended_after": string | null,"sort": number,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"code": string,"id"?: string,"lab_group_id": string,"note"?: string | null,"project_id": string,"recommended_after"?: string | null,"sort"?: number,"title": string
                  }
                  Update: {
                    "active"?: boolean,"code"?: string,"id"?: string,"lab_group_id"?: string,"note"?: string | null,"project_id"?: string,"recommended_after"?: string | null,"sort"?: number,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "labs_group_project_fkey"
      columns: ["lab_group_id","project_id"]
isOneToOne: false
      referencedRelation: "lab_groups"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "labs_project_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "labs_recommended_after_fkey"
      columns: ["recommended_after"]
isOneToOne: false
      referencedRelation: "labs"
      referencedColumns: ["id"]
    }
                  ]
                },"platform_admins": {
                  Row: {
                    "added_at": string,"added_by": string | null,"email": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"added_by"?: string | null,"email": string
                  }
                  Update: {
                    "added_at"?: string,"added_by"?: string | null,"email"?: string
                  }
                  Relationships: [
                    
                  ]
                },"project_allowlist": {
                  Row: {
                    "added_at": string,"course_id": string | null,"email": string,"id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"course_id"?: string | null,"email": string,"id"?: string,"project_id": string
                  }
                  Update: {
                    "added_at"?: string,"course_id"?: string | null,"email"?: string,"id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_allowlist_course_project_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "project_allowlist_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"project_holidays": {
                  Row: {
                    "created_at": string,"end_date": string,"id": string,"label": string,"project_id": string,"start_date": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"end_date": string,"id"?: string,"label": string,"project_id": string,"start_date": string
                  }
                  Update: {
                    "created_at"?: string,"end_date"?: string,"id"?: string,"label"?: string,"project_id"?: string,"start_date"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_holidays_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"project_members": {
                  Row: {
                    "added_at": string,"course_id": string | null,"id": string,"project_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"course_id"?: string | null,"id"?: string,"project_id": string,"user_id": string
                  }
                  Update: {
                    "added_at"?: string,"course_id"?: string | null,"id"?: string,"project_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_members_course_project_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "project_members_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"project_staff": {
                  Row: {
                    "added_at": string,"added_by": string | null,"course_id": string | null,"email": string,"id": string,"project_id": string,"role": string,"room": string | null,"show_on_contact": boolean,"title": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"added_by"?: string | null,"course_id"?: string | null,"email": string,"id"?: string,"project_id": string,"role"?: string,"room"?: string | null,"show_on_contact"?: boolean,"title"?: string | null
                  }
                  Update: {
                    "added_at"?: string,"added_by"?: string | null,"course_id"?: string | null,"email"?: string,"id"?: string,"project_id"?: string,"role"?: string,"room"?: string | null,"show_on_contact"?: boolean,"title"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_staff_course_project_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "project_staff_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"project_team_members": {
                  Row: {
                    "course_id": string | null,"email": string,"id": string,"joined_at": string,"project_id": string,"team_id": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id"?: string | null,"email": string,"id"?: string,"joined_at"?: string,"project_id": string,"team_id": string,"user_id"?: string | null
                  }
                  Update: {
                    "course_id"?: string | null,"email"?: string,"id"?: string,"joined_at"?: string,"project_id"?: string,"team_id"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_team_members_course_project_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "project_team_members_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_team_members_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "project_teams"
      referencedColumns: ["id"]
    }
                  ]
                },"project_teams": {
                  Row: {
                    "course_id": string | null,"created_at": string,"created_by": string | null,"id": string,"join_code": string,"locked": boolean,"name": string,"open_to_join": boolean,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"join_code": string,"locked"?: boolean,"name": string,"open_to_join"?: boolean,"project_id": string
                  }
                  Update: {
                    "course_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"join_code"?: string,"locked"?: boolean,"name"?: string,"open_to_join"?: boolean,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_teams_course_project_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "project_teams_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"projects": {
                  Row: {
                    "access_mode": string,"allowed_domains": (string)[],"booking_window_days": number | null,"borrowing_enabled": boolean,"capacity_alert_sent_at": string | null,"capacity_alerts_enabled": boolean,"contact_note": string | null,"coordinator_email": string | null,"course_code": string,"course_name": string,"created_at": string,"created_by": string | null,"default_gap_minutes": number | null,"delete_after": string,"delete_project_after": string | null,"description": string,"dpo_contact": string,"expected_students": number | null,"guide_extra_note": string | null,"guide_faqs": NonNullable<Json>,"guide_intro": string,"guide_key_points": string,"guide_prep_note": string,"id": string,"institution_name": string,"is_default": boolean,"last_regular_day": string | null,"lecturer_name": string,"max_bookings_per_hardware": number | null,"max_upcoming_bookings": number | null,"notify_teammates": boolean,"previous_project_slugs": (string)[],"private_schedule": boolean,"project_slug": string,"purge_warning_sent_for": string | null,"purged_at": string | null,"retention_mode": string,"rolling_retention_days": number,"schedule_end_enabled": boolean,"schedule_end_eyebrow": string,"schedule_end_note": string,"schedule_end_title": string,"schedule_intro": string,"schedule_open_sessions_limit": number | null,"seats_per_turn": number | null,"session_types": (string)[],"status": string,"submission_date": string | null,"submission_label": string,"supervisory_authority": string,"support_access_until": string | null,"teams_lock_on_book": boolean,"teams_max_size": number,"teams_mode": string,"term_label": string,"timezone": string,"turn_minutes": number | null,"updated_at": string,"waitlist_enabled": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "access_mode"?: string,"allowed_domains"?: (string)[],"booking_window_days"?: number | null,"borrowing_enabled"?: boolean,"capacity_alert_sent_at"?: string | null,"capacity_alerts_enabled"?: boolean,"contact_note"?: string | null,"coordinator_email"?: string | null,"course_code"?: string,"course_name": string,"created_at"?: string,"created_by"?: string | null,"default_gap_minutes"?: number | null,"delete_after": string,"delete_project_after"?: string | null,"description"?: string,"dpo_contact"?: string,"expected_students"?: number | null,"guide_extra_note"?: string | null,"guide_faqs"?: NonNullable<Json>,"guide_intro"?: string,"guide_key_points"?: string,"guide_prep_note"?: string,"id"?: string,"institution_name"?: string,"is_default"?: boolean,"last_regular_day"?: string | null,"lecturer_name"?: string,"max_bookings_per_hardware"?: number | null,"max_upcoming_bookings"?: number | null,"notify_teammates"?: boolean,"previous_project_slugs"?: (string)[],"private_schedule"?: boolean,"project_slug": string,"purge_warning_sent_for"?: string | null,"purged_at"?: string | null,"retention_mode"?: string,"rolling_retention_days"?: number,"schedule_end_enabled"?: boolean,"schedule_end_eyebrow"?: string,"schedule_end_note"?: string,"schedule_end_title"?: string,"schedule_intro"?: string,"schedule_open_sessions_limit"?: number | null,"seats_per_turn"?: number | null,"session_types"?: (string)[],"status"?: string,"submission_date"?: string | null,"submission_label"?: string,"supervisory_authority"?: string,"support_access_until"?: string | null,"teams_lock_on_book"?: boolean,"teams_max_size"?: number,"teams_mode"?: string,"term_label"?: string,"timezone"?: string,"turn_minutes"?: number | null,"updated_at"?: string,"waitlist_enabled"?: boolean
                  }
                  Update: {
                    "access_mode"?: string,"allowed_domains"?: (string)[],"booking_window_days"?: number | null,"borrowing_enabled"?: boolean,"capacity_alert_sent_at"?: string | null,"capacity_alerts_enabled"?: boolean,"contact_note"?: string | null,"coordinator_email"?: string | null,"course_code"?: string,"course_name"?: string,"created_at"?: string,"created_by"?: string | null,"default_gap_minutes"?: number | null,"delete_after"?: string,"delete_project_after"?: string | null,"description"?: string,"dpo_contact"?: string,"expected_students"?: number | null,"guide_extra_note"?: string | null,"guide_faqs"?: NonNullable<Json>,"guide_intro"?: string,"guide_key_points"?: string,"guide_prep_note"?: string,"id"?: string,"institution_name"?: string,"is_default"?: boolean,"last_regular_day"?: string | null,"lecturer_name"?: string,"max_bookings_per_hardware"?: number | null,"max_upcoming_bookings"?: number | null,"notify_teammates"?: boolean,"previous_project_slugs"?: (string)[],"private_schedule"?: boolean,"project_slug"?: string,"purge_warning_sent_for"?: string | null,"purged_at"?: string | null,"retention_mode"?: string,"rolling_retention_days"?: number,"schedule_end_enabled"?: boolean,"schedule_end_eyebrow"?: string,"schedule_end_note"?: string,"schedule_end_title"?: string,"schedule_intro"?: string,"schedule_open_sessions_limit"?: number | null,"seats_per_turn"?: number | null,"session_types"?: (string)[],"status"?: string,"submission_date"?: string | null,"submission_label"?: string,"supervisory_authority"?: string,"support_access_until"?: string | null,"teams_lock_on_book"?: boolean,"teams_max_size"?: number,"teams_mode"?: string,"term_label"?: string,"timezone"?: string,"turn_minutes"?: number | null,"updated_at"?: string,"waitlist_enabled"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"rate_limits": {
                  Row: {
                    "hits": number,"key": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "hits": number,"key": string,"window_start": string
                  }
                  Update: {
                    "hits"?: number,"key"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"session_hardware_quotas": {
                  Row: {
                    "course_id": string | null,"id": string,"lab_group_id": string,"max_units": number,"project_id": string,"release_before_hours": number | null,"session_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id"?: string | null,"id"?: string,"lab_group_id": string,"max_units": number,"project_id": string,"release_before_hours"?: number | null,"session_id": string
                  }
                  Update: {
                    "course_id"?: string | null,"id"?: string,"lab_group_id"?: string,"max_units"?: number,"project_id"?: string,"release_before_hours"?: number | null,"session_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_hardware_quotas_course_id_project_id_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "session_hardware_quotas_lab_group_id_project_id_fkey"
      columns: ["lab_group_id","project_id"]
isOneToOne: false
      referencedRelation: "lab_groups"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "session_hardware_quotas_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_hardware_quotas_session_id_project_id_fkey"
      columns: ["session_id","project_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"session_series": {
                  Row: {
                    "active": boolean,"contact": string | null,"course_ids": (string)[] | null,"created_at": string,"end_time": string,"ends_count": number | null,"ends_on": string | null,"ends_type": string,"freq": string,"gap_minutes": number,"generated_count": number,"id": string,"included_group_ids": (string)[] | null,"interval_n": number,"kind": string,"last_generated_date": string | null,"max_people": number | null,"monthly_mode": string,"note": string | null,"project_id": string,"room": string | null,"start_date": string,"start_time": string,"title": string | null,"turn_minutes": number | null,"weekdays": (number)[] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"contact"?: string | null,"course_ids"?: (string)[] | null,"created_at"?: string,"end_time": string,"ends_count"?: number | null,"ends_on"?: string | null,"ends_type"?: string,"freq": string,"gap_minutes"?: number,"generated_count"?: number,"id"?: string,"included_group_ids"?: (string)[] | null,"interval_n"?: number,"kind": string,"last_generated_date"?: string | null,"max_people"?: number | null,"monthly_mode"?: string,"note"?: string | null,"project_id": string,"room"?: string | null,"start_date": string,"start_time": string,"title"?: string | null,"turn_minutes"?: number | null,"weekdays"?: (number)[] | null
                  }
                  Update: {
                    "active"?: boolean,"contact"?: string | null,"course_ids"?: (string)[] | null,"created_at"?: string,"end_time"?: string,"ends_count"?: number | null,"ends_on"?: string | null,"ends_type"?: string,"freq"?: string,"gap_minutes"?: number,"generated_count"?: number,"id"?: string,"included_group_ids"?: (string)[] | null,"interval_n"?: number,"kind"?: string,"last_generated_date"?: string | null,"max_people"?: number | null,"monthly_mode"?: string,"note"?: string | null,"project_id"?: string,"room"?: string | null,"start_date"?: string,"start_time"?: string,"title"?: string | null,"turn_minutes"?: number | null,"weekdays"?: (number)[] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_series_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"session_series_hardware_quotas": {
                  Row: {
                    "course_id": string | null,"id": string,"lab_group_id": string,"max_units": number,"project_id": string,"release_before_hours": number | null,"series_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id"?: string | null,"id"?: string,"lab_group_id": string,"max_units": number,"project_id": string,"release_before_hours"?: number | null,"series_id": string
                  }
                  Update: {
                    "course_id"?: string | null,"id"?: string,"lab_group_id"?: string,"max_units"?: number,"project_id"?: string,"release_before_hours"?: number | null,"series_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_series_hardware_quotas_course_id_project_id_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "session_series_hardware_quotas_lab_group_id_project_id_fkey"
      columns: ["lab_group_id","project_id"]
isOneToOne: false
      referencedRelation: "lab_groups"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "session_series_hardware_quotas_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_series_hardware_quotas_series_id_project_id_fkey"
      columns: ["series_id","project_id"]
isOneToOne: false
      referencedRelation: "session_series"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"sessions": {
                  Row: {
                    "cancelled": boolean,"contact": string | null,"course_ids": (string)[] | null,"ends_at": string,"gap_minutes": number,"id": string,"included_group_ids": (string)[] | null,"kind": string,"max_people": number | null,"note": string | null,"project_id": string,"room": string | null,"series_id": string | null,"series_occurrence_date": string | null,"starts_at": string,"title": string | null,"turn_minutes": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "cancelled"?: boolean,"contact"?: string | null,"course_ids"?: (string)[] | null,"ends_at": string,"gap_minutes"?: number,"id"?: string,"included_group_ids"?: (string)[] | null,"kind": string,"max_people"?: number | null,"note"?: string | null,"project_id": string,"room"?: string | null,"series_id"?: string | null,"series_occurrence_date"?: string | null,"starts_at": string,"title"?: string | null,"turn_minutes"?: number | null
                  }
                  Update: {
                    "cancelled"?: boolean,"contact"?: string | null,"course_ids"?: (string)[] | null,"ends_at"?: string,"gap_minutes"?: number,"id"?: string,"included_group_ids"?: (string)[] | null,"kind"?: string,"max_people"?: number | null,"note"?: string | null,"project_id"?: string,"room"?: string | null,"series_id"?: string | null,"series_occurrence_date"?: string | null,"starts_at"?: string,"title"?: string | null,"turn_minutes"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "sessions_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sessions_series_project_fkey"
      columns: ["series_id","project_id"]
isOneToOne: false
      referencedRelation: "session_series"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"turns": {
                  Row: {
                    "ends_at": string,"id": string,"kit_id": string,"letter": string | null,"project_id": string,"session_id": string,"starts_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ends_at": string,"id"?: string,"kit_id": string,"letter"?: string | null,"project_id": string,"session_id": string,"starts_at": string
                  }
                  Update: {
                    "ends_at"?: string,"id"?: string,"kit_id"?: string,"letter"?: string | null,"project_id"?: string,"session_id"?: string,"starts_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "turns_kit_project_fkey"
      columns: ["kit_id","project_id"]
isOneToOne: false
      referencedRelation: "kits"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "turns_project_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "turns_session_project_fkey"
      columns: ["session_id","project_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"waitlist": {
                  Row: {
                    "course_id": string | null,"created_at": string,"id": string,"lab_group_id": string | null,"lab_id": string | null,"min_seats": number,"notified_at": string | null,"project_id": string,"session_id": string | null,"slot_starts_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id"?: string | null,"created_at"?: string,"id"?: string,"lab_group_id"?: string | null,"lab_id"?: string | null,"min_seats"?: number,"notified_at"?: string | null,"project_id": string,"session_id"?: string | null,"slot_starts_at"?: string | null,"user_id"?: string
                  }
                  Update: {
                    "course_id"?: string | null,"created_at"?: string,"id"?: string,"lab_group_id"?: string | null,"lab_id"?: string | null,"min_seats"?: number,"notified_at"?: string | null,"project_id"?: string,"session_id"?: string | null,"slot_starts_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "waitlist_course_project_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "waitlist_group_project_fkey"
      columns: ["lab_group_id","project_id"]
isOneToOne: false
      referencedRelation: "lab_groups"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "waitlist_lab_id_fkey"
      columns: ["lab_id"]
isOneToOne: false
      referencedRelation: "labs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "waitlist_project_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "waitlist_session_project_fkey"
      columns: ["session_id","project_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id","project_id"]
    }
                  ]
                },"walkin_done": {
                  Row: {
                    "course_id": string | null,"created_at": string,"lab_id": string,"project_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id"?: string | null,"created_at"?: string,"lab_id": string,"project_id": string,"user_id"?: string
                  }
                  Update: {
                    "course_id"?: string | null,"created_at"?: string,"lab_id"?: string,"project_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "walkin_done_course_project_fkey"
      columns: ["course_id","project_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id","project_id"]
    },{
      foreignKeyName: "walkin_done_project_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "walkin_lab_project_fkey"
      columns: ["lab_id","project_id"]
isOneToOne: false
      referencedRelation: "labs"
      referencedColumns: ["id","project_id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "_assign_letter":
{ Args: { "p_turn_id": string }; Returns: string
                           },
"_effective_group_config":
{ Args: { "p_course_id"?: string,"p_lab_group_id": string }; Returns: {
              "booking_mode": string,"max_team_size": number,"seats_per_turn": number
            }[]
                           },
"_email_allowed_in_course":
{ Args: { "p_course_id": string,"p_email": string,"p_project_id": string }; Returns: string
                           },
"_email_allowed_in_project":
{ Args: { "p_email": string,"p_project_id": string }; Returns: string
                           },
"_generate_team_code":
{ Args: { "p_project_id": string }; Returns: string
                           },
"_generate_turns":
{ Args: { "p_session_id": string }; Returns: number
                           },
"_group_capacity":
{ Args: { "p_lab_group_id": string }; Returns: number
                           },
"_index_letter":
{ Args: { "p_index": number }; Returns: string
                           },
"_kit_is_physically_busy_other_turn":
{ Args: { "p_ends_at": string,"p_ignore_booking_id"?: string,"p_kit_id": string,"p_starts_at": string,"p_turn_id": string }; Returns: boolean
                           },
"_letter_index":
{ Args: { "p_letter": string }; Returns: number
                           },
"_quota_info":
{ Args: { "p_course_id": string,"p_ends_at": string,"p_ignore_booking_id"?: string,"p_lab_group_id": string,"p_session_id": string,"p_starts_at": string }; Returns: {
              "effective_cap": number,"release_at": string,"remaining": number
            }[]
                           },
"_require_bookable":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"_require_bookable_course":
{ Args: { "p_course_id"?: string,"p_project_id": string }; Returns: undefined
                           },
"_require_project_admin":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"_room_check":
{ Args: { "p_add": number,"p_end": string,"p_exclude"?: string,"p_session_id": string,"p_start": string }; Returns: undefined
                           },
"_slot_letter_offset":
{ Args: { "p_session_id": string,"p_starts_at": string }; Returns: number
                           },
"_turn_capacity":
{ Args: { "p_turn_id": string }; Returns: number
                           },
"_turn_load":
{ Args: { "p_exclude"?: string,"p_turn_id": string }; Returns: {
              "closed": boolean,"taken": number
            }[]
                           },
"add_booking_member":
{ Args: { "p_booking_id": string,"p_email": string }; Returns: string
                           },
"add_project_team_member":
{ Args: { "p_email": string,"p_team_id": string }; Returns: string
                           },
"admin_move_booking":
{ Args: { "p_booking_id": string,"p_target_turn_id": string }; Returns: {
              "new_letter": string,"old_letter": string
            }[]
                           },
"admin_reserve":
{ Args: { "p_course_id"?: string,"p_lab_id": string,"p_note": string,"p_open": boolean,"p_seats": number,"p_turn_id": string }; Returns: string
                           },
"availability":
{ Args: { "p_from"?: string,"p_lab_id": string,"p_to"?: string }; Returns: {
              "closed": boolean,"ends_at": string,"kit_available": boolean,"kit_id": string,"kit_label": string,"my_booking_id": string,"my_kind": string,"my_lab_id": string,"my_open": boolean,"my_seats": number,"seats_taken": number,"seats_total": number,"session_id": string,"session_kind": string,"session_note": string,"session_room": string,"starts_at": string,"turn_id": string
            }[]
                           },
"book_group":
{ Args: { "p_course_id"?: string,"p_group_id": string,"p_kind": string,"p_letter": string,"p_open"?: boolean,"p_seats"?: number,"p_session_id": string,"p_starts_at": string }; Returns: string
                           },
"book_group_selected":
{ Args: { "p_course_id"?: string,"p_group_id": string,"p_kind": string,"p_kit_id"?: string,"p_letter": string,"p_open"?: boolean,"p_seats"?: number,"p_session_id": string,"p_starts_at": string }; Returns: string
                           },
"book_slot":
{ Args: { "p_group_id": string,"p_kind": string,"p_lab_id": string,"p_open"?: boolean,"p_seats"?: number,"p_session_id": string,"p_starts_at": string }; Returns: string
                           },
"book_turn":
{ Args: { "p_course_id"?: string,"p_kind": string,"p_lab_id": string,"p_open"?: boolean,"p_seats"?: number,"p_turn_id": string }; Returns: string
                           },
"booking_owner_email":
{ Args: { "p_booking_id": string }; Returns: string
                           },
"can_participate_in_course":
{ Args: { "p_course_id"?: string,"p_project_id": string }; Returns: boolean
                           },
"can_participate_in_project":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"can_read_course_schedule":
{ Args: { "p_course_id"?: string,"p_project_id": string }; Returns: boolean
                           },
"can_read_project_schedule":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"cancel_booking":
{ Args: { "p_booking_id": string }; Returns: {
              "lab_id": string,"session_id": string,"turn_starts_at": string
            }[]
                           },
"capacity_report":
{ Args: { "p_project_id": string }; Returns: {
              "group_kits": number,"group_seats_left": number,"lab_code": string,"lab_group": string,"lab_group_id": string,"lab_id": string,"lab_title": string,"students_covered": number,"students_left": number,"students_registered": number
            }[]
                           },
"change_booking_unit":
{ Args: { "p_booking_id": string,"p_kit_id": string }; Returns: undefined
                           },
"claim_seat":
{ Args: { "p_booking_id": string }; Returns: string
                           },
"cleanup_rate_limits":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"convert_project_to_multi_course":
{ Args: { "p_course_code"?: string,"p_course_name"?: string,"p_course_slug"?: string,"p_project_id": string,"p_workspace_slug": string }; Returns: string
                           },
"create_my_team":
{ Args: { "p_course_id"?: string,"p_name"?: string,"p_open_to_join"?: boolean,"p_project_id": string }; Returns: string
                           },
"create_project":
{ Args: { "p_copy_from"?: string,"p_course_code"?: string,"p_course_name": string,"p_slug": string,"p_term_label"?: string }; Returns: string
                           },
"emails_for_users":
{ Args: { "p_ids": (string)[] }; Returns: {
              "email": string,"user_id": string
            }[]
                           },
"is_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_booking_member":
{ Args: { "p_booking_id": string }; Returns: boolean
                           },
"is_booking_owner":
{ Args: { "p_booking_id": string }; Returns: boolean
                           },
"is_course_admin":
{ Args: { "p_course_id": string,"p_project_id": string }; Returns: boolean
                           },
"is_course_invited":
{ Args: { "p_course_id": string,"p_project_id": string }; Returns: boolean
                           },
"is_platform_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_project_admin":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"is_project_invited":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"is_project_lab_admin":
{ Args: { "p_project_id": string }; Returns: boolean
                           },
"is_project_team_member":
{ Args: { "p_team_id": string }; Returns: boolean
                           },
"join_booking_team":
{ Args: { "p_booking_id": string }; Returns: string
                           },
"join_open_project_team":
{ Args: { "p_course_id"?: string,"p_project_id": string,"p_team_id": string }; Returns: string
                           },
"join_project_team":
{ Args: { "p_code": string,"p_course_id"?: string,"p_project_id": string }; Returns: string
                           },
"merge_projects_into_courses":
{ Args: { "p_first_course_code"?: string,"p_first_course_name"?: string,"p_group_map"?: Json,"p_source_project_id": string,"p_target_project_id": string,"p_workspace_slug"?: string }; Returns: Json
                           },
"move_booking":
{ Args: { "p_booking_id": string,"p_group_id": string,"p_letter": string,"p_session_id": string,"p_starts_at": string }; Returns: string
                           },
"my_home_dashboard":
{ Args: { "p_email": string,"p_user_id": string }; Returns: Json
                           },
"my_roles":
{ Args: { "p_project_id"?: string }; Returns: {
              "is_admin": boolean,"is_platform_admin": boolean
            }[]
                           },
"preview_merge_projects":
{ Args: { "p_group_map"?: Json,"p_source_project_id": string,"p_target_project_id": string }; Returns: Json
                           },
"public_open_teams":
{ Args: { "p_project_id": string }; Returns: {
              "max_size": number,"member_count": number,"team_id": string,"team_name": string
            }[]
                           },
"public_project_teams":
{ Args: { "p_course_id"?: string,"p_project_id": string }; Returns: {
              "locked": boolean,"max_size": number,"member_count": number,"open_to_join": boolean,"team_id": string,"team_name": string
            }[]
                           },
"public_schedule":
{ Args: { "p_course_id"?: string,"p_from"?: string,"p_project_id": string,"p_to"?: string }; Returns: {
              "booking_mode": string,"closed": boolean,"ends_at": string,"is_other_course": boolean,"is_shared_session": boolean,"kit_available": boolean,"kit_label": string,"lab_group": string,"lab_group_id": string,"lab_group_sort": number,"letter": string,"max_team_size": number,"physically_busy": boolean,"quota_cap": number,"quota_release_at": string,"quota_remaining": number,"seats_taken": number,"seats_total": number,"session_contact": string,"session_ends_at": string,"session_id": string,"session_kind": string,"session_max_people": number,"session_note": string,"session_room": string,"session_starts_at": string,"session_title": string,"starts_at": string,"turn_id": string
            }[]
                           },
"public_staff_contacts":
{ Args: { "p_project_id": string }; Returns: {
              "email": string,"room": string,"title": string
            }[]
                           },
"purge_course_data":
{ Args: { "p_course_id": string }; Returns: Json
                           },
"purge_personal_data":
{ Args: { "p_force"?: boolean,"p_project_id"?: string }; Returns: string
                           },
"rate_limit_hit":
{ Args: { "p_key": string,"p_limit": number,"p_window_seconds": number }; Returns: boolean
                           },
"record_email_usage":
{ Args: { "p_day": string,"p_kind": string,"p_limit"?: number }; Returns: {
              "auth_count": number,"failed_count": number,"new_alert_level": number,"sent_count": number,"total_count": number
            }[]
                           },
"regenerate_turns":
{ Args: { "p_project_id": string,"p_session_id"?: string }; Returns: number
                           },
"remove_booking_member":
{ Args: { "p_member_id": string }; Returns: undefined
                           },
"remove_project_team_member":
{ Args: { "p_delete_if_empty"?: boolean,"p_member_id": string,"p_team_id": string }; Returns: undefined
                           },
"rename_project_team":
{ Args: { "p_name": string,"p_team_id": string }; Returns: undefined
                           },
"set_kit_available":
{ Args: { "p_available": boolean,"p_kit_id": string }; Returns: {
              "booking_id": string,"turn_starts_at": string,"user_id": string
            }[]
                           },
"set_project_team_open":
{ Args: { "p_open": boolean,"p_team_id": string }; Returns: undefined
                           },
"set_session_cancelled":
{ Args: { "p_cancelled": boolean,"p_session_id": string }; Returns: {
              "booking_id": string,"turn_starts_at": string,"user_id": string
            }[]
                           },
"staff_course_ids":
{ Args: { "p_project_id": string }; Returns: (string)[]
                           },
"update_booking":
{ Args: { "p_booking_id": string,"p_open": boolean,"p_seats": number }; Returns: undefined
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
