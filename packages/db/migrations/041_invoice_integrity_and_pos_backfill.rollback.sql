-- Rollback for 041_invoice_integrity_and_pos_backfill.sql

BEGIN;

DELETE FROM public.internal_invoice
WHERE notes = 'Auto-backfill migración 041';

DROP TRIGGER IF EXISTS trg_delivery_note_number ON public.delivery_note;
DROP FUNCTION IF EXISTS public.generate_delivery_note_number();

DROP TRIGGER IF EXISTS trg_quote_number ON public.quote;
DROP FUNCTION IF EXISTS public.generate_quote_number();

DROP TRIGGER IF EXISTS trg_invoice_number ON public.internal_invoice;
DROP FUNCTION IF EXISTS public.generate_invoice_number();

ALTER TABLE public.document_ingestion_job
  ALTER COLUMN document_type SET DEFAULT 'packing_list';

DROP INDEX IF EXISTS public.idx_sales_order_ws_customer_created;
DROP INDEX IF EXISTS public.idx_internal_invoice_ws_customer_issued;
DROP INDEX IF EXISTS public.uq_internal_invoice_active_order;

COMMIT;
