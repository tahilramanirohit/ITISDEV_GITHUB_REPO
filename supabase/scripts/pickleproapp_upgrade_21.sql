-- PicklePro update 21: accounts that have sessions can be deleted.
-- Paste the whole file into Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Needs update 20. Changes no saved data and deletes no account by itself. Safe to run more than once.
-- Same content as supabase/migrations/20261226090000_account_deletion.sql.

-- A participant whose account is gone becomes an unlinked name again.
create or replace function public.unlink_deleted_participant() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.player_id is null then new.link_status := 'anonymous'; end if;
  return new;
end $$;
drop trigger if exists session_participant_unlink on public.session_participants;
create trigger session_participant_unlink before update of player_id on public.session_participants
  for each row execute function public.unlink_deleted_participant();

-- A club is never left without anyone to run it: the member who joined first becomes organizer,
-- and a club with no members left is deleted, the same as when the last member leaves.
create or replace function public.tidy_club_after_deletion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.community_members m where m.community_id = old.community_id and m.status = 'active') then
    delete from public.communities c where c.id = old.community_id;
  elsif not exists (select 1 from public.community_members m where m.community_id = old.community_id and m.status = 'active' and m.role = 'organizer') then
    update public.community_members m set role = 'organizer'
     where m.community_id = old.community_id and m.player_id = (select x.player_id from public.community_members x
       where x.community_id = old.community_id and x.status = 'active' order by x.joined_at, x.player_id limit 1);
  end if;
  return null;
end $$;
drop trigger if exists community_member_deleted on public.community_members;
create trigger community_member_deleted after delete on public.community_members
  for each row execute function public.tidy_club_after_deletion();

revoke all on function public.unlink_deleted_participant(), public.tidy_club_after_deletion() from public, anon, authenticated;

-- Check: shows "OK" once the update is in place.
select case when (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled <> 'D'
                  and t.tgname in ('session_participant_unlink', 'community_member_deleted')) = 2
       then 'OK' else 'NOT UPDATED' end as "Update 21";
