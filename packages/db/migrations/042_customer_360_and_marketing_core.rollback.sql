-- Rollback for 042_customer_360_and_marketing_core.sql

BEGIN;

DROP INDEX IF EXISTS public.idx_sales_order_campaign_id;
ALTER TABLE public.sales_order DROP COLUMN IF EXISTS campaign_id;

DROP INDEX IF EXISTS public.idx_quote_campaign_id;
ALTER TABLE public.quote DROP COLUMN IF EXISTS campaign_id;

DROP TABLE IF EXISTS public.marketing_campaign_member CASCADE;
DROP TABLE IF EXISTS public.marketing_campaign CASCADE;
DROP TABLE IF EXISTS public.marketing_segment CASCADE;
DROP TABLE IF EXISTS public.customer_intelligence_snapshot CASCADE;
DROP TABLE IF EXISTS public.customer_tag_assignment CASCADE;
DROP TABLE IF EXISTS public.customer_tag CASCADE;
DROP TABLE IF EXISTS public.marketing_suppression CASCADE;
DROP TABLE IF EXISTS public.customer_consent_event CASCADE;
DROP FUNCTION IF EXISTS public.prevent_consent_event_mutation();
DROP TABLE IF EXISTS public.customer_marketing_profile CASCADE;

ALTER TABLE public.customer DROP CONSTRAINT IF EXISTS uq_customer_id_ws;

COMMIT;
