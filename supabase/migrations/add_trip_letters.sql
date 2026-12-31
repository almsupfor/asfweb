-- Letters to those who have paid for an away trip: that the trip is going ahead, and a reminder shortly before it.
-- An administrator sends them with the buttons in /admin; nothing is sent by itself. Needs add_online_payment.sql.
-- Run this in the Supabase SQL Editor before the site and the edge function trip-payment are updated.

begin;

-- When each booking got its letters. Pressing the button again therefore only reaches those who booked since the last time.
alter table public.bookings
  add column going_ahead_sent_at timestamptz,
  add column reminder_sent_at timestamptz;

-- The paid bookings on a trip that have not had the letter, oldest first. Refunded and unpaid bookings never get one.
create function public.trip_letters_due(p_trip_id uuid, p_kind text) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
begin
  if p_kind is null or p_kind not in ('going_ahead', 'reminder') then
    raise exception 'bad_kind';
  end if;
  select * into v_trip from public.trips where id = p_trip_id;
  if not found then
    raise exception 'trip_not_found';
  end if;
  -- Without a departure time the whole day of the trip counts.
  if (v_trip.trip_date + coalesce(v_trip.departure_time, time '23:59')) at time zone 'Europe/Stockholm' < now() then
    raise exception 'trip_over';
  end if;
  return (
    select coalesce(jsonb_agg(
      private.booking_details(b.id) || jsonb_build_object('can_cancel', coalesce(now() <= private.cancel_deadline(v_trip), false))
      order by b.created_at), '[]'::jsonb)
    from public.bookings b
    where b.trip_id = p_trip_id
      and b.payment_status = 'paid'
      and case p_kind when 'reminder' then b.reminder_sent_at else b.going_ahead_sent_at end is null);
end;
$$;

create function public.set_trip_letter_sent(p_booking_id uuid, p_kind text) returns void
language sql
security definer
set search_path = ''
as $$
  update public.bookings
  set going_ahead_sent_at = case when p_kind = 'going_ahead' then now() else going_ahead_sent_at end,
      reminder_sent_at = case when p_kind = 'reminder' then now() else reminder_sent_at end
  where id = p_booking_id;
$$;

-- Called by the edge function only, after it has checked that the caller is an administrator.
revoke all on function public.trip_letters_due(uuid, text) from public, anon, authenticated;
revoke all on function public.set_trip_letter_sent(uuid, text) from public, anon, authenticated;
grant execute on function public.trip_letters_due(uuid, text) to service_role;
grant execute on function public.set_trip_letter_sent(uuid, text) to service_role;

commit;
