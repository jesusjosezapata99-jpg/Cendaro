-- Rollback for 040_universal_rag_hybrid_and_jobs.sql

BEGIN;

DROP TABLE IF EXISTS public.document_ingestion_job CASCADE;
DROP TABLE IF EXISTS public.rag_document_items CASCADE;

DROP INDEX IF EXISTS public.idx_product_embedding_halfvec_hnsw;
DROP INDEX IF EXISTS public.idx_product_embedding_search_tsv;

ALTER TABLE public.product_embedding
  DROP COLUMN IF EXISTS search_tsv,
  DROP COLUMN IF EXISTS embedding_model;

DROP INDEX IF EXISTS public.idx_rag_document_chunks_halfvec_hnsw;
DROP INDEX IF EXISTS public.idx_rag_document_chunks_ws_vendor;
DROP INDEX IF EXISTS public.idx_rag_document_chunks_allowed_roles;
DROP INDEX IF EXISTS public.idx_rag_document_chunks_search_tsv;
DROP INDEX IF EXISTS public.idx_rag_document_chunks_parent_id;

ALTER TABLE public.rag_document_chunks
  DROP COLUMN IF EXISTS search_tsv,
  DROP COLUMN IF EXISTS embedding_model,
  DROP COLUMN IF EXISTS restricted_vendor_id,
  DROP COLUMN IF EXISTS allowed_roles,
  DROP COLUMN IF EXISTS section_title,
  DROP COLUMN IF EXISTS page_number,
  DROP COLUMN IF EXISTS parent_chunk_id;

DROP INDEX IF EXISTS public.idx_rag_documents_allowed_roles;
DROP INDEX IF EXISTS public.idx_rag_documents_ws_vendor;
DROP INDEX IF EXISTS public.uq_rag_documents_ws_sha256;
DROP INDEX IF EXISTS public.uq_rag_documents_ws_source;

ALTER TABLE public.rag_documents
  DROP COLUMN IF EXISTS restricted_vendor_id,
  DROP COLUMN IF EXISTS allowed_roles,
  DROP COLUMN IF EXISTS embedding_model,
  DROP COLUMN IF EXISTS source_entity_id,
  DROP COLUMN IF EXISTS source_module,
  DROP COLUMN IF EXISTS page_count,
  DROP COLUMN IF EXISTS file_size_bytes,
  DROP COLUMN IF EXISTS mime_type,
  DROP COLUMN IF EXISTS file_sha256;

COMMIT;
