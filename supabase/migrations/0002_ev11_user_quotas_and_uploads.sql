-- =============================================================================
-- EducMaths — EV-11 : Quotas de stockage par utilisateur (500 Mo) et
-- rattachement des fichiers de cours (subject_slug / course_id).
-- =============================================================================

-- 1. Quota individuel par compte autorisé (500 Mo par défaut)
alter table public.allowed_users
  add column if not exists storage_quota_bytes bigint not null default 524288000
  check (storage_quota_bytes > 0);

-- 2. Rattachement optionnel d'un fichier R2 à une matière et un cours
alter table public.library_files
  add column if not exists subject_slug text,
  add column if not exists course_id text;

create index if not exists idx_library_files_user_course
  on public.library_files (user_id, subject_slug, course_id);

-- 3. Fonction RPC : usage & quota de l'utilisateur connecté
create or replace function public.get_my_storage_usage()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with usage as (
    select
      count(*)::int as file_count,
      coalesce(sum(size_bytes), 0)::bigint as used_bytes
    from public.library_files
    where user_id = auth.uid()
  ),
  quota as (
    select coalesce(
      (
        select au.storage_quota_bytes
        from public.allowed_users au
        where lower(au.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        limit 1
      ),
      524288000
    )::bigint as quota_bytes
  )
  select jsonb_build_object(
    'file_count', usage.file_count,
    'used_bytes', usage.used_bytes,
    'quota_bytes', quota.quota_bytes,
    'remaining_bytes', greatest(0, quota.quota_bytes - usage.used_bytes)
  )
  from usage, quota;
$$;

revoke all on function public.get_my_storage_usage() from public;
grant execute on function public.get_my_storage_usage() to authenticated;
