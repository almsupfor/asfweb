-- Membership applications from /bli-medlem. A person applies without logging in; the board approves the application in /admin
-- (Medlemmar tab), which copies it into public.members and removes it here, or deletes it. Nothing is sent by mail from here.
-- Retention: an application that nobody has handled is deleted after 90 days. Keep /integritet in step with the number below.
-- Run this in the Supabase SQL Editor.

create table public.member_applications (
  id uuid primary key default gen_random_uuid(),
  first_name text not null check (char_length(first_name) between 1 and 80),
  last_name text not null check (char_length(last_name) between 1 and 80),
  email text not null check (email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' and char_length(email) <= 200),
  wants_mail boolean not null default false,
  created_at timestamptz not null default now()
);

-- One open application per address, so a repeated submit does not pile up.
create unique index member_applications_email_key on public.member_applications (lower(email));

alter table public.member_applications enable row level security;

-- Only admins read or remove applications. There is no insert policy: the public function below is the only way in.
create policy "admins read applications" on public.member_applications
  for select to authenticated
  using ((select private.is_admin()));

create policy "admins delete applications" on public.member_applications
  for delete to authenticated
  using ((select private.is_admin()));

-- Called from the public form. Says nothing about whether the address is already known (no one can probe the register).
-- At most 200 open applications at a time, so a flood cannot fill the table.
create function public.apply_for_membership(p_first_name text, p_last_name text, p_email text, p_wants_mail boolean, p_privacy_accepted boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_first text := trim(coalesce(p_first_name, ''));
  v_last text := trim(coalesce(p_last_name, ''));
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if not coalesce(p_privacy_accepted, false) then
    raise exception 'privacy_not_accepted';
  end if;
  if char_length(v_first) not between 1 and 80 or char_length(v_last) not between 1 and 80 then
    raise exception 'invalid_name';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or char_length(v_email) > 200 then
    raise exception 'invalid_email';
  end if;
  if (select count(*) from public.member_applications) >= 200 then
    raise exception 'too_many_applications';
  end if;
  if exists (select 1 from public.members where lower(email) = v_email) then
    return;
  end if;
  insert into public.member_applications (first_name, last_name, email, wants_mail)
  values (v_first, v_last, v_email, coalesce(p_wants_mail, false))
  on conflict do nothing;
end;
$$;

revoke all on function public.apply_for_membership(text, text, text, boolean, boolean) from public;
grant execute on function public.apply_for_membership(text, text, text, boolean, boolean) to anon, authenticated;

-- Nightly cleanup of applications nobody handled.
create or replace function private.delete_old_applications(retention_days integer)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  deleted integer;
begin
  if retention_days is null or retention_days < 1 then
    raise exception 'retention_days must be at least 1';
  end if;
  delete from public.member_applications where created_at < now() - make_interval(days => retention_days);
  get diagnostics deleted = row_count;
  return deleted;
end;
$$;

revoke all on function private.delete_old_applications(integer) from public, anon, authenticated;

-- Every night at 03:30 UTC.
select cron.schedule('delete-old-applications', '30 3 * * *', $$select private.delete_old_applications(90)$$);
