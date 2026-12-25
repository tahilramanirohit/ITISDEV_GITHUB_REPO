-- PicklePro update 24: starting skills lock after joining, club against club, and ladder nights.
-- Paste the whole file into Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Needs update 23. Everything already saved stays. Safe to run more than once.
-- Same content as supabase/migrations/20261229090000_club_matches_ladder.sql.

do $$ begin
  if to_regclass('public.event_people') is null or to_regprocedure('public.lock_event(uuid)') is null then
    raise exception 'Update 23 is missing, or this is not the PicklePro database. Nothing was changed.';
  end if;
end $$;

-- ── Starting skills ──────────────────────────────────────────────────────
-- Only for players themselves: the database owner can still correct a mistake.
create or replace function public.lock_starting_skills() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or old.onboarding_completed_at is null or coalesce(old.baseline_ratings, '{}'::jsonb) = '{}'::jsonb then return new; end if;
  if new.baseline_ratings is distinct from old.baseline_ratings then
    raise exception 'Your starting skills are locked. New ratings come from the people you play with.' using errcode = '42501';
  end if;
  new.onboarding_completed_at := coalesce(new.onboarding_completed_at, old.onboarding_completed_at);
  return new;
end $$;
drop trigger if exists lock_starting_skills on public.profiles;
create trigger lock_starting_skills before update on public.profiles for each row execute function public.lock_starting_skills();

-- ── Tables ───────────────────────────────────────────────────────────────
alter table public.competitions drop constraint if exists competitions_kind_check;
alter table public.competitions add constraint competitions_kind_check check (kind in ('leveling', 'round_robin', 'ladder', 'club_match'));
alter table public.competitions drop constraint if exists competitions_format;
alter table public.competitions add constraint competitions_format check ((kind <> 'leveling') = (play_format is not null));
-- Club match: the club that was invited (its name stays when the club is deleted), and its answer.
alter table public.competitions add column if not exists rival_id uuid references public.communities (id) on delete set null;
alter table public.competitions add column if not exists rival_name text;
alter table public.competitions add column if not exists rival_answer text check (rival_answer in ('waiting', 'accepted', 'declined'));
create index if not exists competitions_rival on public.competitions (rival_id) where rival_id is not null;
-- Ladder: how partners are made in doubles, and the last round whose results were counted.
alter table public.competitions add column if not exists pair_mode text check (pair_mode in ('locked', 'matchmaking'));
alter table public.competitions add column if not exists round_done smallint not null default 0;
-- Club match: a = the club that hosts, b = the club that was invited.
alter table public.competition_entries add column if not exists side text check (side in ('a', 'b'));
-- Ladder: the order tonight (1 = top), and who plays together when partners are locked.
alter table public.competition_entries add column if not exists position smallint;
alter table public.competition_entries add column if not exists team smallint;

-- The order of a club's players, one for singles and one for doubles.
create table if not exists public.club_ladder (
  community_id uuid not null references public.communities (id) on delete cascade,
  play_format text not null check (play_format in ('singles', 'doubles')),
  player_id uuid not null references public.profiles (id) on delete cascade,
  place integer not null,
  updated_at timestamptz not null default now(),
  primary key (community_id, play_format, player_id)
);
alter table public.club_ladder enable row level security;
revoke all on public.club_ladder from anon, authenticated;
grant all on public.club_ladder to service_role;

-- ── Who may see and do what ──────────────────────────────────────────────
-- Whether the player's club was invited to this event for a club match and said yes.
create or replace function public.in_rival_club(p_day uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.competitions c where c.community_session_id = p_day and c.kind = 'club_match' and c.rival_answer = 'accepted'
                 and public.is_community_member(c.rival_id, p_player))
$$;

-- As before, and also: members of a club that plays a club match there.
create or replace function public.can_see_event(p_day uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_sessions d where d.id = p_day and (public.is_community_member(d.community_id, p_player)
    or not exists (select 1 from public.community_members m where m.community_id = d.community_id and m.player_id = p_player and m.status = 'removed')
   and (exists (select 1 from public.event_people e where e.community_session_id = p_day and e.player_id = p_player and e.status in ('going', 'waitlist'))
    or public.in_rival_club(p_day, p_player))))
$$;

-- As before, for every competition with its own schedule. (Named when round robins were the only one.)
create or replace function public.in_live_round_robin(p_day uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.competitions c join public.competition_entries e on e.competition_id = c.id
                 where c.community_session_id = p_day and c.kind <> 'leveling' and c.status = 'live' and e.player_id = p_player and e.status = 'active')
$$;

-- A player's club and level in a competition.
create or replace function public.entry_club(c public.competitions, p_side text) returns uuid
language sql immutable set search_path = '' as $$ select case p_side when 'b' then c.rival_id else c.community_id end $$;

-- ── Setting one up ───────────────────────────────────────────────────────
-- As before, and also: ladder nights.
create or replace function public.create_competition(p_day uuid, p_kind text, p_name text default null, p_format text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_play_day(p_day, true);
  new_id uuid;
begin
  if not public.is_community_member(d.community_id, auth.uid(), true) then
    raise exception 'community: only an organizer can set up a competition' using errcode = '42501';
  end if;
  if d.status = 'closed' then raise exception 'community: this play day is closed' using errcode = 'P0001'; end if;
  if p_kind = 'leveling' then
    select c.id into new_id from public.competitions c where c.community_session_id = p_day and c.kind = 'leveling' and c.status = 'live';
    if new_id is null then
      insert into public.competitions (community_id, community_session_id, kind, name, status, created_by)
      values (d.community_id, p_day, 'leveling', 'Leveling games', 'live', auth.uid()) returning id into new_id;
    end if;
    return new_id;
  end if;
  if p_kind is null or p_kind not in ('round_robin', 'ladder') or p_format is null or p_format not in ('singles', 'doubles') then
    raise exception 'community: pick a kind of competition, and singles or doubles' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'community: give it a name of up to 60 characters' using errcode = '22023';
  end if;
  if (select count(*) from public.competitions c where c.community_session_id = p_day and c.kind <> 'leveling') >= 6 then
    raise exception 'community: a play day can have up to 6 competitions' using errcode = 'P0001';
  end if;
  insert into public.competitions (community_id, community_session_id, kind, name, play_format, status, created_by)
  values (d.community_id, p_day, p_kind, btrim(p_name), p_format, 'signup', auth.uid()) returning id into new_id;
  return new_id;
end $$;

-- A club admin invites another club to this event.
create or replace function public.create_club_match(p_day uuid, p_rival uuid, p_format text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_event(p_day);
  rival text;
  new_id uuid;
begin
  select c.name into rival from public.communities c where c.id = p_rival;
  if rival is null or p_rival = d.community_id then raise exception 'community: pick another club' using errcode = '22023'; end if;
  if p_format is null or p_format not in ('singles', 'doubles') then raise exception 'community: pick singles or doubles' using errcode = '22023'; end if;
  if exists (select 1 from public.competitions c where c.community_session_id = p_day and c.rival_id = p_rival and c.status <> 'finished' and c.rival_answer <> 'declined') then
    raise exception 'community: that club is already invited to this event' using errcode = 'P0001';
  end if;
  if (select count(*) from public.competitions c where c.community_session_id = p_day and c.kind <> 'leveling') >= 6 then
    raise exception 'community: a play day can have up to 6 competitions' using errcode = 'P0001';
  end if;
  insert into public.competitions (community_id, community_session_id, kind, name, play_format, status, created_by, rival_id, rival_name, rival_answer)
  select d.community_id, p_day, 'club_match', left(c.name, 28) || ' vs ' || left(rival, 28), p_format, 'signup', auth.uid(), p_rival, rival, 'waiting'
    from public.communities c where c.id = d.community_id returning id into new_id;
  return new_id;
end $$;

-- An admin of the invited club: yes, or no. A no before the match starts also takes its players out.
create or replace function public.answer_club_match(p_competition uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  c public.competitions;
begin
  perform 1 from public.community_sessions d where d.id = (select x.community_session_id from public.competitions x where x.id = p_competition) for update;
  select * into c from public.competitions x where x.id = p_competition and x.kind = 'club_match';
  if not found or not public.is_community_member(c.rival_id, me, true) then
    raise exception 'community: only an admin of the invited club can answer' using errcode = '42501';
  end if;
  if p_accept is null or c.status <> 'signup' or c.rival_answer = 'declined' then
    raise exception 'community: this invitation is over' using errcode = 'P0001';
  end if;
  update public.competitions x set rival_answer = case when p_accept then 'accepted' else 'declined' end where x.id = c.id;
  if not p_accept then delete from public.competition_entries e where e.competition_id = c.id and e.side = 'b'; end if;
end $$;

-- An admin of either club picks who plays for that club, from its members who are going.
create or replace function public.set_club_lineup(p_competition uuid, p_side text, p_players uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.competitions := public.lock_competition(p_competition, false);
  club uuid := public.entry_club(c, p_side);
  wanted uuid[] := coalesce(p_players, '{}');
begin
  if c.kind <> 'club_match' or p_side is null or p_side not in ('a', 'b') or not public.is_community_member(club, auth.uid(), true) then
    raise exception 'community: only that club''s admins pick its players' using errcode = '42501';
  end if;
  if c.status <> 'signup' or c.rival_answer = 'declined' then raise exception 'community: this match has already started or was cancelled' using errcode = 'P0001'; end if;
  if cardinality(wanted) > 24 then raise exception 'community: a club can bring up to 24 players' using errcode = 'P0001'; end if;
  if exists (select 1 from unnest(wanted) p where not public.is_community_member(club, p)
             or not exists (select 1 from public.event_people e where e.community_session_id = c.community_session_id and e.player_id = p and e.status = 'going')) then
    raise exception 'community: pick members of your club who are going to this event' using errcode = '22023';
  end if;
  if exists (select 1 from public.competition_entries e join public.competitions x on x.id = e.competition_id
             where x.community_session_id = c.community_session_id and x.status <> 'finished' and e.status = 'active' and e.player_id = any (wanted) and (x.id <> c.id or e.side <> p_side)) then
    raise exception 'community: someone you picked already plays in another competition or for the other club' using errcode = 'P0001';
  end if;
  delete from public.competition_entries e where e.competition_id = c.id and e.side = p_side and e.player_id <> all (wanted);
  insert into public.competition_entries (competition_id, player_id, side) select distinct c.id, p, p_side from unnest(wanted) p on conflict do nothing;
end $$;

-- Someone who is no longer going does not play in a club match that has not started.
create or replace function public.leave_lineup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' or new.status <> 'going' then
    delete from public.competition_entries e using public.competitions c
     where c.id = e.competition_id and c.community_session_id = old.community_session_id and c.kind = 'club_match' and c.status = 'signup' and e.player_id = old.player_id;
  end if;
  return null;
end $$;
drop trigger if exists leave_lineup on public.event_people;
create trigger leave_lineup after delete or update of status on public.event_people for each row execute function public.leave_lineup();

-- As before, for round robins and ladders. Club matches get their players from the admins.
create or replace function public.join_competition(p_competition uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.competitions := public.lock_competition(p_competition, false);
begin
  if not public.is_community_member(c.community_id, me) then
    raise exception 'community: this is for members of the club' using errcode = '42501';
  end if;
  if c.kind not in ('round_robin', 'ladder') or c.status <> 'signup' then
    raise exception 'community: sign-up for this competition is over' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.competition_entries e join public.competitions x on x.id = e.competition_id
             where x.community_session_id = c.community_session_id and x.status <> 'finished' and x.id <> c.id and e.player_id = me and e.status = 'active') then
    raise exception 'community: you already play in another competition that day' using errcode = 'P0001';
  end if;
  if (select count(*) from public.competition_entries e where e.competition_id = c.id) >= 24 then
    raise exception 'community: this is full (24 players)' using errcode = 'P0001';
  end if;
  insert into public.competition_entries (competition_id, player_id) values (c.id, me) on conflict do nothing;
end $$;

-- As before, and also: club matches, where side a is the host and side b the invited club.
create or replace function public.start_competition(p_competition uuid, p_games jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.competitions := public.lock_competition(p_competition, true);
  side_size integer := case c.play_format when 'singles' then 1 else 2 end;
  item jsonb;
  side_a uuid[];
  side_b uuid[];
  round_ smallint;
  n smallint := 0;
  new_id uuid;
begin
  if c.kind not in ('round_robin', 'club_match') or c.status <> 'signup' then
    raise exception 'community: this competition has already started' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.community_sessions d where d.id = c.community_session_id and d.status = 'open') then
    raise exception 'community: open check-in for this play day first' using errcode = 'P0001';
  end if;
  if c.kind = 'club_match' and (c.rival_answer <> 'accepted' or c.rival_id is null or exists (select 1 from unnest(array['a', 'b']) s
      where (select count(*) from public.competition_entries e where e.competition_id = c.id and e.side = s) < side_size)) then
    raise exception 'community: both clubs need to pick their players first' using errcode = 'P0001';
  end if;
  if c.kind = 'round_robin' and (select count(*) from public.competition_entries e where e.competition_id = c.id) < (case c.play_format when 'singles' then 3 else 4 end) then
    raise exception 'community: singles needs at least 3 players and doubles at least 4' using errcode = 'P0001';
  end if;
  if p_games is null or jsonb_typeof(p_games) <> 'array' or jsonb_array_length(p_games) not between 1 and 300 then
    raise exception 'community: that schedule is not possible' using errcode = '22023';
  end if;
  for item in select x from jsonb_array_elements(p_games) x loop
    n := n + 1;
    round_ := (item ->> 'round')::smallint;
    select array_agg(v::uuid) into side_a from jsonb_array_elements_text(item -> 'a') v;
    select array_agg(v::uuid) into side_b from jsonb_array_elements_text(item -> 'b') v;
    if round_ is null or round_ not between 1 and 40 or coalesce(cardinality(side_a), 0) <> side_size or coalesce(cardinality(side_b), 0) <> side_size
       or (select count(distinct p) from unnest(side_a || side_b) p) <> 2 * side_size then
      raise exception 'community: that schedule is not possible' using errcode = '22023';
    end if;
    insert into public.pairings (community_session_id, competition_id, round_no, match_no, track, play_format, status, called_by)
    values (c.community_session_id, c.id, round_, n, 'competition', c.play_format, 'scheduled', auth.uid()) returning id into new_id;
    insert into public.pairing_players (pairing_id, player_id, side, community_id, level)
    select new_id, m.player_id, case when m.player_id = any (side_a) then 'a' else 'b' end, m.community_id, m.level
    from public.community_members m join public.competition_entries e on e.player_id = m.player_id and e.competition_id = c.id
    where m.community_id = public.entry_club(c, e.side) and m.status = 'active' and m.player_id = any (side_a || side_b)
      and (e.side is null or e.side = case when m.player_id = any (side_a) then 'a' else 'b' end);
    if (select count(*) from public.pairing_players pp where pp.pairing_id = new_id) <> 2 * side_size then
      raise exception 'community: the players changed. Check the schedule again' using errcode = 'P0001';
    end if;
  end loop;
  if exists (select 1 from public.competition_entries e where e.competition_id = c.id and not exists (
       select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id where g.competition_id = c.id and pp.player_id = e.player_id)) then
    raise exception 'community: the players changed. Check the schedule again' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id where g.competition_id = c.id
             group by g.round_no, pp.player_id having count(*) > 1)
     or (c.kind = 'round_robin' and c.play_format = 'singles' and exists (select 1 from public.pairings g
             join public.pairing_players a on a.pairing_id = g.id and a.side = 'a' join public.pairing_players b on b.pairing_id = g.id and b.side = 'b'
             where g.competition_id = c.id group by least(a.player_id, b.player_id), greatest(a.player_id, b.player_id) having count(*) > 1)) then
    raise exception 'community: that schedule is not possible' using errcode = '22023';
  end if;
  update public.competitions x set status = 'live' where x.id = c.id;
  -- Their games come from the round robin now. A queue game already on court can finish.
  update public.queue_entries q set status = 'left' where q.community_session_id = c.community_session_id and q.status in ('waiting', 'held')
    and q.player_id in (select e.player_id from public.competition_entries e where e.competition_id = c.id);
end $$;

-- ── Ladder nights ────────────────────────────────────────────────────────
-- Whoever runs the event starts the ladder with the order they saw, top first. Locked partners are next to each other in it.
create or replace function public.start_ladder(p_competition uuid, p_mode text, p_order uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.competitions := public.lock_competition(p_competition, true);
  n integer := coalesce(cardinality(p_order), 0);
begin
  if c.kind <> 'ladder' or c.status <> 'signup' then raise exception 'community: this competition has already started' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.community_sessions d where d.id = c.community_session_id and d.status = 'open') then
    raise exception 'community: open check-in for this play day first' using errcode = 'P0001';
  end if;
  if n < (case c.play_format when 'singles' then 4 else 8 end) then
    raise exception 'community: a ladder needs at least 4 players for singles and 8 for doubles' using errcode = 'P0001';
  end if;
  if c.play_format = 'doubles' and (p_mode is null or p_mode not in ('locked', 'matchmaking')) then raise exception 'community: pick how partners are made' using errcode = '22023'; end if;
  if c.play_format = 'doubles' and p_mode = 'locked' and n % 2 = 1 then
    raise exception 'community: with the same partner all night you need an even number of players' using errcode = 'P0001';
  end if;
  if (select count(distinct p) from unnest(p_order) p) <> n or n <> (select count(*) from public.competition_entries e
       join public.community_members m on m.community_id = c.community_id and m.player_id = e.player_id and m.status = 'active' where e.competition_id = c.id and e.player_id = any (p_order))
     or n <> (select count(*) from public.competition_entries e where e.competition_id = c.id) then
    raise exception 'community: the players changed. Check the order again' using errcode = 'P0001';
  end if;
  update public.competition_entries e set position = o.n, team = case when c.play_format = 'doubles' and p_mode = 'locked' then (o.n + 1) / 2 end
    from unnest(p_order) with ordinality o(player_id, n) where e.competition_id = c.id and e.player_id = o.player_id;
  update public.competitions x set status = 'live', pair_mode = case when c.play_format = 'doubles' then p_mode end where x.id = c.id;
  update public.queue_entries q set status = 'left' where q.community_session_id = c.community_session_id and q.status in ('waiting', 'held') and q.player_id = any (p_order);
end $$;

-- The next round, top rung first: [{"a": [player], "b": [player]}, ...]. p_round stops a double tap from starting two.
create or replace function public.start_ladder_round(p_competition uuid, p_round smallint, p_games jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.competitions := public.lock_competition(p_competition, true);
  side_size integer := case c.play_format when 'singles' then 1 else 2 end;
  item jsonb;
  side_a uuid[];
  side_b uuid[];
  n smallint := 0;
  new_id uuid;
begin
  if c.kind <> 'ladder' or c.status <> 'live' then raise exception 'community: this ladder is not being played' using errcode = 'P0001'; end if;
  if p_round is null or p_round <> c.round_done + 1 or p_round > 40 or exists (select 1 from public.pairings g where g.competition_id = c.id and g.round_no >= p_round and g.status <> 'void') then
    raise exception 'community: finish the round being played first' using errcode = 'P0001';
  end if;
  if p_games is null or jsonb_typeof(p_games) <> 'array' or jsonb_array_length(p_games) not between 1 and 12 then
    raise exception 'community: that round is not possible' using errcode = '22023';
  end if;
  for item in select x from jsonb_array_elements(p_games) x loop
    n := n + 1;
    select array_agg(v::uuid) into side_a from jsonb_array_elements_text(item -> 'a') v;
    select array_agg(v::uuid) into side_b from jsonb_array_elements_text(item -> 'b') v;
    if coalesce(cardinality(side_a), 0) <> side_size or coalesce(cardinality(side_b), 0) <> side_size then
      raise exception 'community: that round is not possible' using errcode = '22023';
    end if;
    insert into public.pairings (community_session_id, competition_id, round_no, match_no, track, play_format, status, called_by)
    values (c.community_session_id, c.id, p_round, n, 'competition', c.play_format, 'scheduled', auth.uid()) returning id into new_id;
    insert into public.pairing_players (pairing_id, player_id, side, community_id, level)
    select new_id, m.player_id, case when m.player_id = any (side_a) then 'a' else 'b' end, c.community_id, m.level
      from public.community_members m join public.competition_entries e on e.player_id = m.player_id and e.competition_id = c.id and e.status = 'active'
     where m.community_id = c.community_id and m.status = 'active' and m.player_id = any (side_a || side_b);
    if (select count(*) from public.pairing_players pp where pp.pairing_id = new_id) <> 2 * side_size then
      raise exception 'community: the players changed. Check the round again' using errcode = 'P0001';
    end if;
  end loop;
  if exists (select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id where g.competition_id = c.id and g.round_no = p_round and g.status = 'scheduled'
             group by pp.player_id having count(*) > 1) then
    raise exception 'community: that round is not possible' using errcode = '22023';
  end if;
end $$;

-- Counts the last round once every game in it is over: winners go up a rung, losers go down one, and whoever rested keeps their place.
create or replace function public.ladder_advance(p_competition uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.competitions;
  r smallint;
begin
  select * into c from public.competitions x where x.id = p_competition and x.kind = 'ladder' for update;
  if not found or c.status = 'signup' then return; end if;
  select max(g.round_no) into r from public.pairings g where g.competition_id = c.id;
  if r is null or r <= c.round_done then return; end if;
  if c.status = 'live' and exists (select 1 from public.pairings g where g.competition_id = c.id and g.round_no = r and g.status not in ('confirmed', 'void')) then return; end if;
  update public.competitions x set round_done = r where x.id = c.id;
  with played as (
    select pp.player_id, e.position, (pp.side = 'a') = (g.score_a > g.score_b) as win, dense_rank() over (order by g.match_no) as rung
    from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
    join public.competition_entries e on e.competition_id = c.id and e.player_id = pp.player_id
    where g.competition_id = c.id and g.round_no = r and g.status = 'confirmed' and g.score_a is not null
  ), moved as (
    select p.player_id, row_number() over (order by case when p.win then greatest(p.rung - 1, 1) else least(p.rung + 1, (select max(x.rung) from played x)) end, p.rung, p.win desc, p.position) as n
    from played p
  ), slots as (
    select p.position, row_number() over (order by p.position) as n from played p
  )
  update public.competition_entries e set position = s.position from moved m join slots s on s.n = m.n where e.competition_id = c.id and e.player_id = m.player_id;
end $$;

create or replace function public.ladder_game_over() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.ladder_advance(new.competition_id);
  return null;
end $$;
drop trigger if exists ladder_game_over on public.pairings;
create trigger ladder_game_over after update of status on public.pairings for each row
  when (new.competition_id is not null and new.status in ('confirmed', 'void') and old.status is distinct from new.status) execute function public.ladder_game_over();

-- When the night ends, tonight's players take the places they already held between them, in tonight's order.
-- New players start below everyone else, so they can only move up by playing.
create or replace function public.ladder_finished() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.ladder_advance(new.id);
  insert into public.club_ladder (community_id, play_format, player_id, place)
  select new.community_id, new.play_format, e.player_id, (select coalesce(max(l.place), 0) from public.club_ladder l where l.community_id = new.community_id and l.play_format = new.play_format)
         + row_number() over (order by e.position)
    from public.competition_entries e where e.competition_id = new.id and public.ladder_played(new.id, e.player_id) on conflict do nothing;
  with tonight as (
    select l.player_id, l.place, row_number() over (order by e.position) as n, row_number() over (order by l.place) as slot
    from public.club_ladder l join public.competition_entries e on e.competition_id = new.id and e.player_id = l.player_id
    where l.community_id = new.community_id and l.play_format = new.play_format and public.ladder_played(new.id, l.player_id)
  )
  update public.club_ladder l set place = s.place, updated_at = now() from tonight t join tonight s on s.slot = t.n
   where l.community_id = new.community_id and l.play_format = new.play_format and l.player_id = t.player_id;
  return null;
end $$;
create or replace function public.ladder_played(p_competition uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
                 where g.competition_id = p_competition and g.status = 'confirmed' and g.score_a is not null and pp.player_id = p_player)
$$;
drop trigger if exists ladder_finished on public.competitions;
create trigger ladder_finished after update of status on public.competitions for each row
  when (new.kind = 'ladder' and new.status = 'finished' and old.status = 'live') execute function public.ladder_finished();

-- A deleted account: games that can no longer be played are cancelled, so a ladder round does not wait for them.
create or replace function public.entry_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.pairings g set status = 'void', finished_at = now() where g.competition_id = old.competition_id and g.status = 'scheduled'
    and (exists (select 1 from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = old.player_id)
         or (select count(*) from public.pairing_players pp where pp.pairing_id = g.id) < case g.play_format when 'singles' then 2 else 4 end);
  return null;
end $$;
drop trigger if exists entry_deleted on public.competition_entries;
create trigger entry_deleted after delete on public.competition_entries for each row execute function public.entry_deleted();

-- ── Playing ──────────────────────────────────────────────────────────────
-- As before; singles can be swapped too, except in a round robin, and a club match swaps within one club.
create or replace function public.swap_match_player(p_pairing uuid, p_out uuid, p_in uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings := public.lock_pairing(p_pairing);
  here public.pairing_players;
  there public.pairing_players;
  other_status text;
  c public.competitions;
begin
  perform public.lock_play_day(g.community_session_id, true);
  if g.status <> 'scheduled' then raise exception 'community: only a game that was not called yet can be changed' using errcode = 'P0001'; end if;
  select * into c from public.competitions x where x.id = g.competition_id;
  if g.play_format = 'singles' and c.kind = 'round_robin' then raise exception 'community: in singles everyone plays everyone, so players cannot be swapped' using errcode = 'P0001'; end if;
  select * into here from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = p_out;
  if not found then raise exception 'community: that player is not in this game' using errcode = '22023'; end if;
  if not exists (select 1 from public.competition_entries e where e.competition_id = g.competition_id and e.player_id = p_in and e.status = 'active') or p_in = p_out then
    raise exception 'community: pick another player in this competition' using errcode = '22023';
  end if;
  if c.kind = 'club_match' and (select count(distinct e.side) from public.competition_entries e where e.competition_id = c.id and e.player_id in (p_out, p_in)) <> 1 then
    raise exception 'community: swap players of the same club' using errcode = '22023';
  end if;
  select pp.* into there from public.pairing_players pp join public.pairings x on x.id = pp.pairing_id
   where x.competition_id = g.competition_id and x.round_no = g.round_no and x.status <> 'void' and pp.player_id = p_in;
  if found then
    select x.status into other_status from public.pairings x where x.id = there.pairing_id;
    if other_status <> 'scheduled' then
      raise exception 'community: that player already has a game in this round' using errcode = 'P0001';
    end if;
    if there.pairing_id = here.pairing_id then
      update public.pairing_players pp set side = case pp.player_id when p_out then there.side else here.side end
       where pp.pairing_id = g.id and pp.player_id in (p_out, p_in);
      return;
    end if;
    delete from public.pairing_players pp where pp.pairing_id = there.pairing_id and pp.player_id = p_in;
    insert into public.pairing_players (pairing_id, player_id, side, community_id, level) values (there.pairing_id, p_out, there.side, here.community_id, here.level);
  end if;
  delete from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = p_out;
  insert into public.pairing_players (pairing_id, player_id, side, community_id, level)
  select g.id, p_in, here.side, m.community_id, m.level from public.competition_entries e
  join public.community_members m on m.community_id = public.entry_club(c, e.side) and m.player_id = p_in where e.competition_id = c.id and e.player_id = p_in;
end $$;

-- As before, for every competition with its own schedule.
create or replace function public.finish_competition(p_competition uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.competitions := public.lock_competition(p_competition, true);
begin
  if c.kind = 'leveling' and not public.is_community_member(c.community_id, auth.uid(), true) then
    raise exception 'community: only an organizer can turn leveling games off' using errcode = '42501';
  end if;
  if c.status = 'finished' then return; end if;
  if c.status = 'signup' then delete from public.competitions x where x.id = c.id; return; end if;
  update public.competitions x set status = 'finished', finished_at = now() where x.id = c.id;
  if c.kind <> 'leveling' then
    update public.pairings g set status = 'void', finished_at = now() where g.competition_id = c.id and g.status in ('scheduled', 'called');
  end if;
end $$;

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
  if exists (select 1 from public.competitions c where c.id = g.competition_id and c.kind <> 'leveling' and c.status = 'live') and not closed then
    update public.pairings x set status = 'scheduled', court_no = null, started_at = null where x.id = p_pairing;
    return;
  end if;
  update public.pairings x set status = 'void', finished_at = now() where x.id = p_pairing;
  update public.queue_entries q set status = case when closed then 'left' else 'waiting' end,
         position = case when not runs and q.player_id = me then (select max(y.position) + 1 from public.queue_entries y where y.community_session_id = g.community_session_id) else q.position end
   where q.community_session_id = g.community_session_id and q.status in ('called', 'playing')
     and q.player_id in (select pp.player_id from public.pairing_players pp where pp.pairing_id = p_pairing);
end $$;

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
  if public.in_live_round_robin(p_day, who) then raise exception 'community: leave the competition you are playing in first' using errcode = 'P0001'; end if;
  update public.queue_entries q set status = 'left' where q.community_session_id = p_day and q.player_id = who and q.status in ('waiting', 'held');
  delete from public.event_people e where e.community_session_id = p_day and e.player_id = who;
end $$;

create or replace function public.enter_queue(p_day uuid, p_player uuid, p_track text, p_format text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
begin
  if public.in_live_round_robin(p_day, p_player) then
    raise exception 'community: your games come from the competition you are in' using errcode = 'P0001';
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

-- As before, and also: out of the matches this club plays at other clubs.
create or replace function public.leave_play_days(p_community uuid, p_player uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.community_sessions d where d.community_id = p_community and d.status <> 'closed' order by d.id for update;
  if exists (select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id join public.community_sessions d on d.id = g.community_session_id
             where d.community_id = p_community and pp.player_id = p_player and g.status in ('called', 'playing')) then
    raise exception 'community: finish the game on court first' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id join public.competitions c on c.id = g.competition_id
             join public.competition_entries e on e.competition_id = c.id and e.player_id = p_player and e.side = 'b'
             where c.rival_id = p_community and pp.player_id = p_player and g.status in ('called', 'playing')) then
    raise exception 'community: finish the game on court first' using errcode = 'P0001';
  end if;
  update public.pairings g set status = 'void', finished_at = now() from public.competitions c join public.competition_entries e on e.competition_id = c.id and e.player_id = p_player and e.side = 'b'
   where c.id = g.competition_id and c.rival_id = p_community and g.status = 'scheduled'
     and exists (select 1 from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = p_player);
  delete from public.competition_entries e using public.competitions c where c.id = e.competition_id and c.rival_id = p_community and c.status = 'signup' and e.side = 'b' and e.player_id = p_player;
  update public.competition_entries e set status = 'withdrawn' from public.competitions c where c.id = e.competition_id and c.rival_id = p_community and c.status = 'live' and e.side = 'b' and e.player_id = p_player;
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

-- As before, with the names of ladders and club matches.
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
    values (r.player_id, left(case r.comp_kind when 'round_robin' then btrim(r.comp_name) || ' at ' when 'ladder' then btrim(r.comp_name) || ' at ' when 'club_match' then btrim(r.comp_name) || ' at ' when 'leveling' then 'Leveling game at ' else coalesce(btrim(r.event), 'Open play') || ' at ' end || r.club, 120), r.play_on,
            case when r.comp_kind in ('round_robin', 'ladder', 'club_match') then 'tournament' when r.comp_kind = 'leveling' then 'leveling_game' when r.track = 'practice' then 'practice' else 'casual_match' end,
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
-- As before, and also: events where your club plays a club match.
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
  where auth.uid() is not null and d.status <> 'closed' and (p_community is null or d.community_id = p_community or exists (select 1 from public.competitions r where r.community_session_id = d.id and r.rival_id = p_community and r.rival_answer = 'accepted'))
    and (public.is_community_member(d.community_id, auth.uid()) or public.in_rival_club(d.id, auth.uid()) or coalesce(mine.status in ('going', 'waitlist', 'asked'), false) or (p_community is not null and c.is_open))
$$;

-- As before, and also: club match invitations to answer.
create or replace function public.community_waiting() returns integer
language sql stable security definer set search_path = '' as $$
  select ((select count(*) from public.pairings g
    join public.pairing_players pp on pp.pairing_id = g.id and pp.player_id = auth.uid()
    where public.can_see_event(g.community_session_id, auth.uid())
      and (g.status = 'called' or (g.status = 'reported' and g.reported_side is distinct from pp.side)))
  + (select count(*) from public.event_people e join public.community_sessions d on d.id = e.community_session_id
      where e.player_id = auth.uid() and e.status = 'invited' and d.status <> 'closed')
  + (select count(*) from public.competitions c join public.community_sessions d on d.id = c.community_session_id
      where c.rival_answer = 'waiting' and c.status = 'signup' and d.status <> 'closed' and public.is_community_member(c.rival_id, auth.uid(), true))
  + (select coalesce(sum(public.club_requests_count(m.community_id)), 0) from public.community_members m
      where m.player_id = auth.uid() and m.status = 'active' and m.role = 'organizer'))::integer
$$;

-- As before, and also: members of an invited club see the club match.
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
    'competitions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'name', x.name, 'play_format', x.play_format, 'status', x.status, 'rival_answer', x.rival_answer,
        'players', (select count(*) from public.competition_entries e where e.competition_id = x.id and e.status = 'active'),
        'joined', exists (select 1 from public.competition_entries e where e.competition_id = x.id and e.player_id = me and e.status = 'active'))
        order by x.created_at) from public.competitions x where x.community_session_id = d.id and (m.player_id is not null or public.is_community_member(x.rival_id, me))), '[]'::jsonb),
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

-- As before, for all competitions with a schedule: a ladder's order, and both clubs of a club match.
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
    'event', d.name, 'place', d.place, 'pair_mode', c.pair_mode, 'round_done', c.round_done,
    'rival_id', c.rival_id, 'rival_name', c.rival_name, 'rival_answer', c.rival_answer,
    -- The clubs whose players the caller picks, and who can be picked: members who are going.
    'my_sides', (select coalesce(jsonb_agg(s order by s), '[]'::jsonb) from unnest(array['a', 'b']) s where c.kind = 'club_match' and public.is_community_member(public.entry_club(c, s), me, true)),
    'bench', coalesce((select jsonb_agg(jsonb_build_object('player_id', q.player_id, 'name', p.display_name, 'level', cm.level, 'side', s) order by p.display_name)
      from unnest(array['a', 'b']) s join public.event_people q on q.community_session_id = d.id and q.status = 'going'
      join public.community_members cm on cm.community_id = public.entry_club(c, s) and cm.player_id = q.player_id and cm.status = 'active' join public.profiles p on p.id = q.player_id
      where c.kind = 'club_match' and c.status = 'signup' and public.is_community_member(public.entry_club(c, s), me, true)), '[]'::jsonb),
    'busy_courts', coalesce((select jsonb_agg(g.court_no order by g.court_no) from public.pairings g where g.community_session_id = d.id and g.status in ('called', 'playing')), '[]'::jsonb),
    'busy', coalesce((select jsonb_agg(pp.player_id) from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
        where g.community_session_id = d.id and g.status in ('called', 'playing')), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('player_id', e.player_id, 'name', p.display_name, 'level', coalesce(cm.level, 'beginner'), 'status', e.status, 'side', e.side, 'position', e.position, 'team', e.team,
        'place', case when c.kind = 'ladder' then (select l.place from public.club_ladder l where l.community_id = c.community_id and l.play_format = c.play_format and l.player_id = e.player_id) end)
        order by e.joined_at, p.display_name)
      from public.competition_entries e join public.profiles p on p.id = e.player_id
      left join public.community_members cm on cm.community_id = public.entry_club(c, e.side) and cm.player_id = e.player_id
      where e.competition_id = c.id), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'court_no', g.court_no, 'track', g.track, 'play_format', g.play_format, 'status', g.status,
        'score_a', g.score_a, 'score_b', g.score_b, 'reported_side', g.reported_side, 'competition_id', g.competition_id, 'round_no', g.round_no, 'match_no', g.match_no,
        'players', (select jsonb_agg(jsonb_build_object('player_id', pp.player_id, 'name', p.display_name, 'side', pp.side, 'level', coalesce(pp.level, 'beginner'),
            'session_id', case when g.status = 'confirmed' and pp.player_id = me then (select s.id from public.sessions s where s.pairing_id = g.id and s.owner_id = me) end)
            order by pp.side, p.display_name)
          from public.pairing_players pp join public.profiles p on p.id = pp.player_id where pp.pairing_id = g.id))
        order by g.round_no, g.match_no)
      from public.pairings g where g.competition_id = c.id and c.kind <> 'leveling' and g.status <> 'void'
        -- A game that lost a player to a deleted account can no longer be played.
        and (g.status <> 'scheduled' or (select count(*) from public.pairing_players pp where pp.pairing_id = g.id) = case g.play_format when 'singles' then 2 else 4 end)), '[]'::jsonb))
  into out
  from public.competitions c join public.community_sessions d on d.id = c.community_session_id join public.communities club on club.id = c.community_id
  where c.id = p_competition and (public.is_community_member(c.community_id, me)
    or public.is_community_member(c.rival_id, me, c.rival_answer is distinct from 'accepted'));
  if out is null then
    raise exception 'community: only members of this club can see it' using errcode = '42501';
  end if;
  return out;
end $$;

-- A club's matches against other clubs, newest first. Invitations that are not accepted are for admins only.
create or replace function public.club_matches(p_community uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  admin boolean := public.is_community_member(p_community, me, true);
begin
  if not public.is_community_member(p_community, me) then raise exception 'community: only members of this club can see it' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.starts_at desc, x.id) from (
    select c.id, c.name, c.play_format, c.status, c.rival_answer, case when c.community_id = p_community then 'a' else 'b' end as side,
           case when c.community_id = p_community then coalesce(r.name, c.rival_name) else h.name end as other, d.starts_at, d.name as event,
           (select count(*) from public.pairings g where g.competition_id = c.id and g.status = 'confirmed' and g.score_a > g.score_b) as won_a,
           (select count(*) from public.pairings g where g.competition_id = c.id and g.status = 'confirmed' and g.score_b > g.score_a) as won_b
    from public.competitions c join public.community_sessions d on d.id = c.community_session_id join public.communities h on h.id = c.community_id left join public.communities r on r.id = c.rival_id
    where c.kind = 'club_match' and p_community in (c.community_id, c.rival_id) and (c.rival_answer = 'accepted' or (admin and (c.rival_answer = 'waiting' or c.community_id = p_community)))
      and (c.status = 'finished' or d.status <> 'closed')
    order by d.starts_at desc, c.id limit 10) x), '[]'::jsonb);
end $$;

-- The club ladder: members only, in order. Places are counted again without people who left.
create or replace function public.club_ladder_list(p_community uuid)
returns table (play_format text, player_id uuid, name text, place bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_community_member(p_community, auth.uid()) then raise exception 'community: only members of this club can see it' using errcode = '42501'; end if;
  return query
  select l.play_format, l.player_id, p.display_name, row_number() over (partition by l.play_format order by l.place, l.player_id)
  from public.club_ladder l join public.profiles p on p.id = l.player_id
  where l.community_id = p_community and public.is_community_member(p_community, l.player_id) order by 1, 4;
end $$;

-- ── Access ───────────────────────────────────────────────────────────────
revoke all on function public.lock_starting_skills(), public.in_rival_club(uuid, uuid), public.entry_club(public.competitions, text), public.leave_lineup(), public.ladder_advance(uuid),
  public.ladder_game_over(), public.ladder_finished(), public.ladder_played(uuid, uuid), public.entry_deleted() from public, anon, authenticated;
revoke all on function public.create_club_match(uuid, uuid, text), public.answer_club_match(uuid, boolean), public.set_club_lineup(uuid, text, uuid[]), public.start_ladder(uuid, text, uuid[]),
  public.start_ladder_round(uuid, smallint, jsonb), public.club_matches(uuid), public.club_ladder_list(uuid) from public, anon;
grant execute on function public.create_club_match(uuid, uuid, text), public.answer_club_match(uuid, boolean), public.set_club_lineup(uuid, text, uuid[]), public.start_ladder(uuid, text, uuid[]),
  public.start_ladder_round(uuid, smallint, jsonb), public.club_matches(uuid), public.club_ladder_list(uuid) to authenticated;

-- The app sees the new functions right away.
notify pgrst, 'reload schema';

-- Check: shows "OK" once the update is in place.
select case when to_regclass('public.club_ladder') is not null and to_regprocedure('public.create_club_match(uuid, uuid, text)') is not null
       and to_regprocedure('public.start_ladder_round(uuid, smallint, jsonb)') is not null
       and exists (select 1 from pg_trigger t where t.tgname = 'lock_starting_skills' and not t.tgisinternal)
       and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.competition(uuid)') and p.prosrc like '%rival_answer%')
       then 'OK' else 'NOT UPDATED' end as "Update 24";
