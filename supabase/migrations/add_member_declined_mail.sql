-- Tell "has said no to membership letters" apart from "has not been asked". wants_mail = true means yes,
-- declined_mail = true means an explicit no (no confirmation mail is sent), both false means not asked yet.
alter table public.members
  add column declined_mail boolean not null default false;

-- Members who already confirmed and did not choose letters have said no. Others without a yes count as not asked.
update public.members
   set declined_mail = true
 where email_confirmed_at is not null and not wants_mail;

alter table public.members
  add constraint members_mail_choice check (not (wants_mail and declined_mail));

-- The member's choice on the confirmation page now records the no as well.
create or replace function public.confirm_member_email(p_token uuid, p_wants_mail boolean) returns boolean
language sql
security definer
set search_path = ''
as $$
  with u as (
    update public.members
       set email_confirmed_at = coalesce(email_confirmed_at, now()),
           wants_mail = p_wants_mail,
           declined_mail = not p_wants_mail
     where confirm_token = p_token
    returning 1
  )
  select exists (select 1 from u);
$$;
