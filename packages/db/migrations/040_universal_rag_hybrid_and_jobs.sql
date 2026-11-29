-- Cendaro ERP — Migration 040: Universal IDP Storage, Hybrid RAG (halfvec + tsvector), Relational Document Items & Durable Queue
-- Rollback: 040_universal_rag_hybrid_and_jobs.rollback.sql
--
-- 1. Provisions private Supabase Storage bucket `workspace-documents` (<= 50 MB) with tenant-isolated RLS policies.
-- 2. Expands `public.rag_document_type` from 4 to 13 commercial & operational document types.
-- 3. Evolves `public.rag_documents` with provenance (`source_module`, `source_entity_id`), deduplication (`file_sha256`),
--    sargable access columns (`allowed_roles`, `restricted_vendor_id`), and `embedding_model`.
-- 4. Evolves `public.rag_document_chunks` and `public.product_embedding` with stored `search_tsv` GIN full-text search,
--    parent-child chunk hierarchy (`parent_chunk_id`), `page_number`, and `halfvec(1536)` HNSW index (50% RAM reduction).
-- 5. Creates Dual-Path relational table `public.rag_document_items` for deterministic SQL math over uploaded documents
--    and `public.document_ingestion_job` for durable `FOR UPDATE SKIP LOCKED` background processing.

BEGIN;

-- ── 1. Private Supabase Storage Bucket: workspace-documents ───────────────────

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'workspace-documents',
      'workspace-documents',
      false,
      52428800,
      ARRAY[
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel',
        'text/csv',
        'application/csv',
        'text/plain',
        'image/jpeg',
        'image/png',
        'image/webp'
      ]
    )
    ON CONFLICT (id) DO UPDATE
    SET public = false,
        file_size_limit = 52428800,
        allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
END $$;

-- ── 2. Expand rag_document_type & erp_module enums (committed before DML/defaults in 041-043) ──

ALTER TYPE public.rag_document_type ADD VALUE IF NOT EXISTS 'inventory_sheet';
ALTER TYPE public.rag_document_type ADD VALUE IF NOT EXISTS 'catalog_sheet';
ALTER TYPE public.rag_document_type ADD VALUE IF NOT EXISTS 'bill_of_lading';
ALTER TYPE public.rag_document_type ADD VALUE IF NOT EXISTS 'customs_declaration';
ALTER TYPE public.rag_document_type ADD VALUE IF NOT EXISTS 'purchase_invoice';
ALTER TYPE public.rag_document_type ADD VALUE IF NOT EXISTS 'payment_proof';
ALTER TYPE public.rag_document_type ADD VALUE IF NOT EXISTS 'contract';
ALTER TYPE public.rag_document_type ADD VALUE IF NOT EXISTS 'price_list';
ALTER TYPE public.rag_document_type ADD VALUE IF NOT EXISTS 'general_document';

ALTER TYPE public.erp_module ADD VALUE IF NOT EXISTS 'documents';
ALTER TYPE public.erp_module ADD VALUE IF NOT EXISTS 'campaigns';

-- ── 3. Evolve public.rag_documents ────────────────────────────────────────────

ALTER TABLE public.rag_documents
  ADD COLUMN IF NOT EXISTS file_sha256 varchar(64),
  ADD COLUMN IF NOT EXISTS mime_type varchar(128),
  ADD COLUMN IF NOT EXISTS file_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS page_count integer,
  ADD COLUMN IF NOT EXISTS source_module varchar(64),
  ADD COLUMN IF NOT EXISTS source_entity_id uuid,
  ADD COLUMN IF NOT EXISTS embedding_model varchar(64) NOT NULL DEFAULT 'gemini-embedding-001:1536',
  ADD COLUMN IF NOT EXISTS allowed_roles text[],
  ADD COLUMN IF NOT EXISTS restricted_vendor_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uq_rag_documents_ws_source
  ON public.rag_documents (workspace_id, source_module, source_entity_id, document_type)
  WHERE source_entity_id IS NOT NULL AND source_module IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_rag_documents_ws_sha256
  ON public.rag_documents (workspace_id, file_sha256, document_type)
  WHERE file_sha256 IS NOT NULL AND source_entity_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_rag_documents_ws_vendor
  ON public.rag_documents (workspace_id, restricted_vendor_id);

CREATE INDEX IF NOT EXISTS idx_rag_documents_allowed_roles
  ON public.rag_documents USING gin (allowed_roles);

-- ── 4. Evolve public.rag_document_chunks & public.product_embedding ───────────

ALTER TABLE public.rag_document_chunks
  ADD COLUMN IF NOT EXISTS parent_chunk_id uuid REFERENCES public.rag_document_chunks(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS page_number integer,
  ADD COLUMN IF NOT EXISTS section_title varchar(256),
  ADD COLUMN IF NOT EXISTS allowed_roles text[],
  ADD COLUMN IF NOT EXISTS restricted_vendor_id uuid,
  ADD COLUMN IF NOT EXISTS embedding_model varchar(64) NOT NULL DEFAULT 'gemini-embedding-001:1536',
  ADD COLUMN IF NOT EXISTS search_tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(section_title, '')), 'A') ||
    setweight(to_tsvector('spanish', coalesce(content, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(content, '')), 'C')
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_rag_document_chunks_parent_id
  ON public.rag_document_chunks (parent_chunk_id);

CREATE INDEX IF NOT EXISTS idx_rag_document_chunks_search_tsv
  ON public.rag_document_chunks USING gin (search_tsv);

CREATE INDEX IF NOT EXISTS idx_rag_document_chunks_allowed_roles
  ON public.rag_document_chunks USING gin (allowed_roles);

CREATE INDEX IF NOT EXISTS idx_rag_document_chunks_ws_vendor
  ON public.rag_document_chunks (workspace_id, restricted_vendor_id);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'halfvec') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_rag_document_chunks_halfvec_hnsw ON public.rag_document_chunks USING hnsw ((embedding::extensions.halfvec(1536)) extensions.halfvec_cosine_ops) WITH (m = 16, ef_construction = 128)';
  END IF;
END $$;

ALTER TABLE public.product_embedding
  ADD COLUMN IF NOT EXISTS embedding_model varchar(64) NOT NULL DEFAULT 'gemini-embedding-001:1536',
  ADD COLUMN IF NOT EXISTS search_tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('spanish', coalesce(search_document, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(search_document, '')), 'B')
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_product_embedding_search_tsv
  ON public.product_embedding USING gin (search_tsv);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'halfvec') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_product_embedding_halfvec_hnsw ON public.product_embedding USING hnsw ((embedding::extensions.halfvec(1536)) extensions.halfvec_cosine_ops) WITH (m = 16, ef_construction = 128)';
  END IF;
END $$;

-- ── 5. Table: public.rag_document_items (Dual-Path Deterministic SQL Rows) ────

CREATE TABLE IF NOT EXISTS public.rag_document_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  line_number integer NOT NULL,
  page_number integer,
  sku varchar(64),
  barcode varchar(128),
  description varchar(512) NOT NULL,
  description_es varchar(512),
  quantity numeric(14, 4) NOT NULL DEFAULT 0,
  uom varchar(32),
  bultos integer,
  unid_per_caja numeric(14, 4),
  unit_price_original numeric(14, 4),
  currency varchar(8) NOT NULL DEFAULT 'USD',
  exchange_rate_to_usd numeric(18, 6) NOT NULL DEFAULT 1,
  unit_price_usd numeric(14, 4),
  line_total_usd numeric(14, 2),
  weight_kg numeric(14, 4),
  volume_cbm numeric(14, 4),
  hs_code varchar(32),
  confidence numeric(5, 4) NOT NULL DEFAULT 0.8500,
  math_verified boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rag_document_items_doc_ws_fkey
    FOREIGN KEY (document_id, workspace_id)
    REFERENCES public.rag_documents(id, workspace_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_rag_document_items_doc_ws
  ON public.rag_document_items (document_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_rag_document_items_workspace_id
  ON public.rag_document_items (workspace_id);

CREATE INDEX IF NOT EXISTS idx_rag_document_items_ws_sku
  ON public.rag_document_items (workspace_id, sku);

ALTER TABLE public.rag_document_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rag_document_items FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rag_document_items_workspace_isolation ON public.rag_document_items;
CREATE POLICY rag_document_items_workspace_isolation ON public.rag_document_items
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.rag_document_items FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rag_document_items TO app_user, service_role;

-- ── 6. Table: public.document_ingestion_job (Durable Async Queue) ─────────────

CREATE TABLE IF NOT EXISTS public.document_ingestion_job (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL DEFAULT (current_setting('app.workspace_id', true)::uuid) REFERENCES public.workspace(id) ON DELETE CASCADE,
  document_id uuid,
  storage_path text NOT NULL,
  file_name varchar(256) NOT NULL,
  mime_type varchar(128) NOT NULL,
  file_size_bytes bigint NOT NULL DEFAULT 0,
  file_sha256 varchar(64),
  document_type public.rag_document_type NOT NULL DEFAULT 'packing_list',
  source_module varchar(64) NOT NULL DEFAULT 'documents_hub',
  source_entity_id uuid,
  status varchar(24) NOT NULL DEFAULT 'queued',
  stage varchar(64) NOT NULL DEFAULT 'queued',
  total_units integer NOT NULL DEFAULT 1,
  processed_units integer NOT NULL DEFAULT 0,
  attempt_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  error_message text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_ingestion_job_doc_ws_fkey
    FOREIGN KEY (document_id, workspace_id)
    REFERENCES public.rag_documents(id, workspace_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_doc_ingestion_job_workspace_id
  ON public.document_ingestion_job (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_doc_ingestion_job_doc_ws
  ON public.document_ingestion_job (document_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_doc_ingestion_job_created_by
  ON public.document_ingestion_job (created_by);

CREATE INDEX IF NOT EXISTS idx_doc_ingestion_job_claimable
  ON public.document_ingestion_job (workspace_id, status, locked_until, created_at)
  WHERE status IN ('queued', 'processing');

DROP TRIGGER IF EXISTS trg_updated_at_document_ingestion_job ON public.document_ingestion_job;
CREATE TRIGGER trg_updated_at_document_ingestion_job
  BEFORE UPDATE ON public.document_ingestion_job
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.document_ingestion_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_ingestion_job FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS document_ingestion_job_workspace_isolation ON public.document_ingestion_job;
CREATE POLICY document_ingestion_job_workspace_isolation ON public.document_ingestion_job
  AS PERMISSIVE FOR ALL TO app_user
  USING (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid)
  WITH CHECK (workspace_id = (SELECT current_setting('app.workspace_id', true))::uuid);

REVOKE ALL ON TABLE public.document_ingestion_job FROM PUBLIC, anon, authenticated, app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.document_ingestion_job TO app_user, service_role;

COMMIT;
