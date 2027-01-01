-- A log of what the administrators do: who, what and when. Shown on the Logg tab in /admin.
-- The database writes it, so a change made through the site cannot skip it. Nobody can change or delete a row through the API.
-- Changes made directly in the Supabase dashboard are not logged, since there is no logged-in administrator behind them.
-- Members and bookers are never named in the log, only the id of the row: a deleted member must not live on here.
-- Run this in the Supabase SQL Editor before the site and the edge functions are updated.

begin;

create table public.admin_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin_email text not null,
  action text not null,
  subject text,
  details jsonb not null default '{}'
);

alter table public.admin_log enable row level security;
revoke all on public.admin_log from anon, authenticated, service_role;
grant select on public.admin_log to authenticated;

create policy "admins read the log" on public.admin_log
  for select to authenticated
  using ((select private.is_admin()));

-- Runs after every change. Does nothing unless an administrator is logged in, so sign-ups, payments and nightly jobs are left out.
create function private.log_admin_change() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  v_new jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  v_row jsonb := case when tg_op = 'DELETE' then v_old else v_new end;
  v_subject text;
  v_details jsonb := jsonb_build_object('id', v_row ->> 'id');
  v_changed jsonb;
begin
  if not private.is_admin() then
    return null;
  end if;

  if tg_op = 'UPDATE' then
    -- Each changed column with its old and new value. The first four are set by the system, not by the administrator.
    select jsonb_object_agg(n.key, jsonb_build_array(v_old -> n.key, n.value)) into v_changed
    from jsonb_each(v_new) n
    where n.key not in ('confirm_token', 'email_confirmed_at', 'confirmation_sent_at', 'created_at')
      and n.value is distinct from v_old -> n.key;
    if v_changed is null then
      return null;
    end if;
  end if;

  if tg_table_name = 'trips' then
    v_subject := v_row ->> 'title';
  elsif tg_table_name = 'meetings' then
    v_subject := (v_row ->> 'kind') || ' ' || (v_row ->> 'meeting_date');
  elsif tg_table_name = 'bookings' then
    select title into v_subject from public.trips where id = (v_row ->> 'trip_id')::uuid;
    if not found then
      return null; -- went with its trip, which has a row of its own in the log
    end if;
    v_changed := case when tg_op = 'UPDATE' then jsonb_build_object('paid', v_changed -> 'paid') end;
  elsif v_changed is not null then
    -- Members: which fields, but only the season with its values.
    v_details := v_details || jsonb_build_object('fields', (select jsonb_agg(k order by k) from jsonb_object_keys(v_changed) k));
    v_changed := case when v_changed ? 'paid_season' then jsonb_build_object('paid_season', v_changed -> 'paid_season') end;
  end if;
  if v_changed is not null then
    v_details := v_details || jsonb_build_object('changed', v_changed);
  end if;

  insert into public.admin_log (admin_email, action, subject, details)
  values (lower(auth.jwt() ->> 'email'), tg_table_name || '.' || lower(tg_op), v_subject, v_details);
  return null;
end;
$$;
revoke all on function private.log_admin_change() from public, anon, authenticated;

create trigger log_admin_change after insert or update or delete on public.trips
  for each row execute function private.log_admin_change();
create trigger log_admin_change after insert or update or delete on public.meetings
  for each row execute function private.log_admin_change();
create trigger log_admin_change after insert or update or delete on public.members
  for each row execute function private.log_admin_change();
create trigger log_admin_change after update of paid or delete on public.bookings
  for each row execute function private.log_admin_change();
create trigger log_admin_change after delete on public.member_applications
  for each row execute function private.log_admin_change();

-- What is not a change in a table: letters, refunds and exports. Called by the edge functions and the admin page with the
-- administrator's own login, so the name in the log is always that of the one who is logged in.
create function public.log_admin_action(p_action text, p_subject text default null, p_details jsonb default '{}') returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_action is null or p_action not in ('letter', 'letter_failed', 'confirmation', 'trip_letter', 'refund', 'export') then
    raise exception 'bad_action';
  end if;
  if char_length(p_subject) > 300 or char_length(p_details::text) > 30000 then
    raise exception 'too_long';
  end if;
  insert into public.admin_log (admin_email, action, subject, details)
  values (lower(auth.jwt() ->> 'email'), p_action, p_subject, coalesce(p_details, '{}'));
end;
$$;
revoke all on function public.log_admin_action(text, text, jsonb) from public, anon, service_role;
grant execute on function public.log_admin_action(text, text, jsonb) to authenticated;

-- Kept for a year. /integritet says so too.
create function private.delete_old_admin_log(p_days integer) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_days is null or p_days < 1 then
    raise exception 'bad_days';
  end if;
  delete from public.admin_log where at < now() - make_interval(days => p_days);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.delete_old_admin_log(integer) from public, anon, authenticated;

-- Every night at 04:00 UTC.
select cron.schedule('delete-old-admin-log', '0 4 * * *', $$select private.delete_old_admin_log(365)$$);

commit;
