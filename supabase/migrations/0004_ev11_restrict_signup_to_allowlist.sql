-- =============================================================================
-- EducMaths — EV-11 : Inscription STRICTEMENT réservée aux emails pré-autorisés
-- dans public.allowed_users (avec is_active = true).
-- =============================================================================

-- Retire l'ancien trigger qui ouvrait l'inscription à tout le monde
drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_auth_user();

-- Bloque la création de compte pour tout email absent de la liste blanche
create or replace function public.enforce_allowed_user_signup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email is null or not exists (
    select 1
    from public.allowed_users au
    where lower(au.email) = lower(new.email)
      and au.is_active = true
  ) then
    raise exception 'Inscription réservée aux testeurs autorisés.';
  end if;
  return new;
end;
$$;

drop trigger if exists before_auth_user_signup_allowlist on auth.users;
create trigger before_auth_user_signup_allowlist
  before insert on auth.users
  for each row execute function public.enforce_allowed_user_signup();
