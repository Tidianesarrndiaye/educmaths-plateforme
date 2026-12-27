-- =============================================================================
-- EducMaths — EV-29 : Filtre embedding_model dans match_rag_chunks + stats
-- =============================================================================
-- Empêche de comparer un vecteur de requête Gemini (gemini-embedding-001) avec
-- des vecteurs de documents issus d'un autre espace (ex. ollama:nomic-embed-text).
-- Rétrocompatible : si p_embedding_model est NULL, conserve le comportement actuel.
-- =============================================================================

drop function if exists public.match_rag_chunks(text, halfvec, text, text, text[], text[], int, int);
drop function if exists public.match_rag_chunks(text, halfvec, text, text, text[], text[], int, int, text);

create or replace function public.match_rag_chunks(
  p_query_text text,
  p_query_embedding halfvec(768) default null,
  p_semester_id text default null,
  p_subject_slug text default null,
  p_subject_slugs text[] default null,
  p_rel_paths text[] default null,
  p_match_count int default 8,
  p_rrf_k int default 60,
  p_embedding_model text default null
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
      and (p_embedding_model is null or f.embedding_model = p_embedding_model)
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

revoke all on function public.match_rag_chunks(text, halfvec, text, text, text[], text[], int, int, text) from public;
grant execute on function public.match_rag_chunks(text, halfvec, text, text, text[], text[], int, int, text) to authenticated;

create or replace function public.get_rag_status(p_semester_id text default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with scoped as (
    select rel_path, embedding, embedding_model, updated_at
    from public.rag_chunks
    where user_id = auth.uid()
      and (p_semester_id is null or semester_id = p_semester_id)
  ),
  by_model as (
    select coalesce(embedding_model, 'unknown') as model, count(*)::int as cnt
    from scoped
    where embedding is not null
    group by coalesce(embedding_model, 'unknown')
  )
  select jsonb_build_object(
    'available', true,
    'cloud', true,
    'docCount', (select count(distinct rel_path)::int from scoped),
    'chunkCount', (select count(*)::int from scoped),
    'embeddedCount', (select count(*)::int from scoped where embedding is not null),
    'geminiEmbeddedCount', (select count(*)::int from scoped where embedding is not null and embedding_model = 'gemini-embedding-001'),
    'otherEmbeddedCount', (select count(*)::int from scoped where embedding is not null and coalesce(embedding_model, '') <> 'gemini-embedding-001'),
    'embeddedByModel', coalesce((select jsonb_object_agg(model, cnt) from by_model), '{}'::jsonb),
    'lastIndexedAt', (select max(updated_at) from scoped),
    'embeddingModel', coalesce((select max(embedding_model) from scoped where embedding is not null), 'gemini-embedding-001')
  );
$$;

revoke all on function public.get_rag_status(text) from public;
grant execute on function public.get_rag_status(text) to authenticated;
