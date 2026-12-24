-- PicklePro update 22: friendly competitions (leveling games and round robin).
-- Paste the whole file into Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Needs updates 20 and 21. Nothing already saved is changed or deleted. Safe to run more than once.
-- Same content as supabase/migrations/20261227090000_friendly_competitions.sql.

do $$ begin
  if to_regclass('public.pairing_players') is null or to_regprocedure('public.tidy_club_after_deletion()') is null then
    raise exception 'Update 20 or 21 is missing, or this is not the PicklePro database. Nothing was changed.';
  end if;
end $$;

-- ── Tables ───────────────────────────────────────────────────────────────
create table if not exists public.competitions (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  community_session_id uuid not null references public.community_sessions (id) on delete cascade,
  kind text not null check (kind in ('leveling', 'round_robin')),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  -- Leveling games follow what the players picked in the queue.
  play_format text check (play_format in ('singles', 'doubles')),
  status text not null check (status in ('signup', 'live', 'finished')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint competitions_format check ((kind = 'round_robin') = (play_format is not null))
);
create index if not exists competitions_day on public.competitions (community_session_id, status);
create unique index if not exists competitions_one_leveling on public.competitions (community_session_id) where kind = 'leveling' and status = 'live';

create table if not exists public.competition_entries (
  competition_id uuid not null references public.competitions (id) on delete cascade,
  player_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'withdrawn')),
  joined_at timestamptz not null default now(),
  primary key (competition_id, player_id)
);
create index if not exists competition_entries_player on public.competition_entries (player_id);

alter table public.competitions enable row level security;
alter table public.competition_entries enable row level security;
revoke all on public.competitions, public.competition_entries from anon, authenticated;
grant all on public.competitions, public.competition_entries to service_role;

-- Round robin games use the same table as queue games, so scores, Sessions and ratings work the same.
-- They wait as 'scheduled', without a court, until someone calls them.
alter table public.pairings add column if not exists competition_id uuid references public.competitions (id) on delete set null;
alter table public.pairings add column if not exists round_no smallint;
alter table public.pairings add column if not exists match_no smallint;
create index if not exists pairings_competition on public.pairings (competition_id) where competition_id is not null;
alter table public.pairings alter column court_no drop not null;
alter table public.pairings drop constraint if exists pairings_status_check;
alter table public.pairings add constraint pairings_status_check check (status in ('scheduled', 'called', 'playing', 'reported', 'confirmed', 'void'));
alter table public.pairings drop constraint if exists pairings_court;
alter table public.pairings add constraint pairings_court check (court_no is not null or status in ('scheduled', 'void'));
-- The level each player had when the game was called.
alter table public.pairing_players add column if not exists level text check (level in ('beginner', 'novice', 'intermediate', 'advanced'));
-- Leveling games before this moment no longer count: the level was set, or a suggestion was decided.
alter table public.community_members add column if not exists level_checked_at timestamptz not null default now();

-- ── Levels ───────────────────────────────────────────────────────────────
create or replace function public.level_rank(p_level text) returns integer
language sql immutable set search_path = '' as $$
  select array_position(array['beginner', 'novice', 'intermediate', 'advanced'], p_level)
$$;

-- Each member's last 5 leveling games that count. Winning 4 of 5 suggests one level up, losing 4 of 5 one level down.
-- Beating a lower-rated side or losing to a higher-rated one is expected, so it does not count either way.
create or replace function public.level_progress(p_community uuid)
returns table (player_id uuid, level text, games integer, won integer, suggested_level text)
language sql stable security definer set search_path = '' as $$
  with results as (
    select m.player_id, m.level, g.id, g.finished_at,
           case mine.side when 'a' then g.score_a > g.score_b else g.score_b > g.score_a end as win,
           (select sum(public.level_rank(x.level)) from public.pairing_players x where x.pairing_id = g.id and x.side = mine.side)
           - (select sum(public.level_rank(x.level)) from public.pairing_players x where x.pairing_id = g.id and x.side <> mine.side) as edge
    from public.community_members m
    join public.pairing_players mine on mine.player_id = m.player_id
    join public.pairings g on g.id = mine.pairing_id and g.status = 'confirmed' and g.score_a is not null and g.called_at > m.level_checked_at
    join public.competitions c on c.id = g.competition_id and c.kind = 'leveling' and c.community_id = p_community
    where m.community_id = p_community and m.status = 'active'
  ), latest as (
    select r.*, row_number() over (partition by r.player_id order by r.finished_at desc, r.id) as n
    from results r where (r.win and r.edge <= 0) or (not r.win and r.edge >= 0)
  ), tally as (
    select l.player_id, l.level, count(*)::integer as games, (count(*) filter (where l.win))::integer as won
    from latest l where l.n <= 5 group by l.player_id, l.level
  )
  select t.player_id, t.level, t.games, t.won,
         case when t.games = 5 and t.won >= 4 then (array['novice', 'intermediate', 'advanced'])[public.level_rank(t.level)]
              when t.games = 5 and t.won <= 1 then (array[null, 'beginner', 'novice', 'intermediate'])[public.level_rank(t.level)] end
  from tally t
$$;

-- Organizers see everyone with leveling games; other members only themselves.
create or replace function public.club_levels(p_community uuid)
returns table (player_id uuid, display_name text, level text, games integer, won integer, suggested_level text)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if not public.is_community_member(p_community, me) then
    raise exception 'community: only members of this club can see it' using errcode = '42501';
  end if;
  return query
  select l.player_id, p.display_name, l.level, l.games, l.won, l.suggested_level
  from public.level_progress(p_community) l join public.profiles p on p.id = l.player_id
  where l.player_id = me or public.is_community_member(p_community, me, true)
  order by (l.suggested_level is null), p.display_name;
end $$;

-- Organizer: use the suggested level, or keep the current one. Either way the count starts again.
create or replace function public.decide_level(p_community uuid, p_player uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  next_level text;
begin
  perform 1 from public.communities c where c.id = p_community for update;
  if not public.is_community_member(p_community, me, true) then
    raise exception 'community: only an organizer can do that' using errcode = '42501';
  end if;
  select l.suggested_level into next_level from public.level_progress(p_community) l where l.player_id = p_player;
  if next_level is null or p_accept is null then
    raise exception 'community: there is no level change to decide for that player' using errcode = 'P0001';
  end if;
  update public.community_members m set level = case when p_accept then next_level else m.level end, level_checked_at = clock_timestamp()
   where m.community_id = p_community and m.player_id = p_player;
end $$;

-- ── Setting up a competition ─────────────────────────────────────────────
-- Finds the competition and locks its play day.
create or replace function public.lock_competition(p_competition uuid, p_run boolean) returns public.competitions
language plpgsql security definer set search_path = '' as $$
declare
  c public.competitions;
begin
  select * into c from public.competitions x where x.id = p_competition;
  if not found then raise exception 'community: that competition is gone' using errcode = 'P0002'; end if;
  perform public.lock_play_day(c.community_session_id, p_run);
  select * into c from public.competitions x where x.id = p_competition;
  if not found then raise exception 'community: that competition is gone' using errcode = 'P0002'; end if;
  return c;
end $$;

-- Whether this player is in a round robin being played that day.
create or replace function public.in_live_round_robin(p_day uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.competitions c join public.competition_entries e on e.competition_id = c.id
                 where c.community_session_id = p_day and c.kind = 'round_robin' and c.status = 'live' and e.player_id = p_player and e.status = 'active')
$$;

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
  if p_kind is distinct from 'round_robin' or p_format is null or p_format not in ('singles', 'doubles') then
    raise exception 'community: pick a kind of competition, and singles or doubles' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'community: give the round robin a name of up to 60 characters' using errcode = '22023';
  end if;
  if (select count(*) from public.competitions c where c.community_session_id = p_day and c.kind = 'round_robin') >= 6 then
    raise exception 'community: a play day can have up to 6 round robins' using errcode = 'P0001';
  end if;
  insert into public.competitions (community_id, community_session_id, kind, name, play_format, status, created_by)
  values (d.community_id, p_day, 'round_robin', btrim(p_name), p_format, 'signup', auth.uid()) returning id into new_id;
  return new_id;
end $$;

create or replace function public.join_competition(p_competition uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.competitions := public.lock_competition(p_competition, false);
begin
  if c.kind <> 'round_robin' or c.status <> 'signup' then
    raise exception 'community: sign-up for this competition is over' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.community_sessions d where d.id = c.community_session_id and d.queuemaster_id = me) then
    raise exception 'community: the queuemaster does not play that day' using errcode = 'P0001';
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

-- Yourself, or anyone when you run the day. Finished games stay in the standings; the ones left are cancelled.
create or replace function public.leave_competition(p_competition uuid, p_player uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.competitions := public.lock_competition(p_competition, p_player is distinct from auth.uid());
begin
  if c.status = 'finished' then raise exception 'community: this competition is finished' using errcode = 'P0001'; end if;
  if c.status = 'signup' then
    delete from public.competition_entries e where e.competition_id = c.id and e.player_id = p_player;
    return;
  end if;
  if exists (select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
             where g.competition_id = c.id and pp.player_id = p_player and g.status in ('called', 'playing')) then
    raise exception 'community: finish the game on court first' using errcode = 'P0001';
  end if;
  update public.competition_entries e set status = 'withdrawn' where e.competition_id = c.id and e.player_id = p_player;
  update public.pairings g set status = 'void', finished_at = now() where g.competition_id = c.id and g.status = 'scheduled'
    and exists (select 1 from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = p_player);
end $$;

-- Whoever runs the day starts the round robin with the schedule they saw: [{"round": 1, "a": [player], "b": [player]}, ...].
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
  if c.kind <> 'round_robin' or c.status <> 'signup' then
    raise exception 'community: this competition has already started' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.community_sessions d where d.id = c.community_session_id and d.status = 'open') then
    raise exception 'community: open check-in for this play day first' using errcode = 'P0001';
  end if;
  if (select count(*) from public.competition_entries e where e.competition_id = c.id) < (case c.play_format when 'singles' then 3 else 4 end) then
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
    select new_id, m.player_id, case when m.player_id = any (side_a) then 'a' else 'b' end, c.community_id, m.level
    from public.community_members m join public.competition_entries e on e.player_id = m.player_id and e.competition_id = c.id
    where m.community_id = c.community_id and m.status = 'active' and m.player_id = any (side_a || side_b);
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
     or (c.play_format = 'singles' and exists (select 1 from public.pairings g
             join public.pairing_players a on a.pairing_id = g.id and a.side = 'a' join public.pairing_players b on b.pairing_id = g.id and b.side = 'b'
             where g.competition_id = c.id group by least(a.player_id, b.player_id), greatest(a.player_id, b.player_id) having count(*) > 1)) then
    raise exception 'community: that schedule is not possible' using errcode = '22023';
  end if;
  update public.competitions x set status = 'live' where x.id = c.id;
  -- Their games come from the round robin now. A queue game already on court can finish.
  update public.queue_entries q set status = 'left' where q.community_session_id = c.community_session_id and q.status in ('waiting', 'held')
    and q.player_id in (select e.player_id from public.competition_entries e where e.competition_id = c.id);
end $$;

-- Whoever runs the day: send a scheduled game to a free court, in any order.
create or replace function public.call_match(p_pairing uuid, p_court smallint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings := public.lock_pairing(p_pairing);
  d public.community_sessions := public.lock_play_day(g.community_session_id, true);
begin
  if g.status <> 'scheduled' then raise exception 'community: that game was already called' using errcode = 'P0001'; end if;
  if d.status <> 'open' then raise exception 'community: this play day is not open' using errcode = 'P0001'; end if;
  if p_court is null or p_court not between 1 and d.court_count then
    raise exception 'community: pick one of the courts' using errcode = '22023';
  end if;
  if exists (select 1 from public.pairings x where x.community_session_id = d.id and x.court_no = p_court and x.status in ('called', 'playing')) then
    raise exception 'community: there is already a game on that court' using errcode = 'P0001';
  end if;
  if (select count(*) from public.pairing_players pp where pp.pairing_id = g.id) <> (case g.play_format when 'singles' then 2 else 4 end) then
    raise exception 'community: a player in that game is no longer here' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.pairings x join public.pairing_players o on o.pairing_id = x.id join public.pairing_players pp on pp.player_id = o.player_id
             where x.community_session_id = d.id and x.status in ('called', 'playing') and pp.pairing_id = g.id) then
    raise exception 'community: a player in that game is still on another court' using errcode = 'P0001';
  end if;
  update public.pairings x set status = 'called', court_no = p_court, called_by = auth.uid(), called_at = now() where x.id = g.id;
end $$;

-- Whoever runs the day: change partners or bring in someone who rests that round, before the game is called.
-- If the other player has a game later in the same round, the two trade places.
create or replace function public.swap_match_player(p_pairing uuid, p_out uuid, p_in uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings := public.lock_pairing(p_pairing);
  here public.pairing_players;
  there public.pairing_players;
  other_status text;
begin
  perform public.lock_play_day(g.community_session_id, true);
  if g.status <> 'scheduled' then raise exception 'community: only a game that was not called yet can be changed' using errcode = 'P0001'; end if;
  if g.play_format = 'singles' then raise exception 'community: in singles everyone plays everyone, so players cannot be swapped' using errcode = 'P0001'; end if;
  select * into here from public.pairing_players pp where pp.pairing_id = g.id and pp.player_id = p_out;
  if not found then raise exception 'community: that player is not in this game' using errcode = '22023'; end if;
  if not exists (select 1 from public.competition_entries e where e.competition_id = g.competition_id and e.player_id = p_in and e.status = 'active') or p_in = p_out then
    raise exception 'community: pick another player in this round robin' using errcode = '22023';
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
  select g.id, p_in, here.side, m.community_id, m.level from public.competitions c
  join public.community_members m on m.community_id = c.community_id and m.player_id = p_in where c.id = g.competition_id;
end $$;

-- Cancel a sign-up, end a round robin early or on time, or turn leveling games off. Games already played keep their results.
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
  if c.kind = 'round_robin' then
    update public.pairings g set status = 'void', finished_at = now() where g.competition_id = c.id and g.status in ('scheduled', 'called');
  end if;
end $$;

-- ── Changes to the play day and queue functions of update 20 ─────────────
-- As before, and also: out of any round robin that day.
create or replace function public.leave_play_days(p_community uuid, p_player uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.community_sessions d where d.community_id = p_community and d.status <> 'closed' order by d.id for update;
  if exists (select 1 from public.queue_entries q join public.community_sessions d on d.id = q.community_session_id
             where d.community_id = p_community and d.status <> 'closed' and q.player_id = p_player and q.status in ('called', 'playing')) then
    raise exception 'community: finish the game on court first' using errcode = 'P0001';
  end if;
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
  update public.community_sessions d set queuemaster_id = null
   where d.community_id = p_community and d.queuemaster_id = p_player and d.status <> 'closed';
end $$;

-- As before; setting a level starts the count of leveling games again.
create or replace function public.set_community_member(p_community uuid, p_player uuid, p_role text default null, p_level text default null, p_status text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  m public.community_members;
begin
  perform 1 from public.communities c where c.id = p_community for update;
  if not public.is_community_member(p_community, me, true) then
    raise exception 'community: only an organizer can do that' using errcode = '42501';
  end if;
  select * into m from public.community_members x where x.community_id = p_community and x.player_id = p_player;
  if not found or m.status = 'left' then
    raise exception 'community: that player is not in this club' using errcode = 'P0002';
  end if;
  if coalesce(p_role, m.role) not in ('member', 'organizer') or coalesce(p_level, m.level) not in ('beginner', 'novice', 'intermediate', 'advanced')
     or coalesce(p_status, m.status) not in ('active', 'removed') then
    raise exception 'community: that change is not possible' using errcode = '22023';
  end if;
  if p_player = me and (p_role = 'member' or p_status = 'removed') then
    raise exception 'community: another organizer has to change that for you' using errcode = 'P0001';
  end if;
  if p_status = 'removed' and m.status = 'active' then perform public.leave_play_days(p_community, p_player); end if;
  update public.community_members x set level = coalesce(p_level, x.level), level_checked_at = case when p_level is null then x.level_checked_at else clock_timestamp() end, status = coalesce(p_status, x.status),
         role = case when p_status = 'removed' then 'member' else coalesce(p_role, x.role) end
   where x.community_id = p_community and x.player_id = p_player;
end $$;

-- As before; closing the day also finishes its competitions.
create or replace function public.set_play_day(p_day uuid, p_status text default null, p_courts smallint default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_play_day(p_day, true);
begin
  if d.status = 'closed' then raise exception 'community: this play day is closed' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('open', 'closed') or p_courts is not null and p_courts not between 1 and 20 then
    raise exception 'community: that change is not possible' using errcode = '22023';
  end if;
  if exists (select 1 from public.pairings g where g.community_session_id = p_day and g.status in ('called', 'playing') and g.court_no > p_courts) then
    raise exception 'community: a game is still on a court you are taking away' using errcode = 'P0001';
  end if;
  update public.community_sessions x set status = coalesce(p_status, x.status), court_count = coalesce(p_courts, x.court_count) where x.id = p_day;
  if p_status = 'closed' then
    -- Games being played can still finish and get a score.
    update public.pairings g set status = 'void', finished_at = now() where g.community_session_id = p_day and g.status in ('called', 'scheduled');
    delete from public.competitions c where c.community_session_id = p_day and c.status = 'signup';
    update public.competitions c set status = 'finished', finished_at = now() where c.community_session_id = p_day and c.status = 'live';
    update public.queue_entries q set status = 'left' where q.community_session_id = p_day and q.status in ('waiting', 'held', 'called');
  end if;
end $$;

-- As before; someone in a round robin that day cannot be its queuemaster.
create or replace function public.set_queuemaster(p_day uuid, p_player uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_play_day(p_day, true);
begin
  if not public.is_community_member(d.community_id, auth.uid(), true) then
    raise exception 'community: only an organizer can name the queuemaster' using errcode = '42501';
  end if;
  if d.status = 'closed' then raise exception 'community: this play day is closed' using errcode = 'P0001'; end if;
  if p_player is not null and not public.is_community_member(d.community_id, p_player) then
    raise exception 'community: the queuemaster must be a member of the club' using errcode = '22023';
  end if;
  if exists (select 1 from public.queue_entries q where q.community_session_id = p_day and q.player_id = p_player and q.status in ('called', 'playing')) then
    raise exception 'community: that player is in a game right now' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.competitions c join public.competition_entries e on e.competition_id = c.id
             where c.community_session_id = p_day and c.status <> 'finished' and e.player_id = p_player and e.status = 'active') then
    raise exception 'community: that player is in a round robin that day' using errcode = 'P0001';
  end if;
  update public.queue_entries q set status = 'left' where q.community_session_id = p_day and q.player_id = p_player and q.status in ('waiting', 'held');
  update public.community_sessions x set queuemaster_id = p_player where x.id = p_day;
end $$;

-- As before; players in a round robin get their games from it.
create or replace function public.join_queue(p_day uuid, p_track text, p_format text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  d public.community_sessions := public.lock_play_day(p_day, false);
  new_id uuid;
begin
  if d.status <> 'open' then raise exception 'community: check-in is not open' using errcode = 'P0001'; end if;
  if d.queuemaster_id = me then
    raise exception 'community: the queuemaster does not play that day' using errcode = 'P0001';
  end if;
  if public.in_live_round_robin(p_day, me) then
    raise exception 'community: your games today come from the round robin' using errcode = 'P0001';
  end if;
  if p_track is null or p_track not in ('practice', 'competition') or p_format is null or p_format not in ('singles', 'doubles') then
    raise exception 'community: pick practice or competition, and singles or doubles' using errcode = '22023';
  end if;
  if exists (select 1 from public.queue_entries q where q.community_session_id = p_day and q.player_id = me and q.status <> 'left') then
    raise exception 'community: you are already in the queue' using errcode = 'P0001';
  end if;
  insert into public.queue_entries (community_session_id, player_id, track, play_format, position)
  select p_day, me, p_track, p_format, coalesce(max(q.position), 0) + 1 from public.queue_entries q where q.community_session_id = p_day
  returning id into new_id;
  return new_id;
end $$;

-- As before; competition games count as leveling games while those are on, and the levels are kept with the game.
create or replace function public.call_pairing(p_day uuid, p_court smallint, p_side_a uuid[], p_side_b uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  d public.community_sessions := public.lock_play_day(p_day, true);
  everyone uuid[] := coalesce(p_side_a, '{}') || coalesce(p_side_b, '{}');
  tracks text[];
  formats text[];
  found_ integer;
  new_id uuid;
begin
  if d.status <> 'open' then raise exception 'community: this play day is not open' using errcode = 'P0001'; end if;
  if p_court is null or p_court not between 1 and d.court_count then
    raise exception 'community: pick one of the courts' using errcode = '22023';
  end if;
  if exists (select 1 from public.pairings g where g.community_session_id = p_day and g.court_no = p_court and g.status in ('called', 'playing')) then
    raise exception 'community: there is already a game on that court' using errcode = 'P0001';
  end if;
  select count(*), array_agg(distinct q.track), array_agg(distinct q.play_format) into found_, tracks, formats
    from public.queue_entries q where q.community_session_id = p_day and q.status = 'waiting' and q.player_id = any (everyone);
  if found_ = 0 or found_ <> cardinality(everyone) then
    raise exception 'community: someone in that game is no longer waiting. Try again' using errcode = 'P0001';
  end if;
  if cardinality(tracks) <> 1 or cardinality(formats) <> 1 then
    raise exception 'community: these players did not pick the same kind of game' using errcode = '22023';
  end if;
  if cardinality(p_side_a) <> cardinality(p_side_b) or cardinality(p_side_a) <> (case formats[1] when 'singles' then 1 else 2 end) then
    raise exception 'community: singles needs 2 players and doubles needs 4' using errcode = '22023';
  end if;
  insert into public.pairings (community_session_id, court_no, track, play_format, called_by, competition_id)
  values (p_day, p_court, tracks[1], formats[1], auth.uid(), case when tracks[1] = 'competition' then
    (select c.id from public.competitions c where c.community_session_id = p_day and c.kind = 'leveling' and c.status = 'live') end) returning id into new_id;
  insert into public.pairing_players (pairing_id, player_id, side, community_id, level)
  select new_id, p, case when p = any (p_side_a) then 'a' else 'b' end, d.community_id, m.level
  from unnest(everyone) p left join public.community_members m on m.community_id = d.community_id and m.player_id = p;
  update public.queue_entries q set status = 'called' where q.community_session_id = p_day and q.status = 'waiting' and q.player_id = any (everyone);
  return new_id;
end $$;

-- As before; a round robin game goes back to the schedule instead.
create or replace function public.call_off_pairing(p_pairing uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  g public.pairings := public.lock_pairing(p_pairing);
  mine boolean := exists (select 1 from public.pairing_players pp where pp.pairing_id = p_pairing and pp.player_id = me);
  closed boolean := exists (select 1 from public.community_sessions d where d.id = g.community_session_id and d.status = 'closed');
begin
  if g.status not in ('called', 'playing') or (g.status = 'playing' and not public.can_run_play_day(g.community_session_id, me)) then
    raise exception 'community: that game can no longer be called off' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.competitions c where c.id = g.competition_id and c.kind = 'round_robin' and c.status = 'live') and not closed then
    update public.pairings x set status = 'scheduled', court_no = null, started_at = null where x.id = p_pairing;
    return;
  end if;
  update public.pairings x set status = 'void', finished_at = now() where x.id = p_pairing;
  update public.queue_entries q set status = case when closed then 'left' else 'waiting' end,
         position = case when mine and q.player_id = me then (select max(y.position) + 1 from public.queue_entries y where y.community_session_id = g.community_session_id) else q.position end
   where q.community_session_id = g.community_session_id and q.status in ('called', 'playing')
     and q.player_id in (select pp.player_id from public.pairing_players pp where pp.pairing_id = p_pairing);
end $$;

-- As before; round robin games are changed in their schedule, not with players from the queue.
create or replace function public.swap_pairing_player(p_pairing uuid, p_out uuid, p_in uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings := public.lock_pairing(p_pairing);
  side_out text;
  side_in text;
begin
  if not public.can_run_play_day(g.community_session_id, auth.uid()) then
    raise exception 'community: only an organizer or the queuemaster can do that' using errcode = '42501';
  end if;
  if g.status not in ('called', 'playing') then raise exception 'community: that game is already over' using errcode = 'P0001'; end if;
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
  update public.queue_entries q set status = g.status where q.community_session_id = g.community_session_id and q.player_id = p_in
    and q.status in ('waiting', 'held') and q.track = g.track and q.play_format = g.play_format;
  if not found then
    raise exception 'community: pick someone waiting for the same kind of game' using errcode = '22023';
  end if;
  update public.queue_entries q set status = 'waiting' where q.community_session_id = g.community_session_id and q.player_id = p_out and q.status = g.status;
  insert into public.pairing_players (pairing_id, player_id, side, community_id, level)
  select p_pairing, p_in, side_out, pp.community_id, m.level from public.pairing_players pp
  left join public.community_members m on m.community_id = pp.community_id and m.player_id = p_in where pp.pairing_id = p_pairing and pp.player_id = p_out;
  delete from public.pairing_players pp where pp.pairing_id = p_pairing and pp.player_id = p_out;
end $$;

-- As before; the saved session says which competition the game was part of.
create or replace function public.save_pairing_sessions(p_pairing uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  new_id uuid;
begin
  for r in
    select g.*, pp.player_id, pp.side, d.play_on, c.name as club, comp.kind as comp_kind, comp.name as comp_name,
           case pp.side when 'a' then g.score_a else g.score_b end as own, case pp.side when 'a' then g.score_b else g.score_a end as other
    from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
    join public.community_sessions d on d.id = g.community_session_id join public.communities c on c.id = d.community_id
    left join public.competitions comp on comp.id = g.competition_id
    where g.id = p_pairing and g.status = 'confirmed'
  loop
    continue when exists (select 1 from public.sessions s where s.pairing_id = p_pairing and s.owner_id = r.player_id);
    insert into public.sessions (owner_id, title, session_date, session_context, play_format, performance_scope, review_mode,
                                 match_result, match_score, actual_start_at, actual_end_at, pairing_id)
    values (r.player_id, left(case r.comp_kind when 'round_robin' then btrim(r.comp_name) || ' at ' when 'leveling' then 'Leveling game at ' else 'Open play at ' end || r.club, 120), r.play_on,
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

-- As before, with the competitions of each day.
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
        'is_queuemaster', d.queuemaster_id is not distinct from me,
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

-- As before, with the competitions of the day. Games still in a schedule are shown on the competition itself.
create or replace function public.play_day(p_day uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  out jsonb;
begin
  select jsonb_build_object(
    'id', d.id, 'community_id', d.community_id, 'club', c.name, 'starts_at', d.starts_at, 'court_count', d.court_count, 'status', d.status,
    'queuemaster_id', d.queuemaster_id, 'queuemaster_name', (select p.display_name from public.profiles p where p.id = d.queuemaster_id),
    'level', m.level, 'is_organizer', m.role = 'organizer', 'can_run', public.can_run_play_day(d.id, me),
    'competitions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'name', x.name, 'play_format', x.play_format, 'status', x.status,
        'players', (select count(*) from public.competition_entries e where e.competition_id = x.id and e.status = 'active'),
        'joined', exists (select 1 from public.competition_entries e where e.competition_id = x.id and e.player_id = me and e.status = 'active'))
        order by x.created_at) from public.competitions x where x.community_session_id = d.id), '[]'::jsonb),
    'queue', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'player_id', q.player_id, 'name', p.display_name,
        'level', coalesce(cm.level, 'beginner'), 'track', q.track, 'play_format', q.play_format, 'status', q.status,
        'games_waited', (select count(*) from public.pairings g where g.community_session_id = d.id and g.status not in ('void', 'scheduled') and g.called_at > q.joined_at))
        order by q.position, q.joined_at)
      from public.queue_entries q join public.profiles p on p.id = q.player_id
      left join public.community_members cm on cm.community_id = d.community_id and cm.player_id = q.player_id
      where q.community_session_id = d.id and q.status in ('waiting', 'held')), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'court_no', g.court_no, 'track', g.track, 'play_format', g.play_format,
        'status', g.status, 'score_a', g.score_a, 'score_b', g.score_b, 'reported_side', g.reported_side,
        'competition_id', g.competition_id, 'round_no', g.round_no,
        'players', (select jsonb_agg(jsonb_build_object('player_id', pp.player_id, 'name', p.display_name, 'side', pp.side, 'level', coalesce(cm.level, 'beginner'),
            'session_id', case when g.status = 'confirmed' and exists (select 1 from public.pairing_players i where i.pairing_id = g.id and i.player_id = me)
              then (select s.id from public.sessions s where s.pairing_id = g.id and s.owner_id = pp.player_id) end)
            order by pp.side, p.display_name)
          from public.pairing_players pp join public.profiles p on p.id = pp.player_id
          left join public.community_members cm on cm.community_id = d.community_id and cm.player_id = pp.player_id
          where pp.pairing_id = g.id))
        order by case when g.status in ('called', 'playing') then 0 else 1 end, case when g.status in ('called', 'playing') then g.court_no end, g.called_at desc)
      from public.pairings g where g.community_session_id = d.id and g.status not in ('void', 'scheduled')), '[]'::jsonb))
  into out
  from public.community_sessions d join public.communities c on c.id = d.community_id
  join public.community_members m on m.community_id = d.community_id and m.player_id = me and m.status = 'active'
  where d.id = p_day;
  if out is null then
    raise exception 'community: only members of this club can see it' using errcode = '42501';
  end if;
  return out;
end $$;

-- ── What the app shows ───────────────────────────────────────────────────
-- One round robin: who is in it, every game, and what the caller may do. `busy` are players on any court right now.
create or replace function public.competition(p_competition uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  out jsonb;
begin
  select jsonb_build_object(
    'id', c.id, 'kind', c.kind, 'name', c.name, 'play_format', c.play_format, 'status', c.status,
    'community_id', c.community_id, 'club', club.name, 'day_id', d.id, 'day_status', d.status, 'starts_at', d.starts_at, 'court_count', d.court_count,
    'can_run', public.can_run_play_day(d.id, me), 'is_queuemaster', d.queuemaster_id is not distinct from me,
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
revoke all on function public.level_rank(text), public.level_progress(uuid), public.lock_competition(uuid, boolean),
  public.in_live_round_robin(uuid, uuid) from public, anon, authenticated;
revoke all on function public.club_levels(uuid), public.decide_level(uuid, uuid, boolean), public.create_competition(uuid, text, text, text),
  public.join_competition(uuid), public.leave_competition(uuid, uuid), public.start_competition(uuid, jsonb), public.call_match(uuid, smallint),
  public.swap_match_player(uuid, uuid, uuid), public.finish_competition(uuid), public.competition(uuid) from public, anon;
grant execute on function public.club_levels(uuid), public.decide_level(uuid, uuid, boolean), public.create_competition(uuid, text, text, text),
  public.join_competition(uuid), public.leave_competition(uuid, uuid), public.start_competition(uuid, jsonb), public.call_match(uuid, smallint),
  public.swap_match_player(uuid, uuid, uuid), public.finish_competition(uuid), public.competition(uuid) to authenticated;

-- The app sees the new functions right away.
notify pgrst, 'reload schema';

-- Check: shows "OK" once the update is in place.
select case when to_regclass('public.competitions') is not null and to_regprocedure('public.competition(uuid)') is not null
             and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.play_day(uuid)') and p.prosrc like '%public.competitions%')
             and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'community_members' and column_name = 'level_checked_at')
       then 'OK' else 'NOT UPDATED' end as "Update 22";
