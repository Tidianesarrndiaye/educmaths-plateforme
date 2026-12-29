-- =============================================================================
-- EducMaths — EV-30 : Séparation des embeddings par modèle (public.rag_embeddings)
-- =============================================================================
-- Aligne Supabase sur l'architecture locale (data/rag_index.sqlite) :
--   - public.rag_chunks     : texte et métadonnées (1 ligne par extrait)
--   - public.rag_embeddings : vecteurs séparés par modèle (1 ligne par chunk+modèle)
--
-- Permet de faire coexister sans jamais s'écraser :
--   - gemini-embedding-001 (navigateur / cloud)
--   - ollama:nomic-embed-text (migré depuis le local)
--   - tout futur modèle 768d issu d'un backend Render / serveur externe
--
-- Migration non destructive : conserve les colonnes historiques sur rag_chunks
-- et recopie automatiquement les vecteurs existants vers rag_embeddings.
-- =============================================================================

-- 1. Table séparée des embeddings (exactement comme en local)
create table if not exists public.rag_embeddings (
  id bigserial primary key,
  chunk_id bigint not null references public.rag_chunks(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  semester_id text not null default 's7-2026-2027',
  content_hash text not null default '',
  model text not null,
  dim int not null default 768,
  embedding halfvec(768) not null,
  updated_at timestamptz not null default now(),
  unique (chunk_id, model)
);

create index if not exists idx_rag_embeddings_user_sem_model
  on public.rag_embeddings (user_id, semester_id, model);

create index if not exists idx_rag_embeddings_chunk_id
  on public.rag_embeddings (chunk_id);

create index if not exists idx_rag_embeddings_hnsw
  on public.rag_embeddings using hnsw (embedding halfvec_cosine_ops);

-- 2. Sécurité RLS stricte (alignée sur rag_chunks)
alter table public.rag_embeddings enable row level security;

drop policy if exists "rag_embeddings_select_own_allowed" on public.rag_embeddings;
create policy "rag_embeddings_select_own_allowed"
  on public.rag_embeddings for select
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "rag_embeddings_insert_own_allowed" on public.rag_embeddings;
create policy "rag_embeddings_insert_own_allowed"
  on public.rag_embeddings for insert
  to authenticated
  with check (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "rag_embeddings_update_own_allowed" on public.rag_embeddings;
create policy "rag_embeddings_update_own_allowed"
  on public.rag_embeddings for update
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user())
  with check (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "rag_embeddings_delete_own_allowed" on public.rag_embeddings;
create policy "rag_embeddings_delete_own_allowed"
  on public.rag_embeddings for delete
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user());

-- 3. Reprise sans perte des vecteurs déjà présents dans public.rag_chunks
insert into public.rag_embeddings (chunk_id, user_id, semester_id, content_hash, model, dim, embedding, updated_at)
select
  c.id,
  c.user_id,
  c.semester_id,
  coalesce(c.content_hash, ''),
  coalesce(nullif(btrim(c.embedding_model), ''), 'ollama:nomic-embed-text'),
  768,
  c.embedding,
  coalesce(c.updated_at, now())
from public.rag_chunks c
where c.embedding is not null
on conflict (chunk_id, model) do nothing;

-- 4. RPC pour lister les extraits sans embedding pour un modèle précis
create or replace function public.list_rag_chunks_missing_embedding(
  p_semester_id text default null,
  p_model text default 'gemini-embedding-001',
  p_after_id bigint default 0,
  p_limit int default 50
)
returns table (
  id bigint,
  content_hash text,
  title text,
  subject_name text,
  heading text,
  content text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id,
    c.content_hash,
    c.title,
    c.subject_name,
    c.heading,
    c.content
  from public.rag_chunks c
  left join public.rag_embeddings e
    on e.chunk_id = c.id
   and e.model = p_model
  where c.user_id = auth.uid()
    and (p_semester_id is null or c.semester_id = p_semester_id)
    and c.id > coalesce(p_after_id, 0)
    and e.id is null
  order by c.id asc
  limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

revoke all on function public.list_rag_chunks_missing_embedding(text, text, bigint, int) from public;
grant execute on function public.list_rag_chunks_missing_embedding(text, text, bigint, int) to authenticated;

-- 5. RPC match_rag_chunks branchée sur public.rag_embeddings (filtrée par modèle)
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
      row_number() over (order by e.embedding <=> p_query_embedding) as rk
    from filtered f
    join public.rag_embeddings e
      on e.chunk_id = f.id
     and e.user_id = auth.uid()
     and e.model = coalesce(nullif(btrim(p_embedding_model), ''), 'gemini-embedding-001')
    where p_query_embedding is not null
    order by e.embedding <=> p_query_embedding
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

-- 6. RPC get_rag_status branchée sur public.rag_embeddings (détail par modèle)
create or replace function public.get_rag_status(p_semester_id text default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with scoped_chunks as (
    select id, rel_path, updated_at
    from public.rag_chunks
    where user_id = auth.uid()
      and (p_semester_id is null or semester_id = p_semester_id)
  ),
  scoped_embs as (
    select e.chunk_id, e.model
    from public.rag_embeddings e
    join scoped_chunks c on c.id = e.chunk_id
    where e.user_id = auth.uid()
  ),
  by_model as (
    select model, count(*)::int as cnt
    from scoped_embs
    group by model
  )
  select jsonb_build_object(
    'available', true,
    'cloud', true,
    'separateEmbeddings', true,
    'docCount', (select count(distinct rel_path)::int from scoped_chunks),
    'chunkCount', (select count(*)::int from scoped_chunks),
    'embeddedCount', (select count(distinct chunk_id)::int from scoped_embs),
    'geminiEmbeddedCount', coalesce((select cnt from by_model where model = 'gemini-embedding-001'), 0),
    'otherEmbeddedCount', coalesce((select sum(cnt)::int from by_model where model <> 'gemini-embedding-001'), 0),
    'embeddedByModel', coalesce((select jsonb_object_agg(model, cnt) from by_model), '{}'::jsonb),
    'lastIndexedAt', (select max(updated_at) from scoped_chunks),
    'embeddingModel', coalesce((select model from by_model order by (model = 'gemini-embedding-001') desc, cnt desc limit 1), 'gemini-embedding-001')
  );
$$;

revoke all on function public.get_rag_status(text) from public;
grant execute on function public.get_rag_status(text) to authenticated;
