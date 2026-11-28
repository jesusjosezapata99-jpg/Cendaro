-- Cendaro ERP — Migration 039: Public Onboarding, Identity Hardening, Commercial Leads & Email Outbox
-- Rollback: 039_public_onboarding_and_leads.rollback.sql
--
-- 1. Creates enums lead_status, lead_intent, and email_outbox_status plus
--    infrastructure tables public.commercial_lead and public.email_outbox
--    with RLS enabled (default-deny for app_user; accessible only to
--    postgres and service_role so commercial leads are reviewable in Supabase
--    Studio while isolated from every tenant).
-- 2. Adds case-insensitive unique indexes on public.user_profile (lower(username)
--    and lower(email) WHERE email <> '') and hardens public.handle_new_user()
--    to generate collision-safe usernames across independent tenant signups.
-- 3. Fixes public.enforce_workspace_quota() so negative max_users (-1 = unlimited
--    on Enterprise workspaces) no longer blocks member insertion.
-- 4. Adds public.activate_workspace_plan() so paid Pro / Enterprise plans can be
--    activated atomically in one SQL call today and from a payment webhook later.

BEGIN;

-- ── 1. Enums ──────────────────────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'lead_status') THEN
    CREATE TYPE public.lead_status AS ENUM (
      'new',
      'contacted',
      'qualified',
      'converted',
      'archived'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'lead_intent') THEN
    CREATE TYPE public.lead_intent AS ENUM (
      'diagnosis',
      'plan_starter',
      'plan_pro',
      'plan_enterprise',
      'workspace_upgrade',
      'general'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'email_outbox_status') THEN
    CREATE TYPE public.email_outbox_status AS ENUM (
      'queued_no_provider',
      'sent',
      'failed'
    );
  END IF;
END $$;

-- ── 2. Table: public.commercial_lead ──────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.commercial_lead (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status public.lead_status NOT NULL DEFAULT 'new',
  intent public.lead_intent NOT NULL DEFAULT 'diagnosis',
  full_name varchar(160) NOT NULL,
  email varchar(256) NOT NULL,
  phone varchar(40),
  company_name varchar(256) NOT NULL,
  rif varchar(32),
  team_size varchar(32),
  approx_skus varchar(32),
  current_tools varchar(128),
  message text,
  source_path varchar(256),
  source_context varchar(128),
  utm_source varchar(128),
  utm_medium varchar(128),
  utm_campaign varchar(128),
  workspace_id uuid REFERENCES public.workspace(id) ON DELETE SET NULL,
  user_id uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  ip_hash varchar(64),
  email_delivery_status public.email_outbox_status NOT NULL DEFAULT 'queued_no_provider',
  owner_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_commercial_lead_status_created
  ON public.commercial_lead (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_commercial_lead_workspace_id
  ON public.commercial_lead (workspace_id);

CREATE INDEX IF NOT EXISTS idx_commercial_lead_user_id
  ON public.commercial_lead (user_id);

CREATE INDEX IF NOT EXISTS idx_commercial_lead_email
  ON public.commercial_lead (email);

DROP TRIGGER IF EXISTS trg_updated_at_commercial_lead ON public.commercial_lead;
CREATE TRIGGER trg_updated_at_commercial_lead
  BEFORE UPDATE ON public.commercial_lead
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.commercial_lead ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.commercial_lead FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.commercial_lead TO service_role;

-- ── 3. Table: public.email_outbox ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category varchar(64) NOT NULL,
  recipient_email varchar(256) NOT NULL,
  subject varchar(256) NOT NULL,
  idempotency_key varchar(256) NOT NULL,
  status public.email_outbox_status NOT NULL DEFAULT 'queued_no_provider',
  provider_message_id varchar(128),
  last_error text,
  payload_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  CONSTRAINT uq_email_outbox_idempotency_key UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_status_created
  ON public.email_outbox (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_outbox_recipient
  ON public.email_outbox (recipient_email);

ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_outbox FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.email_outbox TO service_role;

-- ── 4. Identity Uniqueness & Collision-Safe handle_new_user() ─────────────────

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_profile_username_lower
  ON public.user_profile (lower(username));

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_profile_email_lower
  ON public.user_profile (lower(email))
  WHERE email <> '';

CREATE OR REPLACE FUNCTION public.handle_new_user()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
DECLARE
  v_raw_username text;
  v_base_username text;
  v_final_username text;
  v_full_name text;
BEGIN
  v_raw_username := COALESCE(
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'username'), ''),
    split_part(COALESCE(NEW.email, ''), '@', 1)
  );
  v_base_username := regexp_replace(lower(v_raw_username), '[^a-z0-9._-]', '', 'g');
  IF v_base_username = '' THEN
    v_base_username := 'user_' || substr(replace(NEW.id::text, '-', ''), 1, 8);
  END IF;
  v_base_username := left(v_base_username, 96);

  IF EXISTS (
    SELECT 1
    FROM public.user_profile p
    WHERE lower(p.username) = v_base_username
      AND p.id <> NEW.id
  ) THEN
    v_final_username := left(v_base_username, 88) || '_' || substr(replace(NEW.id::text, '-', ''), 1, 6);
  ELSE
    v_final_username := v_base_username;
  END IF;

  v_full_name := COALESCE(
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'name'), ''),
    split_part(COALESCE(NEW.email, ''), '@', 1),
    v_final_username
  );

  INSERT INTO public.user_profile (
    id,
    email,
    full_name,
    username,
    role,
    status
  ) VALUES (
    NEW.id,
    lower(btrim(COALESCE(NEW.email, ''))),
    left(v_full_name, 256),
    v_final_username,
    'employee'::public.user_role,
    'active'::public.user_status
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- ── 5. Fix Unlimited (-1) Seat Quota Check for Paid Enterprise Plans ──────────

CREATE OR REPLACE FUNCTION public.enforce_workspace_quota()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  cur_count integer;
  max_limit integer;
BEGIN
  SELECT count(*) INTO cur_count
  FROM public.workspace_member
  WHERE workspace_id = NEW.workspace_id
    AND status = 'active';

  SELECT max_users INTO max_limit
  FROM public.workspace_quota
  WHERE workspace_id = NEW.workspace_id;

  -- Negative max_limit (-1) and NULL both mean unlimited seats.
  IF max_limit IS NOT NULL AND max_limit >= 0 AND cur_count >= max_limit THEN
    RAISE EXCEPTION 'Workspace user limit reached (% / %)', cur_count, max_limit
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.enforce_workspace_quota() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_workspace_quota() TO service_role;

-- ── 6. Paid Plan Activation Helper (Manual SQL Today / Webhook Ready) ─────────

CREATE OR REPLACE FUNCTION public.activate_workspace_plan(
  p_workspace_id uuid,
  p_plan public.workspace_plan,
  p_max_users integer DEFAULT NULL,
  p_max_warehouses integer DEFAULT NULL
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_old_plan public.workspace_plan;
  v_users integer;
  v_warehouses integer;
  v_products integer;
  v_customers integer;
  v_storage integer;
  v_modules public.erp_module[];
BEGIN
  SELECT plan INTO v_old_plan
  FROM public.workspace
  WHERE id = p_workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace % not found', p_workspace_id
      USING ERRCODE = 'P0002';
  END IF;

  IF p_plan = 'starter' THEN
    v_users := COALESCE(p_max_users, 1);
    v_warehouses := COALESCE(p_max_warehouses, 1);
    v_products := 500;
    v_customers := 50;
    v_storage := 500;
    v_modules := ARRAY[
      'dashboard', 'catalog', 'inventory', 'orders', 'pos', 'customers', 'payments'
    ]::public.erp_module[];
  ELSIF p_plan = 'pro' THEN
    v_users := COALESCE(p_max_users, 10);
    v_warehouses := COALESCE(p_max_warehouses, 3);
    v_products := -1;
    v_customers := -1;
    v_storage := 5120;
    v_modules := ARRAY[
      'dashboard', 'catalog', 'inventory', 'containers', 'pricing', 'rates',
      'pos', 'orders', 'customers', 'vendors', 'payments', 'cash_closure',
      'receivables', 'marketplace', 'whatsapp', 'users', 'audit', 'settings'
    ]::public.erp_module[];
  ELSE
    v_users := COALESCE(p_max_users, -1);
    v_warehouses := COALESCE(p_max_warehouses, -1);
    v_products := -1;
    v_customers := -1;
    v_storage := -1;
    v_modules := ARRAY[
      'dashboard', 'catalog', 'inventory', 'containers', 'pricing', 'rates',
      'pos', 'orders', 'customers', 'vendors', 'payments', 'cash_closure',
      'receivables', 'marketplace', 'whatsapp', 'users', 'audit', 'settings'
    ]::public.erp_module[];
  END IF;

  UPDATE public.workspace
  SET plan = p_plan,
      status = 'active',
      updated_at = now()
  WHERE id = p_workspace_id;

  INSERT INTO public.workspace_quota (
    workspace_id,
    max_users,
    max_warehouses,
    max_products,
    max_customers,
    max_storage_mb
  ) VALUES (
    p_workspace_id,
    v_users,
    v_warehouses,
    v_products,
    v_customers,
    v_storage
  )
  ON CONFLICT (workspace_id) DO UPDATE
  SET max_users = EXCLUDED.max_users,
      max_warehouses = EXCLUDED.max_warehouses,
      max_products = EXCLUDED.max_products,
      max_customers = EXCLUDED.max_customers,
      max_storage_mb = EXCLUDED.max_storage_mb;

  IF p_plan = 'starter' THEN
    DELETE FROM public.workspace_module
    WHERE workspace_id = p_workspace_id
      AND NOT (module = ANY(v_modules));
  END IF;

  INSERT INTO public.workspace_module (workspace_id, module)
  SELECT p_workspace_id, m
  FROM unnest(v_modules) AS m
  ON CONFLICT (workspace_id, module) DO NOTHING;

  INSERT INTO public.audit_log (
    workspace_id,
    action,
    entity,
    entity_id,
    old_value,
    new_value
  ) VALUES (
    p_workspace_id,
    'workspace.plan_activated',
    'workspace',
    p_workspace_id,
    jsonb_build_object('plan', v_old_plan),
    jsonb_build_object(
      'plan', p_plan,
      'maxUsers', v_users,
      'maxWarehouses', v_warehouses
    )
  );

  RETURN jsonb_build_object(
    'workspaceId', p_workspace_id,
    'previousPlan', v_old_plan,
    'plan', p_plan,
    'maxUsers', v_users,
    'maxWarehouses', v_warehouses
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.activate_workspace_plan(uuid, public.workspace_plan, integer, integer) FROM PUBLIC, anon, authenticated, app_user;
GRANT EXECUTE ON FUNCTION public.activate_workspace_plan(uuid, public.workspace_plan, integer, integer) TO service_role;

COMMIT;
