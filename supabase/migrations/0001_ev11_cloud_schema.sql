-- =============================================================================
-- EducMaths — EV-11 : Schéma Supabase (Auth + BDD + Index Cloudflare R2)
-- =============================================================================
-- Architecture retenue :
--   - Frontend : Vercel (statique HTML/JS/CSS + 2 fonctions serverless légères)
--   - Auth & BDD : Supabase (PostgreSQL + RLS stricte sur liste blanche)
--   - Fichiers de cours (PDF, MD, images) : Cloudflare R2 (10 Go gratuits, egress 0 $)
--
-- Déploiement :
--   1. Créer un projet Supabase dédié (ex. educmaths-cloud, région eu-west-1).
--   2. Désactiver les inscriptions publiques :
--      Authentication -> Sign In / Providers -> Enable Sign Ups = OFF.
--   3. Exécuter ce script dans SQL Editor.
--   4. Créer ton compte utilisateur dans Authentication -> Users.
--   5. Ajouter ton email dans public.allowed_users :
--      INSERT INTO public.allowed_users (email, role, note)
--      VALUES ('ton.email@exemple.com', 'owner', 'Compte propriétaire');
-- =============================================================================

create extension if not exists pgcrypto;

-- 1. Liste blanche des comptes autorisés à accéder à la plateforme
create table if not exists public.allowed_users (
  email text primary key,
  role text not null default 'owner' check (role in ('owner', 'user')),
  note text,
  created_at timestamptz not null default now()
);

alter table public.allowed_users enable row level security;

-- Personne ne lit/écrit allowed_users directement via l'API publique.
-- Seule la fonction SECURITY DEFINER ci-dessous et la clé service_role y accèdent.
revoke all on public.allowed_users from anon, authenticated;

-- 2. Fonction helper : vérifie que le JWT courant appartient à un compte autorisé
create or replace function public.is_allowed_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.allowed_users au
    where lower(au.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

revoke all on function public.is_allowed_user() from public;
grant execute on function public.is_allowed_user() to authenticated;

-- 3. Trigger générique de mise à jour d'horodatage
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 4. Stockage générique des 10 stores EducMaths (équivalent de data/educmaths.sqlite)
--    Stores attendus : subjects, progress, tds, tests, attempts,
--    chat, settings, schedule, viewer_transfer, flashcards
create table if not exists public.app_records (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  store text not null check (
    store in (
      'subjects',
      'progress',
      'tds',
      'tests',
      'attempts',
      'chat',
      'settings',
      'schedule',
      'viewer_transfer',
      'flashcards'
    )
  ),
  record_key text not null,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, store, record_key)
);

create index if not exists idx_app_records_user_store
  on public.app_records (user_id, store);

create index if not exists idx_app_records_updated_at
  on public.app_records (updated_at desc);

drop trigger if exists trg_app_records_updated_at on public.app_records;
create trigger trg_app_records_updated_at
  before update on public.app_records
  for each row execute function public.set_updated_at();

alter table public.app_records enable row level security;

drop policy if exists "app_records_select_own_allowed" on public.app_records;
create policy "app_records_select_own_allowed"
  on public.app_records for select
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "app_records_insert_own_allowed" on public.app_records;
create policy "app_records_insert_own_allowed"
  on public.app_records for insert
  to authenticated
  with check (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "app_records_update_own_allowed" on public.app_records;
create policy "app_records_update_own_allowed"
  on public.app_records for update
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user())
  with check (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "app_records_delete_own_allowed" on public.app_records;
create policy "app_records_delete_own_allowed"
  on public.app_records for delete
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user());

-- 5. Index des fichiers de cours hébergés dans Cloudflare R2
--    Les binaires (PDF, MD, images, pièces jointes) vivent dans R2 sous :
--      users/<user_id>/<semester_id>/<rel_path>
create table if not exists public.library_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  semester_id text not null,
  rel_path text not null,
  r2_key text not null,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 text,
  category text not null default 'library' check (category in ('library', 'attachment', 'note', 'summary')),
  updated_at timestamptz not null default now(),
  unique (user_id, semester_id, rel_path),
  unique (r2_key)
);

create index if not exists idx_library_files_user_semester
  on public.library_files (user_id, semester_id);

drop trigger if exists trg_library_files_updated_at on public.library_files;
create trigger trg_library_files_updated_at
  before update on public.library_files
  for each row execute function public.set_updated_at();

alter table public.library_files enable row level security;

drop policy if exists "library_files_select_own_allowed" on public.library_files;
create policy "library_files_select_own_allowed"
  on public.library_files for select
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "library_files_insert_own_allowed" on public.library_files;
create policy "library_files_insert_own_allowed"
  on public.library_files for insert
  to authenticated
  with check (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "library_files_update_own_allowed" on public.library_files;
create policy "library_files_update_own_allowed"
  on public.library_files for update
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user())
  with check (auth.uid() = user_id and public.is_allowed_user());

drop policy if exists "library_files_delete_own_allowed" on public.library_files;
create policy "library_files_delete_own_allowed"
  on public.library_files for delete
  to authenticated
  using (auth.uid() = user_id and public.is_allowed_user());

-- 6. Vue utilitaire d'occupation disque par semestre (visible par son propriétaire)
create or replace view public.library_storage_summary
with (security_invoker = true) as
select
  user_id,
  semester_id,
  count(*) as file_count,
  coalesce(sum(size_bytes), 0) as total_bytes,
  round(coalesce(sum(size_bytes), 0) / 1048576.0, 2) as total_mb
from public.library_files
group by user_id, semester_id;
