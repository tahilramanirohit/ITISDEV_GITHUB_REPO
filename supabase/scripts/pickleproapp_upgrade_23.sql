-- PicklePro update 23: find clubs, events with invites and a waitlist, several queuemasters, and a queue they can fully edit.
-- Paste the whole file into Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Needs update 22. Clubs, members, play days and games already saved stay; existing clubs become private. Safe to run more than once.
-- Same content as supabase/migrations/20261228090000_clubs_events.sql.

do $$ begin
  if to_regclass('public.competition_entries') is null or to_regprocedure('public.tidy_club_after_deletion()') is null then
    raise exception 'Update 21 or 22 is missing, or this is not the PicklePro database. Nothing was changed.';
  end if;
end $$;

-- ── Tables ───────────────────────────────────────────────────────────────
alter table public.communities add column if not exists about text check (char_length(about) <= 300);
-- The court picture shown until the club has its own photo.
alter table public.communities add column if not exists cover text not null default 'night' check (cover in ('kitchen', 'sunrise', 'paddles', 'night'));
alter table public.communities add column if not exists photo_path text;
alter table public.communities drop constraint if exists communities_photo_own;
alter table public.communities add constraint communities_photo_own check (photo_path is null or photo_path ~ ('^' || id::text || '/cover-[0-9]+\.(webp|jpg)$'));
alter table public.communities add column if not exists is_open boolean not null default false;

-- 'requested' waits for an admin; 'declined' can ask again.
alter table public.community_members drop constraint if exists community_members_status_check;
alter table public.community_members add constraint community_members_status_check check (status in ('active', 'left', 'removed', 'requested', 'declined'));
alter table public.community_members add column if not exists request_note text check (char_length(request_note) <= 200);
-- When an admin accepted or declined, so a slip can be undone for a while.
alter table public.community_members add column if not exists answered_at timestamptz;

alter table public.community_sessions add column if not exists name text check (char_length(btrim(name)) between 1 and 60);
alter table public.community_sessions add column if not exists place text check (char_length(place) <= 80);
alter table public.community_sessions add column if not exists ends_at timestamptz;
alter table public.community_sessions drop constraint if exists community_sessions_ends;
alter table public.community_sessions add constraint community_sessions_ends check (ends_at > starts_at and ends_at <= starts_at + interval '24 hours');
alter table public.community_sessions add column if not exists player_limit smallint check (player_limit between 2 and 200);
-- Set while the guest link is on.
alter table public.community_sessions add column if not exists guest_code text unique;

create table if not exists public.event_queuemasters (
  community_session_id uuid not null references public.community_sessions (id) on delete cascade,
  player_id uuid not null references public.profiles (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (community_session_id, player_id)
);
-- The single queuemaster of before moves to the new table. The old column stays empty.
insert into public.event_queuemasters (community_session_id, player_id)
select d.id, d.queuemaster_id from public.community_sessions d where d.queuemaster_id is not null on conflict do nothing;
update public.community_sessions set queuemaster_id = null where queuemaster_id is not null;

do $$ begin
  if to_regclass('public.event_people') is null then
    create table public.event_people (
      community_session_id uuid not null references public.community_sessions (id) on delete cascade,
      player_id uuid not null references public.profiles (id) on delete cascade,
      status text not null check (status in ('going', 'waitlist', 'invited', 'asked', 'declined')),
      -- Order on the waitlist.
      status_at timestamptz not null default clock_timestamp(),
      checked_in_at timestamptz,
      answered_at timestamptz,
      primary key (community_session_id, player_id)
    );
    -- Once: whoever already checked in to a play day is going to it.
    insert into public.event_people (community_session_id, player_id, status, status_at, checked_in_at)
    select q.community_session_id, q.player_id, 'going', min(q.joined_at), min(q.joined_at) from public.queue_entries q group by 1, 2;
  end if;
end $$;
create index if not exists event_people_player on public.event_people (player_id, status);

alter table public.event_queuemasters enable row level security;
alter table public.event_people enable row level security;
revoke all on public.event_queuemasters, public.event_people from anon, authenticated;
grant all on public.event_queuemasters, public.event_people to service_role;

-- Every club has a creator who is still an active admin.
create or replace function public.keep_club_creator(p_community uuid) returns void
language sql security definer set search_path = '' as $$
  update public.communities c set created_by = (select m.player_id from public.community_members m
      where m.community_id = c.id and m.status = 'active' and m.role = 'organizer' order by m.joined_at, m.player_id limit 1)
   where c.id = p_community and not exists (select 1 from public.community_members m
      where m.community_id = c.id and m.player_id = c.created_by and m.status = 'active' and m.role = 'organizer')
$$;
select public.keep_club_creator(c.id) from public.communities c;

-- As before, and also: the club gets a new creator when its creator's account is deleted.
create or replace function public.tidy_club_after_deletion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.community_members m where m.community_id = old.community_id and m.status = 'active') then
    delete from public.communities c where c.id = old.community_id;
    return null;
  elsif not exists (select 1 from public.community_members m where m.community_id = old.community_id and m.status = 'active' and m.role = 'organizer') then
    update public.community_members m set role = 'organizer'
     where m.community_id = old.community_id and m.player_id = (select x.player_id from public.community_members x
       where x.community_id = old.community_id and x.status = 'active' order by x.joined_at, x.player_id limit 1);
  end if;
  perform public.keep_club_creator(old.community_id);
  return null;
end $$;

-- ── Club photos ──────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-photos', 'club-photos', false, 3000000, array['image/webp', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Whether the caller may change the photos in this folder (the folder is the club's id).
create or replace function public.can_edit_club_photos(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_members m where m.community_id::text = p_folder and m.player_id = auth.uid()
                 and m.status = 'active' and m.role = 'organizer')
$$;
revoke all on function public.can_edit_club_photos(text) from public, anon;
grant execute on function public.can_edit_club_photos(text) to authenticated;

drop policy if exists club_photos_select on storage.objects;
create policy club_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'club-photos' and not coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false));
drop policy if exists club_photos_insert on storage.objects;
create policy club_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'club-photos' and public.can_edit_club_photos((storage.foldername(name))[1]));
drop policy if exists club_photos_delete on storage.objects;
create policy club_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'club-photos' and public.can_edit_club_photos((storage.foldername(name))[1]));

-- ── Who may do what ──────────────────────────────────────────────────────
create or replace function public.is_club_creator(p_community uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.communities c where c.id = p_community and c.created_by = p_player)
     and public.is_community_member(p_community, p_player, true)
$$;

-- Locks the club and checks that the caller is an admin, or its creator.
create or replace function public.lock_club(p_community uuid, p_creator boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
begin
  perform 1 from public.communities c where c.id = p_community for update;
  if p_creator and not public.is_club_creator(p_community, me) then
    raise exception 'community: only the club''s creator can do that' using errcode = '42501';
  end if;
  if not public.is_community_member(p_community, me, true) then
    raise exception 'community: only the club''s creator and admins can do that' using errcode = '42501';
  end if;
  return me;
end $$;

-- Admins, and the queuemasters of that event.
create or replace function public.can_run_play_day(p_day uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_sessions d where d.id = p_day
                 and public.is_community_member(d.community_id, p_player, not exists (
                   select 1 from public.event_queuemasters x where x.community_session_id = p_day and x.player_id = p_player)))
$$;

-- Club members, and guests who are coming or on the waitlist.
create or replace function public.can_see_event(p_day uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_sessions d where d.id = p_day and (public.is_community_member(d.community_id, p_player)
    or exists (select 1 from public.event_people e where e.community_session_id = p_day and e.player_id = p_player and e.status in ('going', 'waitlist')
      and not exists (select 1 from public.community_members m where m.community_id = d.community_id and m.player_id = p_player and m.status = 'removed'))))
$$;

-- Whoever created the event picks its queuemasters. If they are no longer an admin, the club's creator does.
create or replace function public.can_pick_queuemasters(p_day uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_sessions d where d.id = p_day and p_player = case
    when public.is_community_member(d.community_id, d.created_by, true) then d.created_by
    else (select c.created_by from public.communities c where c.id = d.community_id) end)
$$;

-- As before, and also: guests of the event.
create or replace function public.lock_play_day(p_day uuid, p_run boolean) returns public.community_sessions
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  d public.community_sessions;
begin
  select * into d from public.community_sessions x where x.id = p_day for update;
  if not found or not public.can_see_event(p_day, me) then
    raise exception 'community: only people at this event can do that' using errcode = '42501';
  end if;
  if p_run and not public.can_run_play_day(p_day, me) then
    raise exception 'community: only an admin or a queuemaster can do that' using errcode = '42501';
  end if;
  return d;
end $$;

-- As lock_play_day, for the club's admins.
create or replace function public.lock_event(p_day uuid) returns public.community_sessions
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_play_day(p_day, false);
begin
  if not public.is_community_member(d.community_id, auth.uid(), true) then
    raise exception 'community: only the club''s creator and admins can do that' using errcode = '42501';
  end if;
  if d.status = 'closed' then raise exception 'community: this event is finished' using errcode = 'P0001'; end if;
  return d;
end $$;

-- The level in the club, or for a guest the one on their profile.
create or replace function public.event_level(p_community uuid, p_player uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select m.level from public.community_members m where m.community_id = p_community and m.player_id = p_player and m.status = 'active'),
                  (select public.buddy_level(p.self_level) from public.profiles p where p.id = p_player), 'beginner')
$$;

-- ── Finding and joining a club ───────────────────────────────────────────
-- Every club, for the list. Members are only counted. A full club code finds its club too.
create or replace function public.club_list(p_search text default null, p_mine boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  words text := lower(btrim(coalesce(p_search, '')));
  code text := upper(regexp_replace(coalesce(p_search, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if not p_mine then me := public.community_check_caller(); end if;
  if me is null then raise exception 'community: sign in first' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) - 'rank' order by x.rank, x.members desc, x.name, x.id) from (
    select c.id, c.name, c.home_court, c.about, c.cover, c.photo_path, c.is_open,
           (select count(*) from public.community_members n where n.community_id = c.id and n.status = 'active') as members,
           case when m.status = 'active' then case when c.created_by = me then 'creator' when m.role = 'organizer' then 'admin' else 'member' end
                when m.status = 'requested' then 'requested' end as mine,
           case when m.status = 'active' and m.role = 'organizer' then public.club_requests_count(c.id) else 0 end as requests,
           case when c.join_code = code then 0 else 1 end as rank
    from public.communities c left join public.community_members m on m.community_id = c.id and m.player_id = me
    where case when p_mine then m.status in ('active', 'requested')
               else words = '' or strpos(lower(c.name || ' ' || coalesce(c.home_court, '')), words) > 0 or c.join_code = code end
    order by rank, members desc, c.name, c.id limit 100) x), '[]'::jsonb);
end $$;

-- People waiting for an admin: to join the club, or to come to one of its events.
create or replace function public.club_requests_count(p_community uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select ((select count(*) from public.community_members m where m.community_id = p_community and m.status = 'requested')
        + (select count(*) from public.event_people e join public.community_sessions d on d.id = e.community_session_id
            where d.community_id = p_community and d.status <> 'closed' and e.status = 'asked'))::integer
$$;

-- Open club: you are in. Private club: an admin has to accept you, also when you have the code.
create or replace function public.ask_to_join(p_community uuid, p_note text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  c public.communities;
  was text;
begin
  select * into c from public.communities x where x.id = p_community for update;
  if not found then raise exception 'community: that club is gone' using errcode = 'P0002'; end if;
  if char_length(coalesce(p_note, '')) > 200 then raise exception 'community: keep the note under 200 characters' using errcode = '22023'; end if;
  select m.status into was from public.community_members m where m.community_id = c.id and m.player_id = me;
  if was = 'active' then return 'joined'; end if;
  if was = 'removed' then
    raise exception 'community: an admin removed you from this club. Ask them to let you back in' using errcode = '42501';
  end if;
  if not c.is_open and was is distinct from 'requested' and (select count(*) from public.community_members m where m.player_id = me and m.status = 'requested') >= 20 then
    raise exception 'community: you already have 20 requests waiting' using errcode = 'P0001';
  end if;
  insert into public.community_members as m (community_id, player_id, level, status, request_note)
  select c.id, me, coalesce(public.buddy_level(p.self_level), 'beginner'), case when c.is_open then 'active' else 'requested' end, nullif(btrim(coalesce(p_note, '')), '')
    from public.profiles p where p.id = me
  on conflict (community_id, player_id) do update set status = excluded.status, role = 'member', request_note = excluded.request_note, joined_at = now(), answered_at = null;
  return case when c.is_open then 'joined' else 'requested' end;
end $$;

-- As before for an open club; a private club gets a request instead.
create or replace function public.join_community(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  club uuid;
begin
  perform public.community_check_caller();
  select c.id into club from public.communities c where c.join_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if club is null then
    raise exception 'community: no club has that code. Check it with your club''s admin' using errcode = 'P0002';
  end if;
  perform public.ask_to_join(club);
  return club;
end $$;

create or replace function public.cancel_join_request(p_community uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.community_members m where m.community_id = p_community and m.player_id = auth.uid() and m.status = 'requested'
$$;

-- Admin: 'accept', 'decline', or 'undo' an answer given in the last 10 minutes.
create or replace function public.answer_join_request(p_community uuid, p_player uuid, p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_club(p_community);
  if p_answer is null or p_answer not in ('accept', 'decline', 'undo') then raise exception 'community: that change is not possible' using errcode = '22023'; end if;
  if p_answer = 'undo' then
    if exists (select 1 from public.community_members m where m.community_id = p_community and m.player_id = p_player and m.status = 'active' and m.role = 'member' and m.answered_at > now() - interval '10 minutes') then
      perform public.leave_play_days(p_community, p_player);
    end if;
    update public.community_members m set status = 'requested', answered_at = null
     where m.community_id = p_community and m.player_id = p_player and m.status in ('active', 'declined') and m.role = 'member' and m.answered_at > now() - interval '10 minutes';
  else
    update public.community_members m set status = case p_answer when 'accept' then 'active' else 'declined' end, answered_at = now(), joined_at = now()
     where m.community_id = p_community and m.player_id = p_player and m.status = 'requested';
  end if;
  if not found then raise exception 'community: that request was already answered' using errcode = 'P0001'; end if;
end $$;

-- ── Looking after a club ─────────────────────────────────────────────────
create or replace function public.edit_club(p_community uuid, p_name text, p_place text, p_about text, p_cover text, p_photo_path text, p_open boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_club(p_community);
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 or char_length(coalesce(p_place, '')) > 80 or char_length(coalesce(p_about, '')) > 300 then
    raise exception 'community: give the club a name of up to 80 characters, and keep the rest short' using errcode = '22023';
  end if;
  update public.communities c set name = btrim(p_name), home_court = nullif(btrim(coalesce(p_place, '')), ''), about = nullif(btrim(coalesce(p_about, '')), ''),
         cover = coalesce(p_cover, c.cover), photo_path = p_photo_path, is_open = coalesce(p_open, c.is_open) where c.id = p_community;
  -- An open club has nobody waiting.
  if p_open then
    update public.community_members m set status = 'active', joined_at = now(), answered_at = null where m.community_id = p_community and m.status = 'requested';
    perform public.add_to_event(e.community_session_id, e.player_id) from public.event_people e join public.community_sessions d on d.id = e.community_session_id
      where d.community_id = p_community and d.status <> 'closed' and e.status = 'asked';
  end if;
end $$;

create or replace function public.hand_over_club(p_community uuid, p_player uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_club(p_community, true);
  if not public.is_community_member(p_community, p_player, true) then
    raise exception 'community: make that person an admin first' using errcode = '22023';
  end if;
  update public.communities c set created_by = p_player where c.id = p_community;
end $$;

-- Its events and queues go too. Games already in people's Sessions stay.
create or replace function public.delete_club(p_community uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_club(p_community, true);
  delete from public.communities c where c.id = p_community;
end $$;

-- As before, and also: the creator hands the club over first.
create or replace function public.leave_community(p_community uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
begin
  perform 1 from public.communities c where c.id = p_community for update;
  if not public.is_community_member(p_community, me) then
    raise exception 'community: you are not in this club' using errcode = '42501';
  end if;
  if not exists (select 1 from public.community_members m where m.community_id = p_community and m.status = 'active' and m.player_id <> me) then
    delete from public.communities c where c.id = p_community;
    return;
  end if;
  if public.is_club_creator(p_community, me) then
    raise exception 'community: hand the club to an admin before you leave' using errcode = 'P0001';
  end if;
  perform public.leave_play_days(p_community, me);
  update public.community_members m set status = 'left', role = 'member' where m.community_id = p_community and m.player_id = me;
end $$;

-- As before, and also: only the creator changes who is an admin, and admins look after members only.
create or replace function public.set_community_member(p_community uuid, p_player uuid, p_role text default null, p_level text default null, p_status text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.lock_club(p_community);
  boss boolean := public.is_club_creator(p_community, me);
  m public.community_members;
begin
  select * into m from public.community_members x where x.community_id = p_community and x.player_id = p_player;
  if not found or m.status not in ('active', 'removed') then
    raise exception 'community: that player is not in this club' using errcode = 'P0002';
  end if;
  if coalesce(p_role, m.role) not in ('member', 'organizer') or coalesce(p_level, m.level) not in ('beginner', 'novice', 'intermediate', 'advanced')
     or coalesce(p_status, m.status) not in ('active', 'removed') then
    raise exception 'community: that change is not possible' using errcode = '22023';
  end if;
  if p_player = me and (p_role = 'member' or p_status = 'removed') then
    raise exception 'community: %', case when boss then 'hand the club to an admin first' else 'leave the club instead' end using errcode = 'P0001';
  end if;
  if not boss and ((p_role is not null and p_role <> m.role) or (p_status = 'removed' and m.role = 'organizer')) then
    raise exception 'community: only the club''s creator can change admins' using errcode = '42501';
  end if;
  if p_status = 'removed' and m.status = 'active' then perform public.leave_play_days(p_community, p_player); end if;
  update public.community_members x set level = coalesce(p_level, x.level), level_checked_at = case when p_level is null then x.level_checked_at else clock_timestamp() end, status = coalesce(p_status, x.status),
         role = case when p_status = 'removed' then 'member' else coalesce(p_role, x.role) end
   where x.community_id = p_community and x.player_id = p_player;
end $$;

-- ── Events ───────────────────────────────────────────────────────────────
-- Fills free spots from the waitlist, first come first served.
create or replace function public.fill_event(p_day uuid) returns void
language sql security definer set search_path = '' as $$
  update public.event_people e set status = 'going', status_at = clock_timestamp()
   where e.community_session_id = p_day and e.player_id in (
     select w.player_id from public.event_people w where w.community_session_id = p_day and w.status = 'waitlist' order by w.status_at, w.player_id
     limit (select case when d.player_limit is null then null else greatest(0, d.player_limit - (select count(*) from public.event_people g where g.community_session_id = p_day and g.status = 'going')) end
              from public.community_sessions d where d.id = p_day))
$$;
-- However a spot becomes free (cancelled, removed, account deleted), the next person gets it.
create or replace function public.event_spot_freed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'going' and exists (select 1 from public.community_sessions d where d.id = old.community_session_id and d.status <> 'closed') then
    perform public.fill_event(old.community_session_id);
  end if;
  return null;
end $$;
drop trigger if exists event_spot_freed on public.event_people;
create trigger event_spot_freed after delete or update of status on public.event_people for each row execute function public.event_spot_freed();

-- Going when there is room, otherwise last on the waitlist. The event is already locked.
create or replace function public.add_to_event(p_day uuid, p_player uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  now_ text;
begin
  select e.status into now_ from public.event_people e where e.community_session_id = p_day and e.player_id = p_player;
  if now_ in ('going', 'waitlist') then return now_; end if;
  select case when d.player_limit is not null and (exists (select 1 from public.event_people w where w.community_session_id = p_day and w.status = 'waitlist')
           or (select count(*) from public.event_people g where g.community_session_id = p_day and g.status = 'going') >= d.player_limit) then 'waitlist' else 'going' end
    into now_ from public.community_sessions d where d.id = p_day;
  insert into public.event_people (community_session_id, player_id, status) values (p_day, p_player, now_)
  on conflict (community_session_id, player_id) do update set status = excluded.status, status_at = excluded.status_at;
  return now_;
end $$;

-- Creates an event (p_day empty) or changes one. p_queuemasters empty = leave them as they are.
create or replace function public.save_event(p_community uuid, p_day uuid, p_name text, p_starts_at timestamptz, p_ends_at timestamptz, p_play_on date,
  p_place text, p_courts smallint, p_limit smallint, p_queuemasters uuid[] default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid;
  d public.community_sessions;
  id_ uuid := p_day;
begin
  if p_day is null then me := public.lock_club(p_community); else d := public.lock_event(p_day); me := auth.uid(); end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 or char_length(coalesce(p_place, '')) > 80 then
    raise exception 'community: give the event a name of up to 60 characters' using errcode = '22023';
  end if;
  if p_starts_at is null or (p_starts_at is distinct from d.starts_at and p_starts_at not between now() - interval '1 day' and now() + interval '180 days') then
    raise exception 'community: pick a day from today up to 180 days ahead' using errcode = '22023';
  end if;
  if p_ends_at <= p_starts_at or p_ends_at > p_starts_at + interval '24 hours' then
    raise exception 'community: pick an end time after the start' using errcode = '22023';
  end if;
  if p_courts is null or p_courts not between 1 and 20 or p_limit not between 2 and 200 then
    raise exception 'community: an event has 1 to 20 courts and up to 200 players' using errcode = '22023';
  end if;
  if p_day is null then
    if (select count(*) from public.community_sessions x where x.community_id = p_community and x.status <> 'closed') >= 20 then
      raise exception 'community: finish or cancel an earlier event first' using errcode = 'P0001';
    end if;
    insert into public.community_sessions (community_id, name, starts_at, ends_at, play_on, place, court_count, player_limit, created_by)
    values (p_community, btrim(p_name), p_starts_at, p_ends_at, p_play_on, nullif(btrim(coalesce(p_place, '')), ''), p_courts, p_limit, me) returning id into id_;
    perform public.add_to_event(id_, me);
  else
    if p_limit < (select count(*) from public.event_people e where e.community_session_id = p_day and e.status = 'going') then
      raise exception 'community: more people than that are already going' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.pairings g where g.community_session_id = p_day and g.status in ('called', 'playing') and g.court_no > p_courts) then
      raise exception 'community: a game is still on a court you are taking away' using errcode = 'P0001';
    end if;
    update public.community_sessions x set name = btrim(p_name), starts_at = p_starts_at, ends_at = p_ends_at, play_on = p_play_on, place = nullif(btrim(coalesce(p_place, '')), ''),
           court_count = p_courts, player_limit = p_limit where x.id = p_day;
    perform public.fill_event(p_day);
  end if;
  if p_queuemasters is not null then perform public.set_event_queuemasters(id_, p_queuemasters); end if;
  return id_;
end $$;

create or replace function public.set_event_queuemasters(p_day uuid, p_players uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_event(p_day);
  wanted uuid[] := coalesce(p_players, '{}');
  same boolean := not exists (select 1 from unnest(wanted) p where p not in (select x.player_id from public.event_queuemasters x where x.community_session_id = p_day))
              and not exists (select 1 from public.event_queuemasters x where x.community_session_id = p_day and x.player_id <> all (wanted));
begin
  if same then return; end if;
  if not public.can_pick_queuemasters(p_day, auth.uid()) then
    raise exception 'community: only the person who created this event picks its queuemasters' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(wanted) p where not public.is_community_member(d.community_id, p)) then
    raise exception 'community: a queuemaster must be a member of the club' using errcode = '22023';
  end if;
  delete from public.event_queuemasters x where x.community_session_id = p_day and x.player_id <> all (wanted);
  insert into public.event_queuemasters (community_session_id, player_id) select distinct p_day, p from unnest(wanted) p on conflict do nothing;
end $$;
-- Kept for the version of the app that names one queuemaster.
create or replace function public.set_queuemaster(p_day uuid, p_player uuid) returns void
language sql security definer set search_path = '' as $$
  select public.set_event_queuemasters(p_day, array_remove(array[p_player], null))
$$;

-- Before anything was played. Afterwards the event is ended instead, so its games stay.
create or replace function public.cancel_event(p_day uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_event(p_day);
  if exists (select 1 from public.pairings g where g.community_session_id = p_day and g.status in ('called', 'playing', 'reported', 'confirmed')) then
    raise exception 'community: games were already played, so end the event instead' using errcode = 'P0001';
  end if;
  delete from public.community_sessions d where d.id = p_day;
end $$;

-- Turns the guest link on (gives its code) or off (the old link stops working).
create or replace function public.set_event_link(p_day uuid, p_on boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_event(p_day);
  code text := case when p_on then coalesce(d.guest_code, replace(gen_random_uuid()::text, '-', '')) end;
begin
  update public.community_sessions x set guest_code = code where x.id = p_day;
  return code;
end $$;

create or replace function public.invite_to_event(p_day uuid, p_players uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_event(p_day);
begin
  insert into public.event_people (community_session_id, player_id, status)
  select distinct p_day, p, 'invited' from unnest(p_players) p where public.is_community_member(d.community_id, p) on conflict do nothing;
end $$;

-- "I'm going". Members are in, or on the waitlist when it is full. With the guest link, others come right away
-- to an open club's event, and ask an admin at a private club's.
create or replace function public.go_to_event(p_day uuid, p_code text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  d public.community_sessions;
begin
  select * into d from public.community_sessions x where x.id = p_day for update;
  if found and d.status = 'closed' then raise exception 'community: this event is finished' using errcode = 'P0001'; end if;
  if public.can_see_event(p_day, me) then return public.add_to_event(p_day, me); end if;
  if d.id is null or d.guest_code is null or d.guest_code is distinct from p_code then
    raise exception 'community: this event needs its guest link, or join the club first' using errcode = '42501';
  end if;
  if exists (select 1 from public.community_members m where m.community_id = d.community_id and m.player_id = me and m.status = 'removed') then
    raise exception 'community: an admin removed you from this club. Ask them to let you back in' using errcode = '42501';
  end if;
  if (select c.is_open from public.communities c where c.id = d.community_id) then return public.add_to_event(p_day, me); end if;
  insert into public.event_people (community_session_id, player_id, status) values (p_day, me, 'asked')
  on conflict (community_session_id, player_id) do update set status = 'asked', status_at = excluded.status_at, answered_at = null;
  return 'asked';
end $$;

-- Yourself, or anyone when you are an admin: no longer coming, off the waitlist, or an invite or request taken back.
create or replace function public.leave_event(p_day uuid, p_player uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  who uuid := coalesce(p_player, me);
begin
  if who = me then perform 1 from public.community_sessions d where d.id = p_day for update; else perform public.lock_event(p_day); end if;
  if exists (select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
             where g.community_session_id = p_day and pp.player_id = who and g.status in ('called', 'playing')) then
    raise exception 'community: finish the game on court first' using errcode = 'P0001';
  end if;
  if public.in_live_round_robin(p_day, who) then raise exception 'community: leave the round robin first' using errcode = 'P0001'; end if;
  update public.queue_entries q set status = 'left' where q.community_session_id = p_day and q.player_id = who and q.status in ('waiting', 'held');
  delete from public.event_people e where e.community_session_id = p_day and e.player_id = who;
end $$;

-- Admin: 'accept' or 'decline' someone from outside the club, or 'undo' an answer given in the last 10 minutes.
create or replace function public.answer_event_request(p_day uuid, p_player uuid, p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  e public.event_people;
begin
  perform public.lock_event(p_day);
  select * into e from public.event_people x where x.community_session_id = p_day and x.player_id = p_player;
  if p_answer = 'undo' and e.answered_at > now() - interval '10 minutes' and e.checked_in_at is null then
    update public.event_people x set status = 'asked', answered_at = null where x.community_session_id = p_day and x.player_id = p_player;
  elsif p_answer in ('accept', 'decline') and e.status = 'asked' then
    if p_answer = 'accept' then perform public.add_to_event(p_day, p_player);
    else update public.event_people x set status = 'declined' where x.community_session_id = p_day and x.player_id = p_player; end if;
    update public.event_people x set answered_at = now() where x.community_session_id = p_day and x.player_id = p_player;
  else
    raise exception 'community: that request was already answered' using errcode = 'P0001';
  end if;
end $$;

-- As before, and also: out of the club's coming events and no longer their queuemaster.
create or replace function public.leave_play_days(p_community uuid, p_player uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.community_sessions d where d.community_id = p_community and d.status <> 'closed' order by d.id for update;
  if exists (select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id join public.community_sessions d on d.id = g.community_session_id
             where d.community_id = p_community and pp.player_id = p_player and g.status in ('called', 'playing')) then
    raise exception 'community: finish the game on court first' using errcode = 'P0001';
  end if;
  update public.pairings g set status = 'void', finished_at = now() from public.community_sessions d
   where d.id = g.community_session_id and d.community_id = p_community and g.status = 'scheduled'
     and exists (select 1 from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = p_player);
  delete from public.competition_entries e using public.competitions c
   where c.id = e.competition_id and c.community_id = p_community and c.status = 'signup' and e.player_id = p_player;
  update public.competition_entries e set status = 'withdrawn' from public.competitions c
   where c.id = e.competition_id and c.community_id = p_community and c.status = 'live' and e.player_id = p_player;
  update public.queue_entries q set status = 'left' from public.community_sessions d
   where d.id = q.community_session_id and d.community_id = p_community and q.player_id = p_player and q.status in ('waiting', 'held');
  delete from public.event_queuemasters x using public.community_sessions d
   where d.id = x.community_session_id and d.community_id = p_community and d.status <> 'closed' and x.player_id = p_player;
  delete from public.event_people e using public.community_sessions d
   where d.id = e.community_session_id and d.community_id = p_community and d.status <> 'closed' and e.player_id = p_player;
end $$;

-- ── The queue ────────────────────────────────────────────────────────────
-- Puts someone at the end of the line. The event is already locked.
create or replace function public.enter_queue(p_day uuid, p_player uuid, p_track text, p_format text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
begin
  if public.in_live_round_robin(p_day, p_player) then
    raise exception 'community: games in a round robin come from its schedule' using errcode = 'P0001';
  end if;
  if p_track is null or p_track not in ('practice', 'competition') or p_format is null or p_format not in ('singles', 'doubles') then
    raise exception 'community: pick practice or competition, and singles or doubles' using errcode = '22023';
  end if;
  if exists (select 1 from public.queue_entries q where q.community_session_id = p_day and q.player_id = p_player and q.status <> 'left') then
    raise exception 'community: already in the queue' using errcode = 'P0001';
  end if;
  insert into public.queue_entries (community_session_id, player_id, track, play_format, position)
  select p_day, p_player, p_track, p_format, coalesce(max(q.position), 0) + 1 from public.queue_entries q where q.community_session_id = p_day
  returning id into new_id;
  return new_id;
end $$;

-- Checking in and getting in line. Queuemasters can play too. A member who had not answered yet is now going, if there is room.
create or replace function public.join_queue(p_day uuid, p_track text, p_format text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  d public.community_sessions := public.lock_play_day(p_day, false);
begin
  if d.status <> 'open' then raise exception 'community: check-in is not open' using errcode = 'P0001'; end if;
  if public.add_to_event(p_day, me) <> 'going' then
    raise exception 'community: this event is full. You move up from the waitlist when someone cancels' using errcode = 'P0001';
  end if;
  update public.event_people e set checked_in_at = coalesce(e.checked_in_at, now()) where e.community_session_id = p_day and e.player_id = me;
  return public.enter_queue(p_day, me, p_track, p_format);
end $$;

-- Whoever runs the queue: put someone back in line. Only people who checked in themselves.
create or replace function public.add_to_queue(p_day uuid, p_player uuid, p_track text, p_format text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_play_day(p_day, true);
begin
  if d.status <> 'open' then raise exception 'community: check-in is not open' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.event_people e where e.community_session_id = p_day and e.player_id = p_player and e.status = 'going' and e.checked_in_at is not null) then
    raise exception 'community: they have to check in on their phone first' using errcode = 'P0001';
  end if;
  return public.enter_queue(p_day, p_player, p_track, p_format);
end $$;

-- Yourself, or anyone when you run the queue: what they are waiting for.
create or replace function public.set_queue_kind(p_entry uuid, p_track text, p_format text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  q public.queue_entries;
begin
  select * into q from public.queue_entries x where x.id = p_entry;
  if not found then raise exception 'community: that place in the queue is gone' using errcode = 'P0002'; end if;
  perform public.lock_play_day(q.community_session_id, q.player_id <> me);
  if p_track is null or p_track not in ('practice', 'competition') or p_format is null or p_format not in ('singles', 'doubles') then
    raise exception 'community: pick practice or competition, and singles or doubles' using errcode = '22023';
  end if;
  update public.queue_entries x set track = p_track, play_format = p_format where x.id = p_entry and x.status in ('waiting', 'held');
  if not found then raise exception 'community: that player is in a game or already left' using errcode = 'P0001'; end if;
end $$;

-- ── Games on court ───────────────────────────────────────────────────────
-- As before; with p_format, whoever runs the queue decides on singles or doubles. Practice and competition never mix.
drop function if exists public.call_pairing(uuid, smallint, uuid[], uuid[]);
create or replace function public.call_pairing(p_day uuid, p_court smallint, p_side_a uuid[], p_side_b uuid[], p_format text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_play_day(p_day, true);
  everyone uuid[] := coalesce(p_side_a, '{}') || coalesce(p_side_b, '{}');
  tracks text[];
  formats text[];
  found_ integer;
  new_id uuid;
begin
  if d.status <> 'open' then raise exception 'community: this event is not open' using errcode = 'P0001'; end if;
  if p_court is null or p_court not between 1 and d.court_count then
    raise exception 'community: pick one of the courts' using errcode = '22023';
  end if;
  if exists (select 1 from public.pairings g where g.community_session_id = p_day and g.court_no = p_court and g.status in ('called', 'playing')) then
    raise exception 'community: there is already a game on that court' using errcode = 'P0001';
  end if;
  select count(*), array_agg(distinct q.track), array_agg(distinct coalesce(p_format, q.play_format)) into found_, tracks, formats
    from public.queue_entries q where q.community_session_id = p_day and q.status = 'waiting' and q.player_id = any (everyone);
  if found_ = 0 or found_ <> cardinality(everyone) then
    raise exception 'community: someone in that game is no longer waiting. Try again' using errcode = 'P0001';
  end if;
  if cardinality(tracks) <> 1 or cardinality(formats) <> 1 then
    raise exception 'community: these players did not pick the same kind of game' using errcode = '22023';
  end if;
  if formats[1] not in ('singles', 'doubles') or cardinality(p_side_a) <> cardinality(p_side_b) or cardinality(p_side_a) <> (case formats[1] when 'singles' then 1 else 2 end) then
    raise exception 'community: singles needs 2 players and doubles needs 4' using errcode = '22023';
  end if;
  insert into public.pairings (community_session_id, court_no, track, play_format, called_by, competition_id)
  values (p_day, p_court, tracks[1], formats[1], auth.uid(), case when tracks[1] = 'competition' then
    (select c.id from public.competitions c where c.community_session_id = p_day and c.kind = 'leveling' and c.status = 'live') end) returning id into new_id;
  insert into public.pairing_players (pairing_id, player_id, side, community_id, level)
  select new_id, p, case when p = any (p_side_a) then 'a' else 'b' end, d.community_id, public.event_level(d.community_id, p) from unnest(everyone) p;
  update public.queue_entries q set status = 'called' where q.community_session_id = p_day and q.status = 'waiting' and q.player_id = any (everyone);
  return new_id;
end $$;

-- Finds a called or running queue game for whoever runs the queue.
create or replace function public.lock_live_pairing(p_pairing uuid) returns public.pairings
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings := public.lock_pairing(p_pairing);
begin
  if not public.can_run_play_day(g.community_session_id, auth.uid()) then
    raise exception 'community: only an admin or a queuemaster can do that' using errcode = '42501';
  end if;
  if g.status not in ('called', 'playing') then raise exception 'community: that game is already over' using errcode = 'P0001'; end if;
  return g;
end $$;

-- As before; the player coming in may have asked for the other format, because the queuemaster decides.
create or replace function public.swap_pairing_player(p_pairing uuid, p_out uuid, p_in uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings := public.lock_live_pairing(p_pairing);
  side_out text;
  side_in text;
begin
  if g.round_no is not null then
    raise exception 'community: put this game back in the schedule first, then change it there' using errcode = 'P0001';
  end if;
  select pp.side into side_out from public.pairing_players pp where pp.pairing_id = p_pairing and pp.player_id = p_out;
  select pp.side into side_in from public.pairing_players pp where pp.pairing_id = p_pairing and pp.player_id = p_in;
  if side_out is null then raise exception 'community: that player is not in this game' using errcode = '22023'; end if;
  if side_in is not null then
    update public.pairing_players pp set side = case pp.player_id when p_out then side_in else side_out end
     where pp.pairing_id = p_pairing and pp.player_id in (p_out, p_in);
    return;
  end if;
  perform public.bring_into_game(g, p_in, side_out);
  perform public.send_back_to_line(g, p_out);
end $$;

create or replace function public.bring_into_game(g public.pairings, p_player uuid, p_side text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.queue_entries q set status = g.status where q.community_session_id = g.community_session_id and q.player_id = p_player
    and q.status in ('waiting', 'held') and q.track = g.track;
  if not found then
    raise exception 'community: pick someone in line for %', g.track using errcode = '22023';
  end if;
  insert into public.pairing_players (pairing_id, player_id, side, community_id, level)
  select g.id, p_player, p_side, d.community_id, public.event_level(d.community_id, p_player) from public.community_sessions d where d.id = g.community_session_id;
end $$;

create or replace function public.send_back_to_line(g public.pairings, p_player uuid) returns void
language sql security definer set search_path = '' as $$
  update public.queue_entries q set status = 'waiting' where q.community_session_id = g.community_session_id and q.player_id = p_player and q.status in ('called', 'playing');
  delete from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = p_player
$$;

-- Whoever runs the queue: make a called or running game singles or doubles. p_players are the two who come in
-- (doubles; first one joins side a) or go back to their place in line (singles; one from each side).
create or replace function public.set_pairing_format(p_pairing uuid, p_format text, p_players uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings := public.lock_live_pairing(p_pairing);
begin
  if g.round_no is not null then raise exception 'community: a round robin keeps its format' using errcode = 'P0001'; end if;
  if p_format is null or p_format not in ('singles', 'doubles') or p_format = g.play_format or coalesce(cardinality(p_players), 0) <> 2 or p_players[1] = p_players[2] then
    raise exception 'community: that change is not possible' using errcode = '22023';
  end if;
  if p_format = 'doubles' then
    if exists (select 1 from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = any (p_players)) then
      raise exception 'community: pick two people who are in line' using errcode = '22023';
    end if;
    perform public.bring_into_game(g, p_players[1], 'a');
    perform public.bring_into_game(g, p_players[2], 'b');
  else
    if (select count(distinct pp.side) from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = any (p_players)) <> 2 then
      raise exception 'community: one player from each side goes back in line' using errcode = '22023';
    end if;
    perform public.send_back_to_line(g, p_players[1]);
    perform public.send_back_to_line(g, p_players[2]);
  end if;
  update public.pairings x set play_format = p_format where x.id = g.id;
end $$;

create or replace function public.move_pairing(p_pairing uuid, p_court smallint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings := public.lock_live_pairing(p_pairing);
begin
  if p_court is null or p_court < 1 or p_court > (select d.court_count from public.community_sessions d where d.id = g.community_session_id) then
    raise exception 'community: pick one of the courts' using errcode = '22023';
  end if;
  if exists (select 1 from public.pairings x where x.community_session_id = g.community_session_id and x.court_no = p_court and x.id <> g.id and x.status in ('called', 'playing')) then
    raise exception 'community: there is already a game on that court' using errcode = 'P0001';
  end if;
  update public.pairings x set court_no = p_court where x.id = g.id;
end $$;

-- As before; when someone who runs the queue calls off their own game, they keep their place like everyone else.
create or replace function public.call_off_pairing(p_pairing uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  g public.pairings := public.lock_pairing(p_pairing);
  runs boolean := public.can_run_play_day(g.community_session_id, me);
  closed boolean := exists (select 1 from public.community_sessions d where d.id = g.community_session_id and d.status = 'closed');
begin
  if g.status not in ('called', 'playing') or (g.status = 'playing' and not runs) then
    raise exception 'community: that game can no longer be called off' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.competitions c where c.id = g.competition_id and c.kind = 'round_robin' and c.status = 'live') and not closed then
    update public.pairings x set status = 'scheduled', court_no = null, started_at = null where x.id = p_pairing;
    return;
  end if;
  update public.pairings x set status = 'void', finished_at = now() where x.id = p_pairing;
  update public.queue_entries q set status = case when closed then 'left' else 'waiting' end,
         position = case when not runs and q.player_id = me then (select max(y.position) + 1 from public.queue_entries y where y.community_session_id = g.community_session_id) else q.position end
   where q.community_session_id = g.community_session_id and q.status in ('called', 'playing')
     and q.player_id in (select pp.player_id from public.pairing_players pp where pp.pairing_id = p_pairing);
end $$;

-- As before; queuemasters can sign up too, guests of the event cannot.
create or replace function public.join_competition(p_competition uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.competitions := public.lock_competition(p_competition, false);
begin
  if not public.is_community_member(c.community_id, me) then
    raise exception 'community: round robins are for members of the club' using errcode = '42501';
  end if;
  if c.kind <> 'round_robin' or c.status <> 'signup' then
    raise exception 'community: sign-up for this competition is over' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.competition_entries e join public.competitions x on x.id = e.competition_id
             where x.community_session_id = c.community_session_id and x.status <> 'finished' and x.id <> c.id and e.player_id = me and e.status = 'active') then
    raise exception 'community: you are already in another round robin that day' using errcode = 'P0001';
  end if;
  if (select count(*) from public.competition_entries e where e.competition_id = c.id) >= 24 then
    raise exception 'community: this round robin is full (24 players)' using errcode = 'P0001';
  end if;
  insert into public.competition_entries (competition_id, player_id) values (c.id, me) on conflict do nothing;
end $$;

-- As before; an event's own name is in the title.
create or replace function public.save_pairing_sessions(p_pairing uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  new_id uuid;
begin
  for r in
    select g.*, pp.player_id, pp.side, d.play_on, d.name as event, c.name as club, comp.kind as comp_kind, comp.name as comp_name,
           case pp.side when 'a' then g.score_a else g.score_b end as own, case pp.side when 'a' then g.score_b else g.score_a end as other
    from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
    join public.community_sessions d on d.id = g.community_session_id join public.communities c on c.id = d.community_id
    left join public.competitions comp on comp.id = g.competition_id
    where g.id = p_pairing and g.status = 'confirmed'
  loop
    continue when exists (select 1 from public.sessions s where s.pairing_id = p_pairing and s.owner_id = r.player_id);
    insert into public.sessions (owner_id, title, session_date, session_context, play_format, performance_scope, review_mode,
                                 match_result, match_score, actual_start_at, actual_end_at, pairing_id)
    values (r.player_id, left(case r.comp_kind when 'round_robin' then btrim(r.comp_name) || ' at ' when 'leveling' then 'Leveling game at ' else coalesce(btrim(r.event), 'Open play') || ' at ' end || r.club, 120), r.play_on,
            case when r.comp_kind = 'round_robin' then 'tournament' when r.comp_kind = 'leveling' then 'leveling_game' when r.track = 'practice' then 'practice' else 'casual_match' end,
            r.play_format, 'individual', 'self', case when r.own > r.other then 'win' when r.own < r.other then 'loss' end,
            r.own || '-' || r.other, r.started_at, r.finished_at, p_pairing)
    returning id into new_id;
    insert into public.session_participants (session_id, role, display_name)
    select new_id, case when pp.side = r.side then 'partner' else 'opponent' end, p.display_name
    from public.pairing_players pp join public.profiles p on p.id = pp.player_id
    where pp.pairing_id = p_pairing and pp.player_id <> r.player_id;
  end loop;
end $$;

-- ── What the app shows ───────────────────────────────────────────────────
-- One club. Outsiders see its front page; members also its creator, their level and, for admins, the code.
create or replace function public.club(p_community uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  out jsonb;
begin
  select jsonb_build_object('id', c.id, 'name', c.name, 'home_court', c.home_court, 'about', c.about, 'cover', c.cover, 'photo_path', c.photo_path, 'is_open', c.is_open,
      'members', (select count(*) from public.community_members n where n.community_id = c.id and n.status = 'active'),
      'mine', case when m.status = 'active' then case when c.created_by = me then 'creator' when m.role = 'organizer' then 'admin' else 'member' end
                   when m.status = 'requested' then 'requested' end,
      'level', case when m.status = 'active' then m.level end, 'creator_id', case when m.status = 'active' then c.created_by end,
      'join_code', case when m.status = 'active' and m.role = 'organizer' then c.join_code end,
      'requests', case when m.status = 'active' and m.role = 'organizer' then public.club_requests_count(c.id) else 0 end)
    into out from public.communities c left join public.community_members m on m.community_id = c.id and m.player_id = me where c.id = p_community;
  if out is null then raise exception 'community: that club is gone' using errcode = 'P0002'; end if;
  return out;
end $$;

-- Coming events of one club, or (no club) of all your clubs plus the ones you are coming to as a guest.
create or replace function public.club_events(p_community uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'community_id', d.community_id, 'club', c.name, 'cover', c.cover, 'photo_path', c.photo_path,
      'name', d.name, 'place', d.place, 'starts_at', d.starts_at, 'ends_at', d.ends_at, 'court_count', d.court_count, 'player_limit', d.player_limit, 'status', d.status,
      'my_status', mine.status, 'checked_in', mine.checked_in_at is not null,
      'waitlist_place', case when mine.status = 'waitlist' then (select count(*) from public.event_people w where w.community_session_id = d.id and w.status = 'waitlist' and (w.status_at, w.player_id) <= (mine.status_at, mine.player_id)) end,
      'is_queuemaster', exists (select 1 from public.event_queuemasters x where x.community_session_id = d.id and x.player_id = auth.uid()),
      'going', (select count(*) from public.event_people g where g.community_session_id = d.id and g.status = 'going'),
      'waiting', (select count(*) from public.event_people g where g.community_session_id = d.id and g.status = 'waitlist'),
      -- Faces and names are for people who can open the event.
      'faces', case when public.can_see_event(d.id, auth.uid()) then coalesce((select jsonb_agg(jsonb_build_object('player_id', f.player_id, 'name', f.display_name)) from
        (select g.player_id, p.display_name from public.event_people g join public.profiles p on p.id = g.player_id where g.community_session_id = d.id and g.status = 'going' order by g.status_at limit 5) f), '[]'::jsonb) else '[]'::jsonb end)
    order by d.starts_at, d.id), '[]'::jsonb)
  from public.community_sessions d join public.communities c on c.id = d.community_id
  left join public.event_people mine on mine.community_session_id = d.id and mine.player_id = auth.uid()
  where auth.uid() is not null and d.status <> 'closed' and (p_community is null or d.community_id = p_community)
    and (public.is_community_member(d.community_id, auth.uid()) or coalesce(mine.status in ('going', 'waitlist', 'asked'), false) or (p_community is not null and c.is_open))
$$;

-- Someone who cannot open the event yet: what it is, and whether the link lets them come.
create or replace function public.event_preview(p_day uuid, p_code text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  out jsonb;
begin
  select jsonb_build_object('id', d.id, 'community_id', c.id, 'club', c.name, 'cover', c.cover, 'photo_path', c.photo_path, 'is_open', c.is_open,
      'name', d.name, 'place', d.place, 'starts_at', d.starts_at, 'ends_at', d.ends_at, 'status', d.status, 'player_limit', d.player_limit,
      'going', (select count(*) from public.event_people g where g.community_session_id = d.id and g.status = 'going'),
      'my_status', mine.status, 'link_ok', coalesce(d.guest_code = p_code, false))
    into out from public.community_sessions d join public.communities c on c.id = d.community_id
    left join public.event_people mine on mine.community_session_id = d.id and mine.player_id = me
   where d.id = p_day and (d.guest_code = p_code or mine.status = 'asked' or c.is_open);
  if out is null then
    raise exception 'community: this event needs its guest link, or join the club first' using errcode = '42501';
  end if;
  return out;
end $$;

-- Admins: everyone waiting for an answer, oldest first. event_id is empty for people who want to join the club.
create or replace function public.club_requests(p_community uuid)
returns table (player_id uuid, display_name text, level text, note text, event_id uuid, event_name text, starts_at timestamptz, asked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_community_member(p_community, auth.uid(), true) then
    raise exception 'community: only the club''s creator and admins can do that' using errcode = '42501';
  end if;
  return query
  select r.* from (
    select m.player_id, p.display_name, m.level, m.request_note, null::uuid, null::text, null::timestamptz, m.joined_at
    from public.community_members m join public.profiles p on p.id = m.player_id where m.community_id = p_community and m.status = 'requested'
    union all
    select e.player_id, p.display_name, public.event_level(p_community, e.player_id), null, d.id, d.name, d.starts_at, e.status_at
    from public.event_people e join public.community_sessions d on d.id = e.community_session_id join public.profiles p on p.id = e.player_id
    where d.community_id = p_community and d.status <> 'closed' and e.status = 'asked') r
  order by 8 limit 200;
end $$;

-- As before, and also: invites to answer, and requests in clubs you look after.
create or replace function public.community_waiting() returns integer
language sql stable security definer set search_path = '' as $$
  select ((select count(*) from public.pairings g
    join public.pairing_players pp on pp.pairing_id = g.id and pp.player_id = auth.uid()
    where public.can_see_event(g.community_session_id, auth.uid())
      and (g.status = 'called' or (g.status = 'reported' and g.reported_side is distinct from pp.side)))
  + (select count(*) from public.event_people e join public.community_sessions d on d.id = e.community_session_id
      where e.player_id = auth.uid() and e.status = 'invited' and d.status <> 'closed')
  + (select coalesce(sum(public.club_requests_count(m.community_id)), 0) from public.community_members m
      where m.player_id = auth.uid() and m.status = 'active' and m.role = 'organizer'))::integer
$$;

-- As before, with the queuemasters from their own table.
create or replace function public.my_communities() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'community: sign in first' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'home_court', c.home_court, 'role', m.role, 'level', m.level,
    'join_code', case when m.role = 'organizer' then c.join_code end,
    'members', (select count(*) from public.community_members x where x.community_id = c.id and x.status = 'active'),
    'days', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'starts_at', d.starts_at, 'court_count', d.court_count, 'status', d.status,
        'is_queuemaster', exists (select 1 from public.event_queuemasters x where x.community_session_id = d.id and x.player_id = me),
        'competitions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'name', x.name, 'play_format', x.play_format, 'status', x.status,
        'players', (select count(*) from public.competition_entries e where e.competition_id = x.id and e.status = 'active'),
        'joined', exists (select 1 from public.competition_entries e where e.competition_id = x.id and e.player_id = me and e.status = 'active'))
        order by x.created_at) from public.competitions x where x.community_session_id = d.id), '[]'::jsonb),
        'checked_in', (select count(*) from public.queue_entries q where q.community_session_id = d.id and q.status <> 'left'),
        'my_status', (select q.status from public.queue_entries q where q.community_session_id = d.id and q.player_id = me and q.status <> 'left'),
        'my_games', (select count(*) from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
                      where g.community_session_id = d.id and pp.player_id = me and g.status in ('reported', 'confirmed')))
        order by case d.status when 'open' then 0 when 'planned' then 1 else 2 end,
                 case when d.status = 'closed' then -extract(epoch from d.starts_at) else extract(epoch from d.starts_at) end)
      from public.community_sessions d where d.community_id = c.id and (d.status <> 'closed' or d.starts_at > now() - interval '14 days')), '[]'::jsonb))
    order by m.joined_at)
  from public.community_members m join public.communities c on c.id = m.community_id
  where m.player_id = me and m.status = 'active'), '[]'::jsonb);
end $$;

-- As before, and also: the event's details, who is coming, and its queuemasters. Guests can open it too.
create or replace function public.play_day(p_day uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  out jsonb;
begin
  select jsonb_build_object(
    'id', d.id, 'community_id', d.community_id, 'club', c.name, 'starts_at', d.starts_at, 'court_count', d.court_count, 'status', d.status,
    'name', d.name, 'place', d.place, 'ends_at', d.ends_at, 'player_limit', d.player_limit,
    'cover', c.cover, 'photo_path', c.photo_path, 'is_open', c.is_open,
    -- For the version of the app that knows one queuemaster.
    'queuemaster_id', (select x.player_id from public.event_queuemasters x where x.community_session_id = d.id order by x.added_at, x.player_id limit 1),
    'queuemaster_name', (select p.display_name from public.event_queuemasters x join public.profiles p on p.id = x.player_id where x.community_session_id = d.id order by x.added_at, x.player_id limit 1),
    'queuemasters', coalesce((select jsonb_agg(jsonb_build_object('player_id', x.player_id, 'name', p.display_name) order by x.added_at, x.player_id)
      from public.event_queuemasters x join public.profiles p on p.id = x.player_id where x.community_session_id = d.id), '[]'::jsonb),
    'can_pick', public.can_pick_queuemasters(d.id, me),
    'picker', (select p.display_name from public.profiles p where p.id = case when public.is_community_member(d.community_id, d.created_by, true) then d.created_by else c.created_by end),
    'level', public.event_level(d.community_id, me), 'is_member', m.player_id is not null, 'is_organizer', coalesce(m.role = 'organizer', false),
    'can_run', public.can_run_play_day(d.id, me), 'guest_code', case when m.role = 'organizer' then d.guest_code end,
    'my_status', (select e.status from public.event_people e where e.community_session_id = d.id and e.player_id = me),
    -- Invites and requests are for admins only.
    'people', coalesce((select jsonb_agg(jsonb_build_object('player_id', e.player_id, 'name', p.display_name, 'level', public.event_level(d.community_id, e.player_id),
        'status', e.status, 'checked_in', e.checked_in_at is not null, 'guest', not public.is_community_member(d.community_id, e.player_id)) order by e.status_at, e.player_id)
      from public.event_people e join public.profiles p on p.id = e.player_id
      where e.community_session_id = d.id and (e.status in ('going', 'waitlist') or (e.status in ('invited', 'asked') and m.role = 'organizer'))), '[]'::jsonb),
    'competitions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'name', x.name, 'play_format', x.play_format, 'status', x.status,
        'players', (select count(*) from public.competition_entries e where e.competition_id = x.id and e.status = 'active'),
        'joined', exists (select 1 from public.competition_entries e where e.competition_id = x.id and e.player_id = me and e.status = 'active'))
        order by x.created_at) from public.competitions x where x.community_session_id = d.id and m.player_id is not null), '[]'::jsonb),
    'queue', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'player_id', q.player_id, 'name', p.display_name,
        'level', public.event_level(d.community_id, q.player_id), 'track', q.track, 'play_format', q.play_format, 'status', q.status,
        'games_waited', (select count(*) from public.pairings g where g.community_session_id = d.id and g.status not in ('void', 'scheduled') and g.called_at > q.joined_at))
        order by q.position, q.joined_at)
      from public.queue_entries q join public.profiles p on p.id = q.player_id
      where q.community_session_id = d.id and q.status in ('waiting', 'held')), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'court_no', g.court_no, 'track', g.track, 'play_format', g.play_format,
        'status', g.status, 'score_a', g.score_a, 'score_b', g.score_b, 'reported_side', g.reported_side,
        'competition_id', g.competition_id, 'round_no', g.round_no,
        'players', (select jsonb_agg(jsonb_build_object('player_id', pp.player_id, 'name', p.display_name, 'side', pp.side, 'level', coalesce(pp.level, 'beginner'),
            'session_id', case when g.status = 'confirmed' and exists (select 1 from public.pairing_players i where i.pairing_id = g.id and i.player_id = me)
              then (select s.id from public.sessions s where s.pairing_id = g.id and s.owner_id = pp.player_id) end)
            order by pp.side, p.display_name)
          from public.pairing_players pp join public.profiles p on p.id = pp.player_id
          where pp.pairing_id = g.id))
        order by case when g.status in ('called', 'playing') then 0 else 1 end, case when g.status in ('called', 'playing') then g.court_no end, g.called_at desc)
      from public.pairings g where g.community_session_id = d.id and g.status not in ('void', 'scheduled')), '[]'::jsonb))
  into out
  from public.community_sessions d join public.communities c on c.id = d.community_id
  left join public.community_members m on m.community_id = d.community_id and m.player_id = me and m.status = 'active'
  where d.id = p_day and public.can_see_event(d.id, me);
  if out is null then
    raise exception 'community: only people at this event can see it' using errcode = '42501';
  end if;
  return out;
end $$;

-- As before; queuemasters can sign up like everyone else.
create or replace function public.competition(p_competition uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  out jsonb;
begin
  select jsonb_build_object(
    'id', c.id, 'kind', c.kind, 'name', c.name, 'play_format', c.play_format, 'status', c.status,
    'community_id', c.community_id, 'club', club.name, 'day_id', d.id, 'day_status', d.status, 'starts_at', d.starts_at, 'court_count', d.court_count,
    'can_run', public.can_run_play_day(d.id, me), 'is_queuemaster', false,
    'busy_courts', coalesce((select jsonb_agg(g.court_no order by g.court_no) from public.pairings g where g.community_session_id = d.id and g.status in ('called', 'playing')), '[]'::jsonb),
    'busy', coalesce((select jsonb_agg(pp.player_id) from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
        where g.community_session_id = d.id and g.status in ('called', 'playing')), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('player_id', e.player_id, 'name', p.display_name, 'level', coalesce(cm.level, 'beginner'), 'status', e.status)
        order by e.joined_at, p.display_name)
      from public.competition_entries e join public.profiles p on p.id = e.player_id
      left join public.community_members cm on cm.community_id = c.community_id and cm.player_id = e.player_id
      where e.competition_id = c.id), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'court_no', g.court_no, 'track', g.track, 'play_format', g.play_format, 'status', g.status,
        'score_a', g.score_a, 'score_b', g.score_b, 'reported_side', g.reported_side, 'competition_id', g.competition_id, 'round_no', g.round_no,
        'players', (select jsonb_agg(jsonb_build_object('player_id', pp.player_id, 'name', p.display_name, 'side', pp.side, 'level', coalesce(pp.level, 'beginner'),
            'session_id', case when g.status = 'confirmed' and pp.player_id = me then (select s.id from public.sessions s where s.pairing_id = g.id and s.owner_id = me) end)
            order by pp.side, p.display_name)
          from public.pairing_players pp join public.profiles p on p.id = pp.player_id where pp.pairing_id = g.id))
        order by g.round_no, g.match_no)
      from public.pairings g where g.competition_id = c.id and c.kind = 'round_robin' and g.status <> 'void'
        -- A game that lost a player to a deleted account can no longer be played.
        and (g.status <> 'scheduled' or (select count(*) from public.pairing_players pp where pp.pairing_id = g.id) = case g.play_format when 'singles' then 2 else 4 end)), '[]'::jsonb))
  into out
  from public.competitions c join public.community_sessions d on d.id = c.community_session_id join public.communities club on club.id = c.community_id
  where c.id = p_competition and public.is_community_member(c.community_id, me);
  if out is null then
    raise exception 'community: only members of this club can see it' using errcode = '42501';
  end if;
  return out;
end $$;

-- ── Access ───────────────────────────────────────────────────────────────
revoke all on function public.keep_club_creator(uuid),
  public.is_club_creator(uuid, uuid),
  public.lock_club(uuid, boolean),
  public.can_see_event(uuid, uuid),
  public.can_pick_queuemasters(uuid, uuid),
  public.lock_event(uuid),
  public.event_level(uuid, uuid),
  public.club_requests_count(uuid),
  public.fill_event(uuid),
  public.event_spot_freed(),
  public.add_to_event(uuid, uuid),
  public.enter_queue(uuid, uuid, text, text),
  public.lock_live_pairing(uuid),
  public.bring_into_game(public.pairings, uuid, text),
  public.send_back_to_line(public.pairings, uuid)
  from public, anon, authenticated;
revoke all on function public.club_list(text, boolean),
  public.ask_to_join(uuid, text),
  public.cancel_join_request(uuid),
  public.answer_join_request(uuid, uuid, text),
  public.edit_club(uuid, text, text, text, text, text, boolean),
  public.hand_over_club(uuid, uuid),
  public.delete_club(uuid),
  public.save_event(uuid, uuid, text, timestamptz, timestamptz, date, text, smallint, smallint, uuid[]),
  public.set_event_queuemasters(uuid, uuid[]),
  public.cancel_event(uuid),
  public.set_event_link(uuid, boolean),
  public.invite_to_event(uuid, uuid[]),
  public.go_to_event(uuid, text),
  public.leave_event(uuid, uuid),
  public.answer_event_request(uuid, uuid, text),
  public.add_to_queue(uuid, uuid, text, text),
  public.set_queue_kind(uuid, text, text),
  public.call_pairing(uuid, smallint, uuid[], uuid[], text),
  public.set_pairing_format(uuid, text, uuid[]),
  public.move_pairing(uuid, smallint),
  public.club(uuid),
  public.club_events(uuid),
  public.event_preview(uuid, text),
  public.club_requests(uuid)
  from public, anon;
grant execute on function public.club_list(text, boolean),
  public.ask_to_join(uuid, text),
  public.cancel_join_request(uuid),
  public.answer_join_request(uuid, uuid, text),
  public.edit_club(uuid, text, text, text, text, text, boolean),
  public.hand_over_club(uuid, uuid),
  public.delete_club(uuid),
  public.save_event(uuid, uuid, text, timestamptz, timestamptz, date, text, smallint, smallint, uuid[]),
  public.set_event_queuemasters(uuid, uuid[]),
  public.cancel_event(uuid),
  public.set_event_link(uuid, boolean),
  public.invite_to_event(uuid, uuid[]),
  public.go_to_event(uuid, text),
  public.leave_event(uuid, uuid),
  public.answer_event_request(uuid, uuid, text),
  public.add_to_queue(uuid, uuid, text, text),
  public.set_queue_kind(uuid, text, text),
  public.call_pairing(uuid, smallint, uuid[], uuid[], text),
  public.set_pairing_format(uuid, text, uuid[]),
  public.move_pairing(uuid, smallint),
  public.club(uuid),
  public.club_events(uuid),
  public.event_preview(uuid, text),
  public.club_requests(uuid)
  to authenticated;

-- The app sees the new functions right away.
notify pgrst, 'reload schema';

-- Check: shows "OK" once the update is in place.
select case when to_regclass('public.event_people') is not null and to_regclass('public.event_queuemasters') is not null
             and to_regprocedure('public.club_list(text, boolean)') is not null and to_regprocedure('public.set_pairing_format(uuid, text, uuid[])') is not null
             and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.play_day(uuid)') and p.prosrc like '%public.event_people%')
             and exists (select 1 from storage.buckets where id = 'club-photos')
       then 'OK' else 'NOT UPDATED' end as "Update 23";
