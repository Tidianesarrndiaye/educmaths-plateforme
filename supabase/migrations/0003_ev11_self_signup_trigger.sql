-- =============================================================================
-- EducMaths — EV-11 : Inscription directe depuis la plateforme avec
-- quota automatique de 500 Mo par compte + interrupteur is_active.
-- =============================================================================

alter table public.allowed_users
  add column if not exists is_active boolean not null default true;

-- Mise à jour du contrôle d'accès : compte présent et actif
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
      and au.is_active = true
  );
$$;

-- Provisioning automatique des nouveaux comptes inscrits depuis l'UI
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email is not null then
    insert into public.allowed_users (email, role, storage_quota_bytes, is_active, note)
    values (lower(new.email), 'user', 524288000, true, 'Inscription via plateforme')
    on conflict (email) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();
