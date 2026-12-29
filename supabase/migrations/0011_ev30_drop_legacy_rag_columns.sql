-- =============================================================================
-- EducMaths — EV-30 (suite) : Suppression des anciennes colonnes embedding sur rag_chunks
-- =============================================================================
-- Prérequis : migration 0010 appliquée et vérifiée (0 vecteur manquant dans
-- public.rag_embeddings). Libère l'espace dupliqué (index HNSW + vecteurs FP16).
-- =============================================================================

drop index if exists public.idx_rag_chunks_embedding_hnsw;

alter table public.rag_chunks
  drop column if exists embedding;

alter table public.rag_chunks
  drop column if exists embedding_model;
