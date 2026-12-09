-- Make book_trip() refuse trips that have already taken place (until now only the page blocked it).
-- Same function as in base_schema.sql plus one check; privileges are kept by create or replace.
-- Applied to the live database on 2026-12-09.

create or replace function public.book_trip(p_trip_id uuid, p_email text, p_phone text, p_passengers jsonb, p_privacy_accepted boolean)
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
  -- A trip whose date has passed can no longer be booked, whatever the page says.
  if v_trip.trip_date < (now() at time zone 'Europe/Stockholm')::date then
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
