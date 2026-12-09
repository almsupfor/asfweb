-- One-click opt-out from membership letters. The link in a letter holds the member's confirm_token (known only to the member);
-- opening it shows a button, and the button calls this function. Only the choice about letters changes: the e-mail
-- confirmation and everything else stay as they were. Returns whether the token matched.
create or replace function public.unsubscribe_member_mail(p_token uuid) returns boolean
language sql
security definer
set search_path = ''
as $$
  with u as (
    update public.members
       set wants_mail = false,
           declined_mail = true
     where confirm_token = p_token
    returning 1
  )
  select exists (select 1 from u);
$$;

revoke all on function public.unsubscribe_member_mail(uuid) from public;
grant execute on function public.unsubscribe_member_mail(uuid) to anon, authenticated;
