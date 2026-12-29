-- =============================================================================
-- EducMaths — EV-28 : Migration RAG vers halfvec(768) + purge par semestre
-- =============================================================================
-- Objectif : diviser par ~2 le stockage des vecteurs et de l'index HNSW dans
-- Supabase Postgres (FP16 au lieu de FP32, perte de rappel négligeable < 0,5 %)
-- avec une configuration UNIQUE (plus de double format vector/halfvec).
-- Prérequis : extension pgvector >= 0.7.0 (incluse sur Supabase).
-- =============================================================================

-- 1. Conversion uniforme des embeddings existants en halfvec(768)
drop index if exists public.idx_rag_chunks_embedding_hnsw;

alter table public.rag_chunks
  alter column embedding type halfvec(768)
  using embedding::halfvec(768);

create index if not exists idx_rag_chunks_embedding_hnsw
  on public.rag_chunks using hnsw (embedding halfvec_cosine_ops);

-- 2. Remplacement unique de la RPC match_rag_chunks en halfvec(768)
drop function if exists public.match_rag_chunks(text, vector, text, text, text[], text[], int, int);
drop function if exists public.match_rag_chunks(text, vector, text, text, text[], int, int);
drop function if exists public.match_rag_chunks(text, halfvec, text, text, text[], text[], int, int);

create or replace function public.match_rag_chunks(
  p_query_text text,
  p_query_embedding halfvec(768) default null,
  p_semester_id text default null,
  p_subject_slug text default null,
  p_subject_slugs text[] default null,
  p_rel_paths text[] default null,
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
  with raw_tokens as (
    select distinct tok
    from regexp_split_to_table(
      lower(unaccent(coalesce(p_query_text, ''))),
      '[^a-z0-9]+'
    ) as tok
    where length(tok) >= 3
      and tok not in (
        'les', 'des', 'une', 'est', 'sont', 'sur', 'par', 'pour', 'dans',
        'avec', 'sans', 'que', 'qui', 'quoi', 'quel', 'quels', 'quelle',
        'quelles', 'peut', 'peux', 'moi', 'mon', 'ton', 'son', 'mes', 'tes',
        'ses', 'nos', 'vos', 'leur', 'leurs', 'aux', 'ces', 'cet', 'cette',
        'mais', 'donc', 'car', 'plus', 'tout', 'tous', 'toute', 'toutes',
        'comme', 'etre', 'avoir', 'faire', 'entre', 'dont', 'vers', 'chez',
        'ici', 'estce', 'jai', 'pas', 'parle', 'donne', 'explique'
      )
  ),
  ts_query as (
    select case
      when exists (select 1 from raw_tokens)
        then to_tsquery('simple', (select string_agg(tok, ' | ') from raw_tokens))
      else null::tsquery
    end as q
  ),
  filtered as (
    select c.*
    from public.rag_chunks c
    where c.user_id = auth.uid()
      and (p_semester_id is null or c.semester_id = p_semester_id)
      and (p_subject_slug is null or c.subject_slug = p_subject_slug)
      and (
        p_subject_slugs is null
        or array_length(p_subject_slugs, 1) is null
        or c.subject_slug = any(p_subject_slugs)
      )
      and (
        p_rel_paths is null
        or array_length(p_rel_paths, 1) is null
        or c.rel_path = any(p_rel_paths)
      )
  ),
  lex as (
    select
      f.id,
      row_number() over (order by ts_rank_cd(f.content_tsv, tq.q) desc, f.chunk_index asc) as rk
    from filtered f, ts_query tq
    where tq.q is not null
      and f.content_tsv @@ tq.q
    order by ts_rank_cd(f.content_tsv, tq.q) desc, f.chunk_index asc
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
  ),
  fallback as (
    select
      f.id,
      0.001::double precision as score
    from filtered f
    where not exists (select 1 from combined)
      and (
        p_subject_slug is not null
        or (p_subject_slugs is not null and array_length(p_subject_slugs, 1) > 0)
        or (p_rel_paths is not null and array_length(p_rel_paths, 1) > 0)
      )
    order by f.chunk_index asc, f.rel_path asc
    limit greatest(1, least(p_match_count, 30))
  ),
  final_ids as (
    select id, score from combined
    union all
    select id, score from fallback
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
    fi.score,
    case
      when p_query_embedding is not null then 'hybrid'
      when exists (select 1 from combined) then 'bm25'
      else 'overview'
    end as mode
  from final_ids fi
  join filtered f on f.id = fi.id
  order by fi.score desc
  limit greatest(1, least(p_match_count, 30));
$$;

revoke all on function public.match_rag_chunks(text, halfvec, text, text, text[], text[], int, int) from public;
grant execute on function public.match_rag_chunks(text, halfvec, text, text, text[], text[], int, int) to authenticated;

-- 3. RPC de purge des chunks RAG d'un semestre archivé (les fichiers R2 restent intacts)
create or replace function public.purge_rag_chunks_for_semester(p_semester_id text)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_deleted int := 0;
begin
  if p_semester_id is null or btrim(p_semester_id) = '' then
    raise exception 'semester_id requis';
  end if;
  delete from public.rag_chunks
  where user_id = auth.uid()
    and semester_id = p_semester_id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.purge_rag_chunks_for_semester(text) from public;
grant execute on function public.purge_rag_chunks_for_semester(text) to authenticated;
