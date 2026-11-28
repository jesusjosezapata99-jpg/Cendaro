-- Cendaro ERP — Migration 042: Customer 360° Satellites, WORM Consent Ledger & In-ERP Marketing Intelligence
-- Rollback: 042_customer_360_and_marketing_core.rollback.sql
--
-- Zero-Contention Design:
--   • Never adds mutable marketing counters to `public.customer` (preserving `trg_sync_customer_balance`
--     and avoiding `SELECT ... FOR UPDATE` row-lock contention during credit order creation).
--   • Enforces compound multi-tenant FKs `(customer_id, workspace_id)` and `(campaign_id, workspace_id)`,
--     `ENABLE` + `FORCE ROW LEVEL SECURITY`, InitPlan policies, covering FK indexes, and WORM immutability
--     on `public.customer_consent_event`.

BEGIN;

-- ── 1. Compound tenant uniqueness on public.customer ──────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_customer_id_ws'
      AND conrelid = 'public.customer'::regclass
  ) THEN
    ALTER TABLE public.customer
      ADD CONSTRAINT uq_customer_id_ws UNIQUE (id, workspace_id);
  END IF;
END $$;

-- ── 2. Satellite 1:1 Table: public.customer_marketing_profile ─────────────────

CREATE TABLE IF NOT EXISTS public.customer_marketing_profile (
  customer_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  email_consent boolean NOT NULL DEFAULT false,
  email_consented_at timestamptz,
  whatsapp_consent boolean NOT NULL DEFAULT false,
  whatsapp_consented_at timestamptz,
  ads_match_consent boolean NOT NULL DEFAULT false,
  ads_match_consented_at timestamptz,
  consent_source varchar(64),
  preferred_channel varchar(32),
  acquisition_source varchar(64),
  commercial_notes text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_marketing_profile_cust_ws_fkey
    FOREIGN KEY (customer_id, workspace_id)
    REFERENCES public.customer(id, workspace_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_customer_marketing_profile_cust_ws
  ON public.customer_marketing_profile (customer_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_customer_marketing_profile_workspace_id
  ON public.customer_marketing_profile (workspace_id);

DROP TRIGGER IF EXISTS trg_updated_at_customer_marketing_profile ON public.customer_marketing_profile;
CREATE TRIGGER trg_updated_at_customer_marketing_profile
  BEFORE UPDATE ON public.customer_marketing_profile
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.customer_marketing_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_marketing_profile FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_marketing_profile_workspace_isolation ON public.customer_marketing_profile;
CREATE POLICY customer_marketing_profile_workspace_isolation ON public.customer_marketing_profile
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.customer_marketing_profile FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_marketing_profile TO app_user, service_role;

-- ── 3. Append-Only WORM Consent Ledger: public.customer_consent_event ─────────

CREATE TABLE IF NOT EXISTS public.customer_consent_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  channel varchar(24) NOT NULL,
  previous_status varchar(24),
  new_status varchar(24) NOT NULL,
  source varchar(64) NOT NULL DEFAULT 'crm_manual',
  legal_basis varchar(128) NOT NULL DEFAULT 'explicit_opt_in',
  actor_user_id uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_consent_event_cust_ws_fkey
    FOREIGN KEY (customer_id, workspace_id)
    REFERENCES public.customer(id, workspace_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_customer_consent_event_cust_ws
  ON public.customer_consent_event (customer_id, workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_customer_consent_event_workspace_id
  ON public.customer_consent_event (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_customer_consent_event_actor
  ON public.customer_consent_event (actor_user_id);

CREATE OR REPLACE FUNCTION public.prevent_consent_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'customer_consent_event is an immutable WORM ledger and cannot be modified or deleted'
    USING ERRCODE = '42501';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.prevent_consent_event_mutation()
  FROM PUBLIC, anon, authenticated, app_user;

DROP TRIGGER IF EXISTS trg_worm_customer_consent_event ON public.customer_consent_event;
CREATE TRIGGER trg_worm_customer_consent_event
  BEFORE UPDATE OR DELETE ON public.customer_consent_event
  FOR EACH ROW EXECUTE FUNCTION public.prevent_consent_event_mutation();

ALTER TABLE public.customer_consent_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_consent_event FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_consent_event_workspace_select ON public.customer_consent_event;
CREATE POLICY customer_consent_event_workspace_select ON public.customer_consent_event
  AS PERMISSIVE FOR SELECT TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

DROP POLICY IF EXISTS customer_consent_event_workspace_insert ON public.customer_consent_event;
CREATE POLICY customer_consent_event_workspace_insert ON public.customer_consent_event
  AS PERMISSIVE FOR INSERT TO app_user
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.customer_consent_event FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT ON TABLE public.customer_consent_event TO app_user, service_role;

-- ── 4. Suppression List: public.marketing_suppression ─────────────────────────

CREATE TABLE IF NOT EXISTS public.marketing_suppression (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  channel varchar(24) NOT NULL,
  normalized_destination varchar(256) NOT NULL,
  reason varchar(64) NOT NULL DEFAULT 'manual_suppression',
  created_by uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_marketing_suppression_dest UNIQUE (workspace_id, channel, normalized_destination)
);

CREATE INDEX IF NOT EXISTS idx_marketing_suppression_workspace_id
  ON public.marketing_suppression (workspace_id);

CREATE INDEX IF NOT EXISTS idx_marketing_suppression_created_by
  ON public.marketing_suppression (created_by);

ALTER TABLE public.marketing_suppression ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_suppression FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketing_suppression_workspace_isolation ON public.marketing_suppression;
CREATE POLICY marketing_suppression_workspace_isolation ON public.marketing_suppression
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.marketing_suppression FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.marketing_suppression TO app_user, service_role;

-- ── 5. Customer Tags: public.customer_tag & public.customer_tag_assignment ────

CREATE TABLE IF NOT EXISTS public.customer_tag (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  name varchar(64) NOT NULL,
  slug varchar(64) NOT NULL,
  tone varchar(24) NOT NULL DEFAULT 'neutral',
  created_by uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_customer_tag_id_ws UNIQUE (id, workspace_id),
  CONSTRAINT uq_customer_tag_ws_slug UNIQUE (workspace_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_customer_tag_workspace_id
  ON public.customer_tag (workspace_id);

CREATE INDEX IF NOT EXISTS idx_customer_tag_created_by
  ON public.customer_tag (created_by);

ALTER TABLE public.customer_tag ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_tag FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_tag_workspace_isolation ON public.customer_tag;
CREATE POLICY customer_tag_workspace_isolation ON public.customer_tag
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.customer_tag FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_tag TO app_user, service_role;

CREATE TABLE IF NOT EXISTS public.customer_tag_assignment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  tag_id uuid NOT NULL,
  assigned_by uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_customer_tag_assignment UNIQUE (workspace_id, customer_id, tag_id),
  CONSTRAINT customer_tag_assignment_cust_ws_fkey
    FOREIGN KEY (customer_id, workspace_id)
    REFERENCES public.customer(id, workspace_id)
    ON DELETE CASCADE,
  CONSTRAINT customer_tag_assignment_tag_ws_fkey
    FOREIGN KEY (tag_id, workspace_id)
    REFERENCES public.customer_tag(id, workspace_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_customer_tag_assignment_cust_ws
  ON public.customer_tag_assignment (customer_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_customer_tag_assignment_tag_ws
  ON public.customer_tag_assignment (tag_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_customer_tag_assignment_workspace_id
  ON public.customer_tag_assignment (workspace_id);

CREATE INDEX IF NOT EXISTS idx_customer_tag_assignment_assigned_by
  ON public.customer_tag_assignment (assigned_by);

ALTER TABLE public.customer_tag_assignment ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_tag_assignment FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_tag_assignment_workspace_isolation ON public.customer_tag_assignment;
CREATE POLICY customer_tag_assignment_workspace_isolation ON public.customer_tag_assignment
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.customer_tag_assignment FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_tag_assignment TO app_user, service_role;

-- ── 6. Intelligence Read-Model Cache: public.customer_intelligence_snapshot ───

CREATE TABLE IF NOT EXISTS public.customer_intelligence_snapshot (
  customer_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  cohort_class varchar(24) NOT NULL DEFAULT 'b2c_retail',
  net_ltv_usd numeric(14, 2) NOT NULL DEFAULT 0,
  aov_usd numeric(14, 2) NOT NULL DEFAULT 0,
  completed_orders_count integer NOT NULL DEFAULT 0,
  invoiced_count integer NOT NULL DEFAULT 0,
  first_order_at timestamptz,
  last_order_at timestamptz,
  days_since_last_order integer,
  avg_interpurchase_days numeric(10, 2),
  rfm_recency smallint NOT NULL DEFAULT 1,
  rfm_frequency smallint NOT NULL DEFAULT 1,
  rfm_monetary smallint NOT NULL DEFAULT 1,
  rfm_tier varchar(32) NOT NULL DEFAULT 'hibernating',
  credit_gate varchar(32) NOT NULL DEFAULT 'cash_prepaid_only',
  top_category_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  top_brand_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  top_product_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  computed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_intelligence_snapshot_cust_ws_fkey
    FOREIGN KEY (customer_id, workspace_id)
    REFERENCES public.customer(id, workspace_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_customer_intel_snapshot_cust_ws
  ON public.customer_intelligence_snapshot (customer_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_customer_intel_snapshot_ws_tier
  ON public.customer_intelligence_snapshot (workspace_id, cohort_class, rfm_tier);

CREATE INDEX IF NOT EXISTS idx_customer_intel_snapshot_ws_ltv
  ON public.customer_intelligence_snapshot (workspace_id, net_ltv_usd DESC);

ALTER TABLE public.customer_intelligence_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_intelligence_snapshot FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_intelligence_snapshot_workspace_isolation ON public.customer_intelligence_snapshot;
CREATE POLICY customer_intelligence_snapshot_workspace_isolation ON public.customer_intelligence_snapshot
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.customer_intelligence_snapshot FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_intelligence_snapshot TO app_user, service_role;

-- ── 7. Segments & Campaigns: marketing_segment, marketing_campaign, member ───

CREATE TABLE IF NOT EXISTS public.marketing_segment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  name varchar(128) NOT NULL,
  description varchar(512),
  filter_definition jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_system_preset boolean NOT NULL DEFAULT false,
  cached_member_count integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_marketing_segment_id_ws UNIQUE (id, workspace_id)
);

CREATE INDEX IF NOT EXISTS idx_marketing_segment_workspace_id
  ON public.marketing_segment (workspace_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_marketing_segment_created_by
  ON public.marketing_segment (created_by);

DROP TRIGGER IF EXISTS trg_updated_at_marketing_segment ON public.marketing_segment;
CREATE TRIGGER trg_updated_at_marketing_segment
  BEFORE UPDATE ON public.marketing_segment
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.marketing_segment ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_segment FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketing_segment_workspace_isolation ON public.marketing_segment;
CREATE POLICY marketing_segment_workspace_isolation ON public.marketing_segment
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.marketing_segment FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.marketing_segment TO app_user, service_role;

CREATE TABLE IF NOT EXISTS public.marketing_campaign (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  code varchar(32) NOT NULL,
  name varchar(160) NOT NULL,
  objective varchar(64) NOT NULL DEFAULT 'general_commercial',
  segment_id uuid,
  target_container_id uuid REFERENCES public.container(id) ON DELETE SET NULL,
  filter_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  status varchar(24) NOT NULL DEFAULT 'active',
  member_count integer NOT NULL DEFAULT 0,
  attributed_orders_count integer NOT NULL DEFAULT 0,
  attributed_revenue_usd numeric(14, 2) NOT NULL DEFAULT 0,
  notes text,
  created_by uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_marketing_campaign_id_ws UNIQUE (id, workspace_id),
  CONSTRAINT uq_marketing_campaign_ws_code UNIQUE (workspace_id, code),
  CONSTRAINT marketing_campaign_segment_ws_fkey
    FOREIGN KEY (segment_id, workspace_id)
    REFERENCES public.marketing_segment(id, workspace_id)
    ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_workspace_id
  ON public.marketing_campaign (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_segment_ws
  ON public.marketing_campaign (segment_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_target_container
  ON public.marketing_campaign (target_container_id);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_created_by
  ON public.marketing_campaign (created_by);

DROP TRIGGER IF EXISTS trg_updated_at_marketing_campaign ON public.marketing_campaign;
CREATE TRIGGER trg_updated_at_marketing_campaign
  BEFORE UPDATE ON public.marketing_campaign
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.marketing_campaign ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_campaign FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketing_campaign_workspace_isolation ON public.marketing_campaign;
CREATE POLICY marketing_campaign_workspace_isolation ON public.marketing_campaign
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.marketing_campaign FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.marketing_campaign TO app_user, service_role;

CREATE TABLE IF NOT EXISTS public.marketing_campaign_member (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  action_status varchar(24) NOT NULL DEFAULT 'pending',
  assigned_vendor_id uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  recommended_product_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  converted_quote_id uuid REFERENCES public.quote(id) ON DELETE SET NULL,
  converted_order_id uuid REFERENCES public.sales_order(id) ON DELETE SET NULL,
  notes text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_marketing_campaign_member UNIQUE (workspace_id, campaign_id, customer_id),
  CONSTRAINT marketing_campaign_member_camp_ws_fkey
    FOREIGN KEY (campaign_id, workspace_id)
    REFERENCES public.marketing_campaign(id, workspace_id)
    ON DELETE CASCADE,
  CONSTRAINT marketing_campaign_member_cust_ws_fkey
    FOREIGN KEY (customer_id, workspace_id)
    REFERENCES public.customer(id, workspace_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_member_camp_ws
  ON public.marketing_campaign_member (campaign_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_member_cust_ws
  ON public.marketing_campaign_member (customer_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_member_workspace_id
  ON public.marketing_campaign_member (workspace_id);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_member_vendor
  ON public.marketing_campaign_member (assigned_vendor_id);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_member_quote
  ON public.marketing_campaign_member (converted_quote_id);

CREATE INDEX IF NOT EXISTS idx_marketing_campaign_member_order
  ON public.marketing_campaign_member (converted_order_id);

DROP TRIGGER IF EXISTS trg_updated_at_marketing_campaign_member ON public.marketing_campaign_member;
CREATE TRIGGER trg_updated_at_marketing_campaign_member
  BEFORE UPDATE ON public.marketing_campaign_member
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.marketing_campaign_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_campaign_member FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketing_campaign_member_workspace_isolation ON public.marketing_campaign_member;
CREATE POLICY marketing_campaign_member_workspace_isolation ON public.marketing_campaign_member
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.marketing_campaign_member FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.marketing_campaign_member TO app_user, service_role;

-- ── 8. Attribution Link on public.quote & public.sales_order ──────────────────

ALTER TABLE public.quote
  ADD COLUMN IF NOT EXISTS campaign_id uuid REFERENCES public.marketing_campaign(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_quote_campaign_id
  ON public.quote (campaign_id);

ALTER TABLE public.sales_order
  ADD COLUMN IF NOT EXISTS campaign_id uuid REFERENCES public.marketing_campaign(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_sales_order_campaign_id
  ON public.sales_order (campaign_id);

COMMIT;
