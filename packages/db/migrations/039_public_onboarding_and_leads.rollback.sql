-- Rollback for 039_public_onboarding_and_leads.sql

BEGIN;

DROP FUNCTION IF EXISTS public.activate_workspace_plan(uuid, public.workspace_plan, integer, integer);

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

  IF max_limit IS NOT NULL AND cur_count >= max_limit THEN
    RAISE EXCEPTION 'Workspace user limit reached (% / %)', cur_count, max_limit
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.enforce_workspace_quota() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_workspace_quota() TO service_role;

CREATE OR REPLACE FUNCTION public.handle_new_user()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.user_profile (
    id,
    email,
    full_name,
    username,
    role,
    status
  ) VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.raw_user_meta_data ->> 'name',
      split_part(COALESCE(NEW.email, ''), '@', 1)
    ),
    COALESCE(
      NEW.raw_user_meta_data ->> 'username',
      split_part(COALESCE(NEW.email, ''), '@', 1)
    ),
    'employee'::public.user_role,
    'active'::public.user_status
  );
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP INDEX IF EXISTS public.uq_user_profile_email_lower;
DROP INDEX IF EXISTS public.uq_user_profile_username_lower;

DROP TABLE IF EXISTS public.email_outbox;
DROP TABLE IF EXISTS public.commercial_lead;

DROP TYPE IF EXISTS public.email_outbox_status;
DROP TYPE IF EXISTS public.lead_intent;
DROP TYPE IF EXISTS public.lead_status;

COMMIT;
