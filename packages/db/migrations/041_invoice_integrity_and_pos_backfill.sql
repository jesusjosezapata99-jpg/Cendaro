-- Cendaro ERP — Migration 041: Post-Sale Internal Invoice Integrity & POS Backfill
-- Rollback: 041_invoice_integrity_and_pos_backfill.rollback.sql
--
-- 1. Enforces at most 1 non-cancelled `internal_invoice` per `sales_order` (`uq_internal_invoice_active_order`)
--    after deduplicating any pre-existing multiple drafts/issues safely.
-- 2. Adds composite customer timeline indexes for <10ms Customer 360° queries.
-- 3. Backfills missing `internal_invoice` + `internal_invoice_item` rows for historical
--    `sales_order` rows already in `status = 'invoiced'` so every customer dossier has real invoice numbers.

BEGIN;

-- ── 0. Set final default on document_ingestion_job.document_type (enum committed in 040)
--       & install sequential document numbering triggers missing since migration 023 ──

ALTER TABLE public.document_ingestion_job
  ALTER COLUMN document_type SET DEFAULT 'general_document';

CREATE OR REPLACE FUNCTION public.generate_invoice_number()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.invoice_number IS NULL OR btrim(NEW.invoice_number) = '' THEN
    NEW.invoice_number := public.next_document_number(NEW.workspace_id, 'invoice');
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.generate_invoice_number()
  FROM PUBLIC, anon, authenticated, app_user;

DROP TRIGGER IF EXISTS trg_invoice_number ON public.internal_invoice;
CREATE TRIGGER trg_invoice_number
  BEFORE INSERT ON public.internal_invoice
  FOR EACH ROW EXECUTE FUNCTION public.generate_invoice_number();

CREATE OR REPLACE FUNCTION public.generate_quote_number()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.quote_number IS NULL OR btrim(NEW.quote_number) = '' THEN
    NEW.quote_number := public.next_document_number(NEW.workspace_id, 'quote');
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.generate_quote_number()
  FROM PUBLIC, anon, authenticated, app_user;

DROP TRIGGER IF EXISTS trg_quote_number ON public.quote;
CREATE TRIGGER trg_quote_number
  BEFORE INSERT ON public.quote
  FOR EACH ROW EXECUTE FUNCTION public.generate_quote_number();

CREATE OR REPLACE FUNCTION public.generate_delivery_note_number()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.note_number IS NULL OR btrim(NEW.note_number) = '' THEN
    NEW.note_number := public.next_document_number(NEW.workspace_id, 'delivery_note');
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.generate_delivery_note_number()
  FROM PUBLIC, anon, authenticated, app_user;

DROP TRIGGER IF EXISTS trg_delivery_note_number ON public.delivery_note;
CREATE TRIGGER trg_delivery_note_number
  BEFORE INSERT ON public.delivery_note
  FOR EACH ROW EXECUTE FUNCTION public.generate_delivery_note_number();

-- ── 1. Safely cancel duplicate active internal invoices per order (if any exist) ──

WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY workspace_id, order_id
           ORDER BY CASE WHEN status = 'issued' THEN 0 ELSE 1 END, created_at DESC, id DESC
         ) AS rn
  FROM public.internal_invoice
  WHERE status <> 'cancelled'
)
UPDATE public.internal_invoice ii
SET status = 'cancelled'
FROM ranked r
WHERE ii.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_internal_invoice_active_order
  ON public.internal_invoice (workspace_id, order_id)
  WHERE status <> 'cancelled';

-- ── 2. Composite Customer 360° Timeline Indexes ───────────────────────────────

CREATE INDEX IF NOT EXISTS idx_internal_invoice_ws_customer_issued
  ON public.internal_invoice (workspace_id, customer_id, issued_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_order_ws_customer_created
  ON public.sales_order (workspace_id, customer_id, created_at DESC);

-- ── 3. Idempotent Backfill of Invoiced Orders Missing an Active InternalInvoice ─

DO $$
DECLARE
  v_order RECORD;
  v_new_inv_id uuid;
BEGIN
  FOR v_order IN
    SELECT so.id,
           so.workspace_id,
           so.customer_id,
           so.subtotal,
           COALESCE(so.discount, 0) AS discount,
           so.total,
           so.created_by,
           so.created_at
    FROM public.sales_order so
    WHERE so.status = 'invoiced'
      AND NOT EXISTS (
        SELECT 1
        FROM public.internal_invoice ii
        WHERE ii.workspace_id = so.workspace_id
          AND ii.order_id = so.id
          AND ii.status <> 'cancelled'
      )
    ORDER BY so.created_at ASC, so.id ASC
  LOOP
    INSERT INTO public.internal_invoice (
      workspace_id,
      invoice_number,
      order_id,
      customer_id,
      status,
      subtotal,
      discount,
      tax,
      total,
      issued_at,
      notes,
      created_by,
      created_at
    ) VALUES (
      v_order.workspace_id,
      '',
      v_order.id,
      v_order.customer_id,
      'issued',
      v_order.subtotal,
      v_order.discount,
      0,
      v_order.total,
      v_order.created_at,
      'Auto-backfill migración 041',
      v_order.created_by,
      v_order.created_at
    )
    RETURNING id INTO v_new_inv_id;

    INSERT INTO public.internal_invoice_item (
      workspace_id,
      invoice_id,
      product_id,
      quantity,
      unit_price,
      discount,
      line_total
    )
    SELECT oi.workspace_id,
           v_new_inv_id,
           oi.product_id,
           oi.quantity,
           oi.unit_price,
           COALESCE(oi.discount, 0),
           oi.line_total
    FROM public.order_item oi
    WHERE oi.order_id = v_order.id
      AND oi.workspace_id = v_order.workspace_id;
  END LOOP;
END $$;

COMMIT;
