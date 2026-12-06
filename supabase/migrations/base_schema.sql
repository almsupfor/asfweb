-- Base schema: administrators, away trips and bookings, as they looked before the other files in this folder.
-- Reconstructed from the live database on 2026-12-06 (these objects were created before migrations were saved here).
-- Only for setting up a NEW, empty Supabase project: run this first, then the other files in the order listed in README.md.
-- Do not run it against the existing project. No data is included; add the first administrator by hand afterwards.

-- Helpers that must not be reachable through the API live in a schema that is not exposed.
create schema if not exists private;
grant usage on schema private to anon, authenticated;

-- ---- Tables ---------------------------------------------------------------

create table public.admins (
  email text primary key check (email = lower(email))
);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) >= 1 and char_length(title) <= 120),
  trip_date date not null,
  departure_time time,
  departure_place text check (char_length(departure_place) <= 120),
  price_member integer not null check (price_member >= 0),
  price_other integer not null check (price_other >= 0),
  capacity integer not null check (capacity > 0),
  is_open boolean not null default true,
  published boolean not null default false,
  info text check (char_length(info) <= 2000),
  created_at timestamptz not null default now()
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  email text not null check (char_length(email) >= 3 and char_length(email) <= 254),
  phone text not null check (char_length(phone) >= 5 and char_length(phone) <= 30),
  total_price integer not null check (total_price >= 0),
  privacy_accepted_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.passengers (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  trip_id uuid not null references public.trips (id) on delete cascade,
  first_name text not null check (char_length(first_name) >= 1 and char_length(first_name) <= 80),
  last_name text not null check (char_length(last_name) >= 1 and char_length(last_name) <= 80),
  is_member boolean not null,
  price integer not null check (price >= 0)
);

create index bookings_trip_id_idx on public.bookings (trip_id);
create index passengers_booking_id_idx on public.passengers (booking_id);
create index passengers_trip_id_idx on public.passengers (trip_id);

-- ---- Who is an administrator ----------------------------------------------

create function private.is_admin() returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admins a
    where a.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );
$$;

-- Public wrapper, used by the send-member-confirmation edge function.
create function public.am_i_admin() returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_admin();
$$;

-- ---- Public booking -------------------------------------------------------

-- Seats taken per published trip. Open to everyone on purpose: it returns counts only.
create function public.trip_spots()
returns table (trip_id uuid, capacity integer, taken integer)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.capacity, count(p.id)::integer
  from public.trips t
  left join public.passengers p on p.trip_id = t.id
  where t.published
  group by t.id, t.capacity;
$$;

-- The only way for a visitor to create a booking. Prices are taken from the trip, never from the caller,
-- and the trip row is locked so that two bookings cannot take the same last seat.
create function public.book_trip(p_trip_id uuid, p_email text, p_phone text, p_passengers jsonb, p_privacy_accepted boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_count integer;
  v_taken integer;
  v_booking uuid;
  v_total integer := 0;
  v_p jsonb;
  v_first text;
  v_last text;
  v_member boolean;
  v_price integer;
begin
  if not coalesce(p_privacy_accepted, false) then
    raise exception 'privacy_not_accepted';
  end if;
  if p_email is null or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or char_length(p_email) > 254 then
    raise exception 'invalid_email';
  end if;
  if p_phone is null or char_length(trim(p_phone)) not between 5 and 30 then
    raise exception 'invalid_phone';
  end if;
  if p_passengers is null or jsonb_typeof(p_passengers) <> 'array'
     or jsonb_array_length(p_passengers) not between 1 and 8 then
    raise exception 'invalid_passengers';
  end if;

  select * into v_trip from public.trips where id = p_trip_id and published for update;
  if not found then
    raise exception 'trip_not_found';
  end if;
  if not v_trip.is_open then
    raise exception 'trip_closed';
  end if;

  v_count := jsonb_array_length(p_passengers);
  select count(*) into v_taken from public.passengers where trip_id = p_trip_id;
  if v_taken + v_count > v_trip.capacity then
    raise exception 'trip_full';
  end if;

  insert into public.bookings (trip_id, email, phone, total_price)
  values (p_trip_id, lower(trim(p_email)), trim(p_phone), 0)
  returning id into v_booking;

  for v_p in select * from jsonb_array_elements(p_passengers) loop
    v_first := trim(coalesce(v_p ->> 'first_name', ''));
    v_last := trim(coalesce(v_p ->> 'last_name', ''));
    if char_length(v_first) not between 1 and 80 or char_length(v_last) not between 1 and 80 then
      raise exception 'invalid_passenger';
    end if;
    v_member := coalesce(v_p ->> 'is_member', 'false') = 'true';
    v_price := case when v_member then v_trip.price_member else v_trip.price_other end;
    insert into public.passengers (booking_id, trip_id, first_name, last_name, is_member, price)
    values (v_booking, p_trip_id, v_first, v_last, v_member, v_price);
    v_total := v_total + v_price;
  end loop;

  update public.bookings set total_price = v_total where id = v_booking;

  return jsonb_build_object('booking_id', v_booking, 'passengers', v_count, 'total_price', v_total);
end;
$$;

-- ---- Privileges -----------------------------------------------------------

revoke all on function private.is_admin() from public;
grant execute on function private.is_admin() to anon, authenticated;

revoke all on function public.am_i_admin() from public;
revoke all on function public.trip_spots() from public;
revoke all on function public.book_trip(uuid, text, text, jsonb, boolean) from public;
grant execute on function public.am_i_admin() to anon, authenticated, service_role;
grant execute on function public.trip_spots() to anon, authenticated, service_role;
grant execute on function public.book_trip(uuid, text, text, jsonb, boolean) to anon, authenticated, service_role;

-- Supabase grants new tables to the API roles by default. Take away what they must not have, on top of row level security.
-- The admins table is only read through private.is_admin().
revoke all on public.admins from anon, authenticated;
revoke all on public.bookings from anon;
revoke all on public.passengers from anon;
revoke insert, update, delete, truncate, references, trigger on public.trips from anon;

-- ---- Row level security ---------------------------------------------------

alter table public.admins enable row level security;
alter table public.trips enable row level security;
alter table public.bookings enable row level security;
alter table public.passengers enable row level security;

create policy "published trips are public" on public.trips
  for select to anon, authenticated
  using (published or (select private.is_admin()));

create policy "admins insert trips" on public.trips
  for insert to authenticated
  with check ((select private.is_admin()));

create policy "admins update trips" on public.trips
  for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy "admins delete trips" on public.trips
  for delete to authenticated
  using ((select private.is_admin()));

create policy "admins read bookings" on public.bookings
  for select to authenticated
  using ((select private.is_admin()));

create policy "admins delete bookings" on public.bookings
  for delete to authenticated
  using ((select private.is_admin()));

create policy "admins read passengers" on public.passengers
  for select to authenticated
  using ((select private.is_admin()));

create policy "admins delete passengers" on public.passengers
  for delete to authenticated
  using ((select private.is_admin()));
