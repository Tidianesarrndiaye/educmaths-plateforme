-- =============================================================================
-- EducMaths — EV-11 / EV-13 : RAG hybride Cloud (pgvector + tsvector RRF)
-- =============================================================================
-- Dimension : 768 (compatible ollama:nomic-embed-text et gemini-embedding-001
-- avec outputDimensionality = 768).
-- Isolation stricte par utilisateur via RLS (auth.uid() = user_id).
-- =============================================================================

create extension if not exists vector;
create extension if not exists unaccent;

-- Table principale des extraits indexés
create table if not exists public.rag_chunks (
  id bigserial primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  semester_id text not null default 's7-2026-2027',
  rel_path text not null,
  subject_slug text not null default '',
  subject_name text not null default '',
  doc_kind text not null default 'cours',
  title text not null default '',
  chunk_index int not null default 0,
  page int,
  heading text not null default '',
  content text not null,
  content_hash text not null,
  embedding_model text,
  embedding vector(768),
  content_tsv tsvector,
  updated_at timestamptz not null default now(),
  unique (user_id, semester_id, rel_path, chunk_index)
);

-- Calcul automatique du vecteur plein texte sans accents (français / anglais)
create or replace function public.rag_chunks_update_tsv()
returns trigger
language plpgsql
as $$
begin
  new.content_tsv := to_tsvector(
    'simple',
    unaccent(
      coalesce(new.title, '') || ' ' ||
      coalesce(new.subject_name, '') || ' ' ||
      coalesce(new.heading, '') || ' ' ||
      coalesce(new.content, '')
    )
  );
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_rag_chunks_tsv on public.rag_chunks;
create trigger trg_rag_chunks_tsv
  before insert or update on public.rag_chunks
  for each row execute function public.rag_chunks_update_tsv();

-- Index de recherche & filtrage
create index if not exists idx_rag_chunks_user_sem
  on public.rag_chunks (user_id, semester_id);

create index if not exists idx_rag_chunks_user_slug
  on public.rag_chunks (user_id, semester_id, subject_slug);

create index if not exists idx_rag_chunks_tsv_gin
  on public.rag_chunks using gin (content_tsv);

create index if not exists idx_rag_chunks_embedding_hnsw
  on public.rag_chunks using hnsw (embedding vector_cosine_ops);

-- Sécurité RLS : chaque utilisateur ne voit et ne modifie que ses propres extraits
alter table public.rag_chunks enable row level security;

drop policy if exists "rag_chunks_select_own_allowed" on public.rag_chunks;
create policy "rag_chunks_select_own_allowed"
  on public.rag_chunks for select
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "rag_chunks_insert_own_allowed" on public.rag_chunks;
create policy "rag_chunks_insert_own_allowed"
  on public.rag_chunks for insert
  to authenticated
  with check (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "rag_chunks_update_own_allowed" on public.rag_chunks;
create policy "rag_chunks_update_own_allowed"
  on public.rag_chunks for update
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user())
  with check (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "rag_chunks_delete_own_allowed" on public.rag_chunks;
create policy "rag_chunks_delete_own_allowed"
  on public.rag_chunks for delete
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user());

-- RPC de statut RAG pour l'utilisateur connecté
create or replace function public.get_rag_status(p_semester_id text default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'available', true,
    'cloud', true,
    'docCount', count(distinct rel_path)::int,
    'chunkCount', count(*)::int,
    'embeddedCount', count(*) filter (where embedding is not null)::int,
    'lastIndexedAt', max(updated_at),
    'embeddingModel', coalesce(max(embedding_model), 'ollama:nomic-embed-text')
  )
  from public.rag_chunks
  where user_id = auth.uid()
    and (p_semester_id is null or semester_id = p_semester_id);
$$;

revoke all on function public.get_rag_status(text) from public;
grant execute on function public.get_rag_status(text) to authenticated;

-- RPC de recherche hybride RRF (plein texte BM25-like + cosinus pgvector)
create or replace function public.match_rag_chunks(
  p_query_text text,
  p_query_embedding vector(768) default null,
  p_semester_id text default null,
  p_subject_slug text default null,
  p_subject_slugs text[] default null,
  p_match_count int default 8,
  p_rrf_k int default 60
)
returns table (
  id bigint,
  rel_path text,
  subject_slug text,
  subject_name text,
  doc_kind text,
  title text,
  page int,
  heading text,
  content text,
  score double precision,
  mode text
)
language sql
stable
security definer
set search_path = public
as $$
  with ts_query as (
    select websearch_to_tsquery('simple', unaccent(coalesce(p_query_text, ''))) as q
  ),
  filtered as (
    select c.*
    from public.rag_chunks c
    where c.user_id = auth.uid()
      and (p_semester_id is null or c.semester_id = p_semester_id)
      and (
        p_subject_slug is null
        or c.subject_slug = p_subject_slug
      )
      and (
        p_subject_slugs is null
        or array_length(p_subject_slugs, 1) is null
        or c.subject_slug = any(p_subject_slugs)
      )
  ),
  lex as (
    select
      f.id,
      row_number() over (order by ts_rank_cd(f.content_tsv, tq.q) desc) as rk
    from filtered f, ts_query tq
    where tq.q <> ''::tsquery
      and f.content_tsv @@ tq.q
    order by ts_rank_cd(f.content_tsv, tq.q) desc
    limit greatest(p_match_count * 4, 30)
  ),
  vec as (
    select
      f.id,
      row_number() over (order by f.embedding <=> p_query_embedding) as rk
    from filtered f
    where p_query_embedding is not null
      and f.embedding is not null
    order by f.embedding <=> p_query_embedding
    limit greatest(p_match_count * 4, 30)
  ),
  combined as (
    select
      coalesce(l.id, v.id) as id,
      (coalesce(1.0 / (p_rrf_k + l.rk), 0.0) + coalesce(1.0 / (p_rrf_k + v.rk), 0.0))::double precision as score
    from lex l
    full outer join vec v on l.id = v.id
  )
  select
    f.id,
    f.rel_path,
    f.subject_slug,
    f.subject_name,
    f.doc_kind,
    f.title,
    f.page,
    f.heading,
    f.content,
    cb.score,
    case when p_query_embedding is not null then 'hybrid' else 'bm25' end as mode
  from combined cb
  join filtered f on f.id = cb.id
  order by cb.score desc
  limit greatest(1, least(p_match_count, 30));
$$;

revoke all on function public.match_rag_chunks(text, vector, text, text, text[], int, int) from public;
grant execute on function public.match_rag_chunks(text, vector, text, text, text[], int, int) to authenticated;
