-- Online payment of away trips through Stripe Checkout. Off for every trip until online_payment is ticked in /admin.
-- Bookings on other trips work exactly as before (payment_status 'manual', the paid box ticked by hand).
-- Run this in the Supabase SQL Editor before the site and the edge functions trip-payment and stripe-webhook go live.

begin;

-- ---- Columns --------------------------------------------------------------

alter table public.trips
  add column online_payment boolean not null default false,
  -- The booker can cancel and get the money back until this many hours before departure. Null: only the association can cancel.
  add column cancel_hours smallint check (cancel_hours is null or cancel_hours between 0 and 720),
  -- Stripe does not take SEK payments under 3 kr, and a trip cannot have its sign-up in two places.
  add constraint trips_online_payment_check
    check (not online_payment or (price_member >= 3 and price_other >= 3 and external_url is null));

-- manual:         reserved without online payment
-- pending:        waiting for payment; holds the seats until hold_expires_at
-- paid:           paid through Stripe
-- refunding:      cancelled, refund requested
-- refunded:       cancelled and repaid
-- refund_failed:  cancelled, but the money did not reach the customer; an administrator must act
alter table public.bookings
  add column payment_status text not null default 'manual'
    check (payment_status in ('manual', 'pending', 'paid', 'refunding', 'refunded', 'refund_failed')),
  add column hold_expires_at timestamptz,
  -- Secret in the link that the booker gets by e-mail. Whoever has it can see and cancel the booking.
  add column manage_token uuid not null default gen_random_uuid(),
  add column stripe_session_id text,
  add column stripe_payment_intent text,
  add column paid_at timestamptz,
  add column refund_attempts smallint not null default 0,
  add column confirmation_sent_at timestamptz;

create unique index bookings_manage_token_key on public.bookings (manage_token);
create unique index bookings_stripe_payment_intent_key on public.bookings (stripe_payment_intent);

-- ---- Seats ----------------------------------------------------------------

-- Cancelled bookings and unpaid ones whose time has run out do not take up seats.
create function private.seats_taken(p_trip_id uuid) returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
  from public.passengers p
  join public.bookings b on b.id = p.booking_id
  where p.trip_id = p_trip_id
    and (b.payment_status in ('manual', 'paid') or (b.payment_status = 'pending' and b.hold_expires_at > now()));
$$;
revoke all on function private.seats_taken(uuid) from public, anon, authenticated;

create or replace function public.trip_spots()
returns table (trip_id uuid, capacity integer, taken integer)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.capacity, private.seats_taken(t.id)
  from public.trips t
  where t.published;
$$;

-- ---- Booking --------------------------------------------------------------

-- The body of the former book_trip(), shared by both ways to book. p_online says which way the caller came.
create function private.create_booking(p_trip_id uuid, p_email text, p_phone text, p_passengers jsonb, p_privacy_accepted boolean, p_online boolean)
returns public.bookings
language plpgsql
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_booking public.bookings;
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

  -- The row lock makes two bookings of the same last seat wait for each other.
  select * into v_trip from public.trips where id = p_trip_id and published for update;
  if not found then
    raise exception 'trip_not_found';
  end if;
  if not v_trip.is_open or v_trip.trip_date < (now() at time zone 'Europe/Stockholm')::date then
    raise exception 'trip_closed';
  end if;
  if v_trip.online_payment <> p_online then
    raise exception 'wrong_payment_method';
  end if;
  if private.seats_taken(p_trip_id) + jsonb_array_length(p_passengers) > v_trip.capacity then
    raise exception 'trip_full';
  end if;

  -- The hold is longer than the life of the Stripe page (31 minutes), so a payment in the last minute still has its seats.
  insert into public.bookings (trip_id, email, phone, total_price, payment_status, hold_expires_at)
  values (p_trip_id, lower(trim(p_email)), trim(p_phone), 0,
          case when p_online then 'pending' else 'manual' end,
          case when p_online then now() + interval '45 minutes' end)
  returning * into v_booking;

  for v_p in select * from jsonb_array_elements(p_passengers) loop
    v_first := trim(coalesce(v_p ->> 'first_name', ''));
    v_last := trim(coalesce(v_p ->> 'last_name', ''));
    if char_length(v_first) not between 1 and 80 or char_length(v_last) not between 1 and 80 then
      raise exception 'invalid_passenger';
    end if;
    v_member := coalesce(v_p ->> 'is_member', 'false') = 'true';
    v_price := case when v_member then v_trip.price_member else v_trip.price_other end;
    insert into public.passengers (booking_id, trip_id, first_name, last_name, is_member, price)
    values (v_booking.id, p_trip_id, v_first, v_last, v_member, v_price);
    v_total := v_total + v_price;
  end loop;

  update public.bookings set total_price = v_total where id = v_booking.id returning * into v_booking;
  return v_booking;
end;
$$;
revoke all on function private.create_booking(uuid, text, text, jsonb, boolean, boolean) from public, anon, authenticated;

create or replace function public.book_trip(p_trip_id uuid, p_email text, p_phone text, p_passengers jsonb, p_privacy_accepted boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.bookings;
begin
  v_booking := private.create_booking(p_trip_id, p_email, p_phone, p_passengers, p_privacy_accepted, false);
  return jsonb_build_object('booking_id', v_booking.id, 'passengers', jsonb_array_length(p_passengers), 'total_price', v_booking.total_price);
end;
$$;

-- ---- Payment: called by the edge functions only (service_role) --------------

-- What the edge functions need to know about a booking, for the payment page and the letters.
create function private.booking_details(p_booking_id uuid) returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'booking_id', b.id,
    'manage_token', b.manage_token,
    'status', b.payment_status,
    'email', b.email,
    'total_price', b.total_price,
    'session_id', b.stripe_session_id,
    'payment_intent', b.stripe_payment_intent,
    'refund_attempts', b.refund_attempts,
    'confirmation_sent_at', b.confirmation_sent_at,
    'title', t.title,
    'trip_date', t.trip_date,
    'departure_time', t.departure_time,
    'departure_place', t.departure_place,
    'cancel_hours', t.cancel_hours,
    'lines', (
      select jsonb_agg(jsonb_build_object('is_member', x.is_member, 'price', x.price, 'quantity', x.quantity) order by x.is_member desc)
      from (select p.is_member, p.price, count(*) as quantity from public.passengers p where p.booking_id = b.id group by p.is_member, p.price) x
    ))
  from public.bookings b
  join public.trips t on t.id = b.trip_id
  where b.id = p_booking_id;
$$;
revoke all on function private.booking_details(uuid) from public, anon, authenticated;

create function public.start_trip_payment(p_trip_id uuid, p_email text, p_phone text, p_passengers jsonb, p_privacy_accepted boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.bookings;
begin
  v_booking := private.create_booking(p_trip_id, p_email, p_phone, p_passengers, p_privacy_accepted, true);
  return private.booking_details(v_booking.id);
end;
$$;

-- Finds a booking by its id or by the secret in the booker's link. Null if there is none.
create function public.get_trip_payment(p_booking_id uuid default null, p_token uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.booking_details(b.id)
  from public.bookings b
  where (p_booking_id is not null and b.id = p_booking_id)
     or (p_booking_id is null and p_token is not null and b.manage_token = p_token);
$$;

create function public.set_trip_payment_session(p_booking_id uuid, p_session_id text) returns boolean
language sql
security definer
set search_path = ''
as $$
  with u as (
    update public.bookings set stripe_session_id = p_session_id
    where id = p_booking_id and payment_status = 'pending'
    returning 1
  )
  select exists (select 1 from u);
$$;

-- Stripe says the booking is paid. Safe to call again for the same payment. The booking is kept even if its hold has run out
-- and the bus has filled up meanwhile, because the customer has paid; /admin then shows more passengers than seats.
-- Returns false if there is no such booking to pay for, and the money should go back.
create function public.confirm_trip_payment(p_booking_id uuid, p_payment_intent text) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.bookings;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    return false;
  end if;
  if v_booking.payment_status = 'pending' then
    update public.bookings
    set payment_status = 'paid', paid = true, paid_at = now(), stripe_payment_intent = p_payment_intent, hold_expires_at = null
    where id = p_booking_id;
    return true;
  end if;
  return v_booking.stripe_payment_intent is not distinct from p_payment_intent;
end;
$$;

create function public.set_trip_confirmation_sent(p_booking_id uuid) returns void
language sql
security definer
set search_path = ''
as $$
  update public.bookings set confirmation_sent_at = now() where id = p_booking_id;
$$;

-- The payment was never made: remove the booking and its passengers, which frees the seats.
create function public.release_trip_booking(p_booking_id uuid) returns boolean
language sql
security definer
set search_path = ''
as $$
  with d as (
    delete from public.bookings where id = p_booking_id and payment_status = 'pending' returning 1
  )
  select exists (select 1 from d);
$$;

-- Last moment for the booker to cancel. Without a departure time the day of the trip is counted from midnight.
create function private.cancel_deadline(p_trip public.trips) returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_trip.trip_date + coalesce(p_trip.departure_time, time '00:00')) at time zone 'Europe/Stockholm')
         - make_interval(hours => p_trip.cancel_hours::integer);
$$;
revoke all on function private.cancel_deadline(public.trips) from public, anon, authenticated;

-- Cancels a paid booking before the refund is asked for, so the same booking can never be repaid twice.
-- The attempt number goes into Stripe's idempotency key: it only changes after a refund is known to have failed.
create function public.begin_trip_refund(p_booking_id uuid, p_as_admin boolean) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.bookings;
  v_trip public.trips;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found';
  end if;
  if v_booking.payment_status = 'paid' then
    if not p_as_admin then
      select * into v_trip from public.trips where id = v_booking.trip_id;
      if v_trip.cancel_hours is null or now() > private.cancel_deadline(v_trip) then
        raise exception 'cancel_too_late';
      end if;
    end if;
  elsif not (p_as_admin and v_booking.payment_status in ('refunding', 'refund_failed')) then
    raise exception 'not_refundable';
  end if;
  update public.bookings
  set payment_status = 'refunding',
      paid = false,
      refund_attempts = refund_attempts + case when v_booking.payment_status = 'refunding' then 0 else 1 end
  where id = p_booking_id;
  return private.booking_details(p_booking_id);
end;
$$;

-- Outcome of a refund, also when it was made directly in Stripe's dashboard. A late "refunded" never hides a failure.
create function public.finish_trip_refund(p_payment_intent text, p_ok boolean) returns boolean
language sql
security definer
set search_path = ''
as $$
  with u as (
    update public.bookings
    set payment_status = case when p_ok then 'refunded' else 'refund_failed' end, paid = false
    where stripe_payment_intent = p_payment_intent
      and payment_status in ('paid', 'refunding', 'refunded')
    returning 1
  )
  select exists (select 1 from u);
$$;

-- ---- The booker's own page ------------------------------------------------

-- Opened with the secret link. Names, e-mail and phone are left out on purpose.
create function public.my_trip_booking(p_token uuid) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'reference', upper(left(b.id::text, 8)),
    'status', b.payment_status,
    'total_price', b.total_price,
    'passengers', (select count(*) from public.passengers p where p.booking_id = b.id),
    'title', t.title,
    'trip_date', t.trip_date,
    'departure_time', t.departure_time,
    'departure_place', t.departure_place,
    'info', t.info,
    'cancel_until', private.cancel_deadline(t),
    'can_cancel', b.payment_status = 'paid' and coalesce(now() <= private.cancel_deadline(t), false))
  from public.bookings b
  join public.trips t on t.id = b.trip_id
  where b.manage_token = p_token and b.payment_status <> 'manual';
$$;

-- ---- Privileges -----------------------------------------------------------

-- Supabase grants new functions in public to the API roles by default, so the payment functions must be taken back by name.
revoke all on function public.start_trip_payment(uuid, text, text, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.get_trip_payment(uuid, uuid) from public, anon, authenticated;
revoke all on function public.set_trip_payment_session(uuid, text) from public, anon, authenticated;
revoke all on function public.confirm_trip_payment(uuid, text) from public, anon, authenticated;
revoke all on function public.set_trip_confirmation_sent(uuid) from public, anon, authenticated;
revoke all on function public.release_trip_booking(uuid) from public, anon, authenticated;
revoke all on function public.begin_trip_refund(uuid, boolean) from public, anon, authenticated;
revoke all on function public.finish_trip_refund(text, boolean) from public, anon, authenticated;
grant execute on function public.start_trip_payment(uuid, text, text, jsonb, boolean) to service_role;
grant execute on function public.get_trip_payment(uuid, uuid) to service_role;
grant execute on function public.set_trip_payment_session(uuid, text) to service_role;
grant execute on function public.confirm_trip_payment(uuid, text) to service_role;
grant execute on function public.set_trip_confirmation_sent(uuid) to service_role;
grant execute on function public.release_trip_booking(uuid) to service_role;
grant execute on function public.begin_trip_refund(uuid, boolean) to service_role;
grant execute on function public.finish_trip_refund(text, boolean) to service_role;

revoke all on function public.my_trip_booking(uuid) from public;
grant execute on function public.my_trip_booking(uuid) to anon, authenticated;

-- ---- What administrators may do with online payments ------------------------

-- The paid box is only for bookings paid outside the site; Stripe decides for the others.
drop policy "admins mark bookings paid" on public.bookings;
create policy "admins mark bookings paid" on public.bookings
  for update to authenticated
  using ((select private.is_admin()) and payment_status = 'manual')
  with check ((select private.is_admin()) and payment_status = 'manual');

-- A booking with money in it must be refunded before it can be deleted, on its own, by passenger or with its trip.
drop policy "admins delete bookings" on public.bookings;
create policy "admins delete bookings" on public.bookings
  for delete to authenticated
  using ((select private.is_admin()) and payment_status in ('manual', 'refunded'));

drop policy "admins delete passengers" on public.passengers;
create policy "admins delete passengers" on public.passengers
  for delete to authenticated
  using ((select private.is_admin()) and exists (
    select 1 from public.bookings b where b.id = booking_id and b.payment_status in ('manual', 'refunded')));

drop policy "admins delete trips" on public.trips;
create policy "admins delete trips" on public.trips
  for delete to authenticated
  using ((select private.is_admin()) and not exists (
    select 1 from public.bookings b where b.trip_id = trips.id and b.payment_status not in ('manual', 'refunded')));

-- ---- Cleanup --------------------------------------------------------------

-- Unpaid bookings are normally removed when Stripe reports that the payment page has expired. This is the safety net. It waits
-- longer than the three days Stripe keeps trying to deliver a missed message. Keep /integritet in step with the number.
create function private.delete_unpaid_bookings() returns integer
language plpgsql
set search_path = ''
as $$
declare
  deleted integer;
begin
  delete from public.bookings where payment_status = 'pending' and created_at < now() - interval '4 days';
  get diagnostics deleted = row_count;
  return deleted;
end;
$$;
revoke all on function private.delete_unpaid_bookings() from public, anon, authenticated;

-- Every night at 03:45 UTC.
select cron.schedule('delete-unpaid-bookings', '45 3 * * *', $$select private.delete_unpaid_bookings()$$);

commit;
