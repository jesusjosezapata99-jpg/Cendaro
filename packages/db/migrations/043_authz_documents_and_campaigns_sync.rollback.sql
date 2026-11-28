-- Rollback for 043_authz_documents_and_campaigns_sync.sql

BEGIN;

DELETE FROM public.workspace_module
WHERE module::text IN ('documents', 'campaigns');

DELETE FROM public.role_permission rp
USING public.permission p
WHERE rp.permission_id = p.id
  AND p.module::text IN ('documents', 'campaigns');

DELETE FROM public.permission
WHERE module::text IN ('documents', 'campaigns');

COMMIT;
