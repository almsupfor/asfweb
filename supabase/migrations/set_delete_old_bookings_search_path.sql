-- Pins the search path of the cleanup function, as recommended by the Supabase security advisor.
-- The function already refers to its tables with the schema name, so its behaviour does not change.
alter function private.delete_old_bookings(integer) set search_path = '';
