-- PicklePro updates 18, 19 and 20 in one paste.
-- Supabase Dashboard -> SQL Editor -> New query -> paste everything -> Run.
-- Nothing already saved is changed or deleted. Safe to run more than once.
-- If anything fails, stop and send the red error: nothing is applied halfway.

-- Stops here, before changing anything, if this is the wrong project or an earlier update is missing.
do $$ begin
  if to_regclass('public.sessions') is null or to_regclass('public.profiles') is null then
    raise exception 'This is not the PicklePro database. Check the project at the top of the page.';
  end if;
  if to_regclass('public.game_tags') is null or to_regclass('public.buddies') is null or to_regclass('public.peer_ratings') is null
     or to_regprocedure('public.self_skill_keys()') is null or to_regprocedure('public.game_tag_can_view(uuid)') is null
     or to_regprocedure('public.buddy_level(text)') is null then
    raise exception 'An update before 18 is missing. Run supabase/scripts/check_database.sql to see which one.';
  end if;
end $$;

-- ═══════════════ Update 18 ═══════════════
-- PicklePro update 18: practice and competition tracks, quick check-in, goals per track.
-- Paste the whole file into Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Only adds things: nothing already saved is changed or deleted. Safe to run more than once.
-- Same content as supabase/migrations/20261223090000_tracks_checkin_goals.sql.

-- ── Track of each session ────────────────────────────────────────────────
-- Worked out from the session's type, so old sessions are sorted by themselves and the two
-- can never disagree. Same rule as sessionTrack() in src/lib/coaching/tracks.ts.
alter table public.sessions add column if not exists track text generated always as (
  case
    when session_context = 'tournament' then 'competition'
    when session_context in ('practice', 'drill') or play_format in ('wall_practice', 'ball_machine', 'drill_other') then 'practice'
    else 'competition'
  end) stored;

-- ── Quick check-in ───────────────────────────────────────────────────────
-- Up to 3 skills that gave the player trouble. This is what happened, not a score.
-- self_assessments.ratings stays as history; the app no longer writes it.
alter table public.self_assessments add column if not exists trouble_skills text[] not null default '{}';
alter table public.self_assessments drop constraint if exists self_assessments_trouble_skills;
alter table public.self_assessments add constraint self_assessments_trouble_skills
  check (cardinality(trouble_skills) <= 3 and trouble_skills <@ public.self_skill_keys());

-- ── Goals, separate for each track ───────────────────────────────────────
create table if not exists public.player_goals (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  track text not null check (track in ('practice', 'competition')),
  -- partner_rating: 1-5 from people who played. court_test: the test's count. kitchen_share: percent from video.
  measure text not null check (measure in ('partner_rating', 'court_test', 'kitchen_share')),
  skill text check (skill = any (public.self_skill_keys())),
  from_value numeric(6, 2) not null check (from_value >= 0),
  target_value numeric(6, 2) not null,
  starts_on date not null default current_date,
  due_on date not null,
  status text not null default 'active' check (status in ('active', 'reached', 'ended')),
  created_at timestamptz not null default now(),
  constraint player_goals_target check (target_value > from_value),
  constraint player_goals_dates check (due_on > starts_on),
  constraint player_goals_skill check ((measure = 'kitchen_share') = (skill is null)),
  constraint player_goals_range check (case measure
    when 'partner_rating' then from_value >= 1 and target_value <= 5
    when 'kitchen_share' then target_value <= 100
    else target_value <= 500 end)
);
create index if not exists player_goals_player on public.player_goals (player_id, track, status);

-- At most 2 active goals per track.
create or replace function public.limit_active_goals() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'active' then
    perform pg_advisory_xact_lock(hashtextextended('player_goals:' || new.player_id::text || new.track, 0));
    if (select count(*) from public.player_goals g
        where g.player_id = new.player_id and g.track = new.track and g.status = 'active' and g.id <> new.id) >= 2 then
      raise exception 'You can have 2 active goals in each track.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists player_goals_limit on public.player_goals;
create trigger player_goals_limit before insert or update on public.player_goals
  for each row execute function public.limit_active_goals();

-- Only the player sees or changes their goals.
alter table public.player_goals enable row level security;
drop policy if exists player_goals_own on public.player_goals;
create policy player_goals_own on public.player_goals for all to authenticated
  using (player_id = (select auth.uid())) with check (player_id = (select auth.uid()));
revoke all on public.player_goals from anon, authenticated;
grant select, insert, update, delete on public.player_goals to authenticated;
grant all on public.player_goals to service_role;

-- ═══════════════ Update 19 ═══════════════
-- PicklePro update 19: players who were in a game can rate it and suggest video corrections.
-- Paste the whole file into Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Needs update 18. Nothing already saved is changed or deleted. Safe to run more than once.
-- Same content as supabase/migrations/20261224090000_players_rate_and_correct.sql.
-- ── Rating ───────────────────────────────────────────────────────────────
-- Before: a linked partner, for the skills in a live share. Now: anyone who played, any skill.
create or replace function public.partner_can_rate(p_session_id uuid, p_skill text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_skill = any (public.self_skill_keys()) and public.game_tag_can_view(p_session_id)
$$;

create or replace function public.rate_shared_skill(p_session_id uuid, p_skill text, p_rating smallint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.partner_check_caller();
begin
  if not public.game_tag_can_view(p_session_id) then
    raise exception 'partners: only players who played in this game can rate it' using errcode = '42501';
  end if;
  if p_skill is null or not (p_skill = any (public.self_skill_keys())) then
    raise exception 'partners: that is not a skill you can rate' using errcode = '22023';
  end if;
  if p_rating is null then
    delete from public.peer_ratings where session_id = p_session_id and author_id = me and skill = p_skill;
    return;
  end if;
  if p_rating not between 1 and 5 then
    raise exception 'partners: ratings go from 1 to 5' using errcode = '22023';
  end if;
  insert into public.peer_ratings (session_id, owner_id, author_id, skill, rating)
  select s.id, s.owner_id, me, p_skill, p_rating from public.sessions s where s.id = p_session_id
  on conflict (session_id, author_id, skill) do update set rating = excluded.rating, updated_at = now();
end $$;

-- Owners see every rating of their game; players who rated it see their own.
create or replace function public.session_peer_ratings(p_session_id uuid)
returns table (author_id uuid, author_name text, mine boolean, skill text, rating smallint, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  is_owner boolean;
begin
  if me is null then
    raise exception 'partners: sign in first' using errcode = '42501';
  end if;
  is_owner := exists (select 1 from public.sessions s where s.id = p_session_id and s.owner_id = me);
  if not is_owner and not public.partner_can_view(p_session_id) and not public.game_tag_can_view(p_session_id) then
    raise exception 'partners: this session is not shared with you' using errcode = '42501';
  end if;
  return query
  select pr.author_id, a.display_name, pr.author_id = me, pr.skill, pr.rating, pr.updated_at
  from public.peer_ratings pr join public.profiles a on a.id = pr.author_id
  where pr.session_id = p_session_id and (is_owner or (pr.author_id = me and public.partner_can_rate(p_session_id, pr.skill)))
  order by a.display_name, array_position(public.self_skill_keys(), pr.skill);
end $$;

-- A partner still tags a comment only with a skill the owner asked about, whether or not they played.
create or replace function public.peer_note_skill_ok(p_session_id uuid, p_skill text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_skill is null or exists (select 1 from public.report_shares rs
    where rs.session_id = p_session_id and rs.partner_id = auth.uid() and p_skill = any (rs.focus_skills)
      and public.partners_linked(rs.owner_id, rs.partner_id))
$$;

-- As before, plus can_rate: whether this partner played in the game.
create or replace function public.shared_report(p_session_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  asked public.report_shares;
  out jsonb;
begin
  select * into asked from public.report_shares rs
   where rs.session_id = p_session_id and rs.partner_id = auth.uid() and public.partners_linked(rs.owner_id, rs.partner_id);
  if not found then
    raise exception 'partners: this session is not shared with you' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'session', jsonb_build_object('id', s.id, 'title', s.title, 'session_date', s.session_date,
      'session_context', s.session_context, 'play_format', s.play_format, 'owner_id', s.owner_id, 'owner_name', o.display_name),
    'focus_skills', to_jsonb(asked.focus_skills),
    'with_video', asked.with_video,
    'can_rate', public.game_tag_can_view(s.id),
    'my_ratings', coalesce((select jsonb_object_agg(pr.skill, pr.rating) from public.peer_ratings pr
                             where pr.session_id = s.id and pr.author_id = auth.uid() and pr.skill = any (asked.focus_skills)), '{}'::jsonb),
    'result', case when asked.with_video then (select r.result from public.video_assets v
                 join public.analysis_jobs j on j.video_asset_id = v.id
                 join public.analysis_results r on r.job_id = j.id
                where v.session_id = s.id limit 1) end,
    'video_path', case when asked.with_video then (select v.storage_path from public.video_assets v
                    where v.session_id = s.id and v.upload_status = 'uploaded'
                      and v.raw_video_deleted_at is null and v.raw_video_deleting_at is null) end)
  into out
  from public.sessions s join public.profiles o on o.id = s.owner_id
  where s.id = p_session_id;
  return out;
end $$;

-- ── Corrections to the video result ──────────────────────────────────────
-- The video result itself is never edited: the original value is kept next to the correction,
-- and each correction belongs to one analysis run, because a new run finds players and shots again.
create table if not exists public.analysis_corrections (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  run_id uuid not null references public.analysis_runs (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  -- player_track: which person in the video is the owner. shot_label: what a shot was, or not a shot.
  -- rally_boundary: when a rally ended.
  kind text not null check (kind in ('player_track', 'shot_label', 'rally_boundary')),
  -- What is corrected, e.g. 'me', 'shot:24.13:3', 'rally:1'.
  target_key text not null,
  video_time_s numeric check (video_time_s between 0 and 36000),
  original_value jsonb not null,
  corrected_value jsonb not null,
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'dismissed')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  -- The owner says which player they are; shots and rallies are checked by someone else who played.
  constraint analysis_corrections_owner_kind check (author_id <> owner_id or kind = 'player_track')
);
create index if not exists analysis_corrections_owner on public.analysis_corrections (owner_id, status);
create index if not exists analysis_corrections_session on public.analysis_corrections (session_id, run_id);
-- One open suggestion per person for each thing, and one accepted correction for each thing.
create unique index if not exists analysis_corrections_one_open
  on public.analysis_corrections (run_id, author_id, target_key) where status = 'proposed';
create unique index if not exists analysis_corrections_one_accepted
  on public.analysis_corrections (run_id, target_key) where status = 'accepted';

alter table public.analysis_corrections enable row level security;
drop policy if exists analysis_corrections_read on public.analysis_corrections;
create policy analysis_corrections_read on public.analysis_corrections for select to authenticated
  using (owner_id = (select auth.uid()) or author_id = (select auth.uid()));
revoke all on public.analysis_corrections from anon, authenticated;
grant select on public.analysis_corrections to authenticated;
grant all on public.analysis_corrections to service_role;

-- Suggest a correction. The original value is read from the saved result, never from the caller.
--   player_track:   target {}                                      corrected {"track_id": 3}
--   shot_label:     target {"time_seconds": 24.13, "track_id": 3}  corrected {"shot_type": "drop"} or {"not_a_shot": true}
--   rally_boundary: target {"rally_index": 1}                      corrected {"end_s": 31}
-- The owner may only say which player they are, and that counts at once.
create or replace function public.suggest_correction(p_session_id uuid, p_kind text, p_target jsonb, p_corrected jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.partner_check_caller();
  owner uuid;
  run uuid;
  res jsonb;
  item jsonb;
  key_ text;
  at_ numeric;
  original jsonb;
  corrected jsonb;
  next_start numeric;
  new_id uuid;
begin
  select s.owner_id into owner from public.sessions s where s.id = p_session_id;
  if owner is null or (owner <> me and not public.game_tag_can_view(p_session_id)) then
    raise exception 'corrections: only players who played in this game can correct its video' using errcode = '42501';
  end if;
  if owner = me and p_kind is distinct from 'player_track' then
    raise exception 'corrections: another player who was in the game corrects shots and rallies' using errcode = '42501';
  end if;
  select r.run_id, r.result into run, res from public.analysis_results r
   where r.session_id = p_session_id and r.run_id is not null order by r.created_at desc limit 1;
  if run is null then
    raise exception 'corrections: this game has no video result yet' using errcode = 'P0002';
  end if;

  if p_kind = 'player_track' then
    if jsonb_typeof(p_corrected -> 'track_id') is distinct from 'number' or not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(res -> 'players') = 'array' then res -> 'players' else '[]'::jsonb end) p
       where p -> 'player_id' = p_corrected -> 'track_id' and p -> 'on_court' = 'true'::jsonb) then
      raise exception 'corrections: pick one of the players found in the video' using errcode = '22023';
    end if;
    key_ := 'me';
    original := jsonb_build_object('track_id', res -> 'player_selection' -> 'track_id');
    corrected := jsonb_build_object('track_id', p_corrected -> 'track_id');

  elsif p_kind = 'shot_label' then
    select e into item from jsonb_array_elements(coalesce(nullif(res #> '{metrics,shot_classification,value,shots}', 'null'::jsonb), '[]'::jsonb)) e
     where e -> 'time_seconds' = p_target -> 'time_seconds'
       and coalesce(e -> 'hitter_track_id', 'null'::jsonb) = coalesce(p_target -> 'track_id', 'null'::jsonb)
     limit 1;
    if item is null then
      raise exception 'corrections: that shot is not in the video result' using errcode = 'P0002';
    end if;
    if p_corrected -> 'not_a_shot' = 'true'::jsonb then
      corrected := '{"not_a_shot": true}'::jsonb;
    elsif p_corrected ->> 'shot_type' in ('serve', 'return', 'drop', 'drive', 'volley', 'dink', 'overhead', 'lob') then
      corrected := jsonb_build_object('shot_type', p_corrected ->> 'shot_type');
    else
      raise exception 'corrections: pick what the shot was' using errcode = '22023';
    end if;
    at_ := (item ->> 'time_seconds')::numeric;
    key_ := 'shot:' || (item ->> 'time_seconds') || ':' || coalesce(item ->> 'hitter_track_id', '?');
    original := jsonb_build_object('time_seconds', item -> 'time_seconds', 'track_id', item -> 'hitter_track_id',
      'shot_type', coalesce(nullif(item -> 'public_shot_type', 'null'::jsonb), item -> 'shot_type'));

  elsif p_kind = 'rally_boundary' then
    select e into item from jsonb_array_elements(coalesce(nullif(res #> '{metrics,rally_segmentation,value,rallies}', 'null'::jsonb), '[]'::jsonb)) e
     where e -> 'rally_index' = p_target -> 'rally_index' limit 1;
    if item is null then
      raise exception 'corrections: that rally is not in the video result' using errcode = 'P0002';
    end if;
    select min((e ->> 'start_s')::numeric) into next_start
      from jsonb_array_elements(res #> '{metrics,rally_segmentation,value,rallies}') e
     where (e ->> 'start_s')::numeric > (item ->> 'start_s')::numeric;
    if jsonb_typeof(p_corrected -> 'end_s') is distinct from 'number'
       or (p_corrected ->> 'end_s')::numeric <= (item ->> 'start_s')::numeric
       or (p_corrected ->> 'end_s')::numeric > coalesce(next_start, 36000) then
      raise exception 'corrections: a rally ends after it starts and before the next one' using errcode = '22023';
    end if;
    at_ := round((p_corrected ->> 'end_s')::numeric, 2);
    key_ := 'rally:' || (item ->> 'rally_index');
    original := jsonb_build_object('rally_index', item -> 'rally_index', 'start_s', item -> 'start_s', 'end_s', item -> 'end_s');
    corrected := jsonb_build_object('end_s', at_);
  else
    raise exception 'corrections: that cannot be corrected' using errcode = '22023';
  end if;

  if owner = me then
    update public.analysis_corrections c set status = 'dismissed', responded_at = now()
     where c.run_id = run and c.target_key = key_ and c.status = 'accepted';
  else
    if (select count(*) from public.analysis_corrections c where c.session_id = p_session_id and c.author_id = me and c.status = 'proposed') >= 100 then
      raise exception 'corrections: you already have 100 corrections waiting on this game' using errcode = 'P0001';
    end if;
    delete from public.analysis_corrections c
     where c.run_id = run and c.author_id = me and c.target_key = key_ and c.status = 'proposed';
  end if;
  insert into public.analysis_corrections (session_id, run_id, owner_id, author_id, kind, target_key, video_time_s,
                                           original_value, corrected_value, status, responded_at)
  values (p_session_id, run, owner, me, p_kind, key_, at_, original, corrected,
          case when owner = me then 'accepted' else 'proposed' end, case when owner = me then now() end)
  returning id into new_id;
  return new_id;
end $$;

-- Owner: use a correction, or keep the video's result. Works on an accepted one too, to undo it.
create or replace function public.respond_correction(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.analysis_corrections;
begin
  select * into c from public.analysis_corrections x where x.id = p_id and x.owner_id = me for update;
  if not found then
    raise exception 'corrections: only the player whose game it is can answer a correction' using errcode = '42501';
  end if;
  if coalesce(p_accept, false) then
    update public.analysis_corrections x set status = 'dismissed', responded_at = now()
     where x.run_id = c.run_id and x.target_key = c.target_key and x.status = 'accepted' and x.id <> c.id;
  end if;
  update public.analysis_corrections x
     set status = case when coalesce(p_accept, false) then 'accepted' else 'dismissed' end, responded_at = now()
   where x.id = c.id;
end $$;

-- Author: take back a suggestion nobody has answered yet.
create or replace function public.withdraw_correction(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.analysis_corrections c where c.id = p_id and c.author_id = auth.uid() and c.status = 'proposed'
$$;

-- Corrections of the current video result. The owner sees all of them; everyone else who can open the
-- game sees the accepted ones and their own.
create or replace function public.session_corrections(p_session_id uuid)
returns table (id uuid, author_id uuid, author_name text, mine boolean, kind text, video_time_s numeric,
               original_value jsonb, corrected_value jsonb, status text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  is_owner boolean;
begin
  if me is null then raise exception 'corrections: sign in first' using errcode = '42501'; end if;
  is_owner := exists (select 1 from public.sessions s where s.id = p_session_id and s.owner_id = me);
  if not is_owner and not public.game_tag_can_view(p_session_id)
     and not exists (select 1 from public.report_shares rs where rs.session_id = p_session_id and rs.partner_id = me
                      and rs.with_video and public.partners_linked(rs.owner_id, me)) then
    raise exception 'corrections: this game is not shared with you' using errcode = '42501';
  end if;
  return query
  select c.id, c.author_id, a.display_name, c.author_id = me, c.kind, c.video_time_s,
         c.original_value, c.corrected_value, c.status, c.created_at
  from public.analysis_corrections c
  join public.analysis_results r on r.session_id = c.session_id and r.run_id = c.run_id
  join public.profiles a on a.id = c.author_id
  where c.session_id = p_session_id and (is_owner or c.author_id = me or c.status = 'accepted')
  order by c.video_time_s nulls first, c.created_at
  limit 500;
end $$;

revoke all on function public.partner_can_rate(uuid, text), public.rate_shared_skill(uuid, text, smallint),
  public.session_peer_ratings(uuid), public.peer_note_skill_ok(uuid, text), public.shared_report(uuid),
  public.suggest_correction(uuid, text, jsonb, jsonb), public.respond_correction(uuid, boolean),
  public.withdraw_correction(uuid), public.session_corrections(uuid) from public, anon;
grant execute on function public.partner_can_rate(uuid, text), public.rate_shared_skill(uuid, text, smallint),
  public.session_peer_ratings(uuid), public.shared_report(uuid),
  public.suggest_correction(uuid, text, jsonb, jsonb), public.respond_correction(uuid, boolean),
  public.withdraw_correction(uuid), public.session_corrections(uuid) to authenticated;

-- ═══════════════ Update 20 ═══════════════
-- PicklePro update 20: communities, play days, the queue, court pairings and scores.
-- Paste the whole file into Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Needs update 19. Nothing already saved is changed or deleted. Safe to run more than once.
-- Same content as supabase/migrations/20261225090000_community_queue.sql.
-- ── Tables ───────────────────────────────────────────────────────────────
create table if not exists public.communities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  home_court text check (char_length(home_court) <= 80),
  join_code text not null unique check (join_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.community_members (
  community_id uuid not null references public.communities (id) on delete cascade,
  player_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('member', 'organizer')),
  -- The level in this club: starts from the profile, and an organizer can change it.
  level text not null check (level in ('beginner', 'novice', 'intermediate', 'advanced')),
  status text not null default 'active' check (status in ('active', 'left', 'removed')),
  joined_at timestamptz not null default now(),
  primary key (community_id, player_id)
);
create index if not exists community_members_player on public.community_members (player_id, status);

-- One play day.
create table if not exists public.community_sessions (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  starts_at timestamptz not null,
  -- The date at the court, so games are saved on the right day in every time zone.
  play_on date not null,
  court_count smallint not null check (court_count between 1 and 20),
  -- Runs the queue that day without playing: never in the line.
  queuemaster_id uuid references public.profiles (id) on delete set null,
  status text not null default 'planned' check (status in ('planned', 'open', 'closed')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint community_sessions_date check (play_on between (starts_at at time zone 'utc')::date - 1 and (starts_at at time zone 'utc')::date + 1)
);
create index if not exists community_sessions_community on public.community_sessions (community_id, starts_at desc);

create table if not exists public.queue_entries (
  id uuid primary key default gen_random_uuid(),
  community_session_id uuid not null references public.community_sessions (id) on delete cascade,
  player_id uuid not null references public.profiles (id) on delete cascade,
  track text not null check (track in ('practice', 'competition')),
  play_format text not null check (play_format in ('singles', 'doubles')),
  status text not null default 'waiting' check (status in ('waiting', 'held', 'called', 'playing', 'left')),
  position numeric not null,
  joined_at timestamptz not null default now()
);
create unique index if not exists queue_entries_one_active on public.queue_entries (community_session_id, player_id) where status <> 'left';

create table if not exists public.pairings (
  id uuid primary key default gen_random_uuid(),
  community_session_id uuid not null references public.community_sessions (id) on delete cascade,
  court_no smallint not null check (court_no between 1 and 20),
  track text not null check (track in ('practice', 'competition')),
  play_format text not null check (play_format in ('singles', 'doubles')),
  status text not null default 'called' check (status in ('called', 'playing', 'reported', 'confirmed', 'void')),
  score_a smallint check (score_a between 0 and 99),
  score_b smallint check (score_b between 0 and 99),
  reported_by uuid references public.profiles (id) on delete set null,
  -- Which side entered the score; empty when the organizer or queuemaster settled it.
  reported_side text check (reported_side in ('a', 'b')),
  confirmed_by uuid references public.profiles (id) on delete set null,
  called_by uuid references public.profiles (id) on delete set null,
  called_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint pairings_score check ((score_a is null and score_b is null) or (score_a is not null and score_b is not null and score_a <> score_b))
);
create index if not exists pairings_day on public.pairings (community_session_id, status);
create unique index if not exists pairings_one_per_court on public.pairings (community_session_id, court_no) where status in ('called', 'playing');

create table if not exists public.pairing_players (
  pairing_id uuid not null references public.pairings (id) on delete cascade,
  player_id uuid not null references public.profiles (id) on delete cascade,
  side text not null check (side in ('a', 'b')),
  -- The club they played for (matters once clubs play each other).
  community_id uuid references public.communities (id) on delete set null,
  primary key (pairing_id, player_id)
);
create index if not exists pairing_players_player on public.pairing_players (player_id);

alter table public.communities enable row level security;
alter table public.community_members enable row level security;
alter table public.community_sessions enable row level security;
alter table public.queue_entries enable row level security;
alter table public.pairings enable row level security;
alter table public.pairing_players enable row level security;
revoke all on public.communities, public.community_members, public.community_sessions, public.queue_entries,
  public.pairings, public.pairing_players from anon, authenticated;
grant all on public.communities, public.community_members, public.community_sessions, public.queue_entries,
  public.pairings, public.pairing_players to service_role;

-- A queue game makes at most one session per player.
alter table public.sessions add column if not exists pairing_id uuid references public.pairings (id) on delete set null;
create unique index if not exists sessions_one_per_pairing on public.sessions (owner_id, pairing_id) where pairing_id is not null;

-- A session may point only to a finished queue game its owner played in.
create or replace function public.check_session_pairing() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.pairing_id is not null
     and (tg_op = 'INSERT' or new.pairing_id is distinct from old.pairing_id or new.owner_id is distinct from old.owner_id)
     and not exists (select 1 from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
                     where g.id = new.pairing_id and pp.player_id = new.owner_id and g.status = 'confirmed') then
    raise exception 'community: a session can be linked only to a finished game you played in' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists sessions_pairing_check on public.sessions;
create trigger sessions_pairing_check before insert or update of pairing_id, owner_id on public.sessions
  for each row execute function public.check_session_pairing();

-- ── Who may do what ──────────────────────────────────────────────────────
-- A signed-in, non-guest player who confirmed being 18 or older, as in the buddy finder.
create or replace function public.community_check_caller() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'community: sign in first' using errcode = '42501'; end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'community: guest accounts cannot join clubs; create an account first' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = me and p.is_adult_confirmed) then
    raise exception 'community: confirm that you are 18 or older first' using errcode = '42501';
  end if;
  return me;
end $$;

create or replace function public.is_community_member(p_community uuid, p_player uuid, p_organizer boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_members m where m.community_id = p_community and m.player_id = p_player
                 and m.status = 'active' and (not p_organizer or m.role = 'organizer'))
$$;

-- Organizers of the club, and the queuemaster of that day.
create or replace function public.can_run_play_day(p_day uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_sessions d where d.id = p_day
                 and public.is_community_member(d.community_id, p_player, d.queuemaster_id is distinct from p_player))
$$;

-- Locks the play day, so two people changing the queue at once take turns.
create or replace function public.lock_play_day(p_day uuid, p_run boolean) returns public.community_sessions
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  d public.community_sessions;
begin
  select * into d from public.community_sessions x where x.id = p_day for update;
  if not found or not public.is_community_member(d.community_id, me) then
    raise exception 'community: only members of this club can do that' using errcode = '42501';
  end if;
  if p_run and not public.can_run_play_day(p_day, me) then
    raise exception 'community: only an organizer or the queuemaster can do that' using errcode = '42501';
  end if;
  return d;
end $$;

create or replace function public.new_community_code() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  code text;
begin
  loop
    select string_agg(substr(alphabet, 1 + get_byte(decode(replace(gen_random_uuid()::text, '-', ''), 'hex'), 0) % 32, 1), '')
      into code from generate_series(1, 8);
    exit when not exists (select 1 from public.communities c where c.join_code = code);
  end loop;
  return code;
end $$;

-- ── Clubs ────────────────────────────────────────────────────────────────
create or replace function public.create_community(p_name text, p_home_court text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  new_id uuid;
begin
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 or char_length(coalesce(p_home_court, '')) > 80 then
    raise exception 'community: give the club a name of up to 80 characters' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('communities:' || me::text, 0));
  if (select count(*) from public.communities c where c.created_by = me) >= 5 then
    raise exception 'community: you can create up to 5 clubs' using errcode = 'P0001';
  end if;
  insert into public.communities (name, home_court, join_code, created_by)
  values (btrim(p_name), nullif(btrim(coalesce(p_home_court, '')), ''), public.new_community_code(), me) returning id into new_id;
  insert into public.community_members (community_id, player_id, role, level)
  select new_id, me, 'organizer', coalesce(public.buddy_level(p.self_level), 'beginner') from public.profiles p where p.id = me;
  return new_id;
end $$;

-- What someone with a valid code sees before joining: the club's name and size only.
create or replace function public.community_by_code(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  out jsonb;
begin
  select jsonb_build_object('name', c.name, 'home_court', c.home_court,
      'members', (select count(*) from public.community_members m where m.community_id = c.id and m.status = 'active'),
      'joined', public.is_community_member(c.id, me))
    into out from public.communities c
   where c.join_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if out is null then
    raise exception 'community: no club has that code. Check it with your organizer' using errcode = 'P0002';
  end if;
  return out;
end $$;

create or replace function public.join_community(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  club uuid;
begin
  select c.id into club from public.communities c where c.join_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if club is null then
    raise exception 'community: no club has that code. Check it with your organizer' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.community_members m where m.community_id = club and m.player_id = me and m.status = 'removed') then
    raise exception 'community: an organizer removed you from this club. Ask them to let you back in' using errcode = '42501';
  end if;
  insert into public.community_members (community_id, player_id, level)
  select club, me, coalesce(public.buddy_level(p.self_level), 'beginner') from public.profiles p where p.id = me
  on conflict (community_id, player_id) do update set status = 'active',
    role = case when public.community_members.status = 'active' then public.community_members.role else 'member' end;
  return club;
end $$;

-- Takes someone out of the line and off the queuemaster's seat of the club's open days.
create or replace function public.leave_play_days(p_community uuid, p_player uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.community_sessions d where d.community_id = p_community and d.status <> 'closed' order by d.id for update;
  if exists (select 1 from public.queue_entries q join public.community_sessions d on d.id = q.community_session_id
             where d.community_id = p_community and d.status <> 'closed' and q.player_id = p_player and q.status in ('called', 'playing')) then
    raise exception 'community: finish the game on court first' using errcode = 'P0001';
  end if;
  update public.queue_entries q set status = 'left' from public.community_sessions d
   where d.id = q.community_session_id and d.community_id = p_community and q.player_id = p_player and q.status in ('waiting', 'held');
  update public.community_sessions d set queuemaster_id = null
   where d.community_id = p_community and d.queuemaster_id = p_player and d.status <> 'closed';
end $$;

-- Leaving as the last member deletes the club. Games already in people's Sessions stay.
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
  if public.is_community_member(p_community, me, true) and not exists (select 1 from public.community_members m
      where m.community_id = p_community and m.status = 'active' and m.role = 'organizer' and m.player_id <> me) then
    raise exception 'community: make someone else an organizer before you leave' using errcode = 'P0001';
  end if;
  perform public.leave_play_days(p_community, me);
  update public.community_members m set status = 'left', role = 'member' where m.community_id = p_community and m.player_id = me;
end $$;

-- Organizer: change a member's role or level, remove them, or let them back in. Empty = keep.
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
  update public.community_members x set level = coalesce(p_level, x.level), status = coalesce(p_status, x.status),
         role = case when p_status = 'removed' then 'member' else coalesce(p_role, x.role) end
   where x.community_id = p_community and x.player_id = p_player;
end $$;

-- Organizer: a new join code; the old one stops working.
create or replace function public.renew_community_code(p_community uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  code text := public.new_community_code();
begin
  if not public.is_community_member(p_community, me, true) then
    raise exception 'community: only an organizer can do that' using errcode = '42501';
  end if;
  update public.communities c set join_code = code where c.id = p_community;
  return code;
end $$;

-- ── Play days ────────────────────────────────────────────────────────────
create or replace function public.create_play_day(p_community uuid, p_starts_at timestamptz, p_play_on date, p_courts smallint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  new_id uuid;
begin
  perform 1 from public.communities c where c.id = p_community for update;
  if not public.is_community_member(p_community, me, true) then
    raise exception 'community: only an organizer can do that' using errcode = '42501';
  end if;
  if p_starts_at is null or p_starts_at not between now() - interval '1 day' and now() + interval '180 days' then
    raise exception 'community: pick a day from today up to 180 days ahead' using errcode = '22023';
  end if;
  if p_courts is null or p_courts not between 1 and 20 then
    raise exception 'community: a play day has 1 to 20 courts' using errcode = '22023';
  end if;
  if (select count(*) from public.community_sessions d where d.community_id = p_community and d.status <> 'closed') >= 20 then
    raise exception 'community: close an earlier play day first' using errcode = 'P0001';
  end if;
  insert into public.community_sessions (community_id, starts_at, play_on, court_count, created_by)
  values (p_community, p_starts_at, p_play_on, p_courts, me) returning id into new_id;
  return new_id;
end $$;

-- Organizer: open, close or cancel a play day, change its courts, or name a queuemaster.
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
    update public.pairings g set status = 'void', finished_at = now() where g.community_session_id = p_day and g.status = 'called';
    update public.queue_entries q set status = 'left' where q.community_session_id = p_day and q.status in ('waiting', 'held', 'called');
  end if;
end $$;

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
  update public.queue_entries q set status = 'left' where q.community_session_id = p_day and q.player_id = p_player and q.status in ('waiting', 'held');
  update public.community_sessions x set queuemaster_id = p_player where x.id = p_day;
end $$;

-- ── The queue ────────────────────────────────────────────────────────────
-- The player's own choice of track decides whether the game counts as practice or competition.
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

-- Yourself, or anyone when you run the day: 'left' leaves, 'held' keeps the place while resting, 'waiting' is back in line.
create or replace function public.set_queue_entry(p_entry uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.community_check_caller();
  q public.queue_entries;
begin
  select * into q from public.queue_entries x where x.id = p_entry;
  if not found then raise exception 'community: that place in the queue is gone' using errcode = 'P0002'; end if;
  perform public.lock_play_day(q.community_session_id, q.player_id <> me);
  if p_status is null or p_status not in ('waiting', 'held', 'left') then
    raise exception 'community: that change is not possible' using errcode = '22023';
  end if;
  update public.queue_entries x set status = p_status where x.id = p_entry and x.status in ('waiting', 'held');
  if not found then raise exception 'community: that player is in a game or already left' using errcode = 'P0001'; end if;
end $$;

-- Organizer or queuemaster: put someone at a place in the line (1 = next). Works while games are running.
create or replace function public.move_in_queue(p_entry uuid, p_place integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  q public.queue_entries;
begin
  select * into q from public.queue_entries x where x.id = p_entry;
  if not found then raise exception 'community: that place in the queue is gone' using errcode = 'P0002'; end if;
  perform public.lock_play_day(q.community_session_id, true);
  if not exists (select 1 from public.queue_entries x where x.id = p_entry and x.status in ('waiting', 'held')) then
    raise exception 'community: that player is in a game or already left' using errcode = 'P0001';
  end if;
  update public.queue_entries x set position = o.place from (
    select e.id, row_number() over (order by case when e.id = p_entry then greatest(coalesce(p_place, 1), 1) - 0.5 else e.rank end) as place
    from (select y.id, row_number() over (order by (y.id = p_entry), y.position, y.joined_at) as rank
            from public.queue_entries y where y.community_session_id = q.community_session_id and y.status in ('waiting', 'held')) e
  ) o where x.id = o.id;
end $$;

-- ── Games on court ───────────────────────────────────────────────────────
-- Organizer or queuemaster: call these players to a free court. Everyone must be waiting for the same kind of game.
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
  insert into public.pairings (community_session_id, court_no, track, play_format, called_by)
  values (p_day, p_court, tracks[1], formats[1], auth.uid()) returning id into new_id;
  insert into public.pairing_players (pairing_id, player_id, side, community_id)
  select new_id, p, case when p = any (p_side_a) then 'a' else 'b' end, d.community_id from unnest(everyone) p;
  update public.queue_entries q set status = 'called' where q.community_session_id = p_day and q.status = 'waiting' and q.player_id = any (everyone);
  return new_id;
end $$;

-- Finds the game, locks its play day, and says which side the caller is on (empty when not playing).
create or replace function public.lock_pairing(p_pairing uuid) returns public.pairings
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings;
begin
  select * into g from public.pairings x where x.id = p_pairing;
  if not found then raise exception 'community: that game is gone' using errcode = 'P0002'; end if;
  perform public.lock_play_day(g.community_session_id, not exists (select 1 from public.pairing_players pp where pp.pairing_id = p_pairing and pp.player_id = auth.uid()));
  select * into g from public.pairings x where x.id = p_pairing;
  return g;
end $$;

create or replace function public.start_pairing(p_pairing uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.pairings := public.lock_pairing(p_pairing);
begin
  if g.status = 'playing' then return; end if;
  if g.status <> 'called' then raise exception 'community: that game is not waiting to start' using errcode = 'P0001'; end if;
  update public.pairings x set status = 'playing', started_at = now() where x.id = p_pairing;
  update public.queue_entries q set status = 'playing' where q.community_session_id = g.community_session_id and q.status = 'called'
    and q.player_id in (select pp.player_id from public.pairing_players pp where pp.pairing_id = p_pairing);
end $$;

-- A player skips their turn (they go to the end of the line), or whoever runs the day calls the game off.
-- Everyone else goes back to the place they had.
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
  update public.pairings x set status = 'void', finished_at = now() where x.id = p_pairing;
  update public.queue_entries q set status = case when closed then 'left' else 'waiting' end,
         position = case when mine and q.player_id = me then (select max(y.position) + 1 from public.queue_entries y where y.community_session_id = g.community_session_id) else q.position end
   where q.community_session_id = g.community_session_id and q.status in ('called', 'playing')
     and q.player_id in (select pp.player_id from public.pairing_players pp where pp.pairing_id = p_pairing);
end $$;

-- Organizer or queuemaster: swap a player in a called or running game with someone waiting, or with the other side.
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
  insert into public.pairing_players (pairing_id, player_id, side, community_id)
  select p_pairing, p_in, side_out, pp.community_id from public.pairing_players pp where pp.pairing_id = p_pairing and pp.player_id = p_out;
  delete from public.pairing_players pp where pp.pairing_id = p_pairing and pp.player_id = p_out;
end $$;

-- The game is settled: add it to every player's Sessions, once each.
create or replace function public.save_pairing_sessions(p_pairing uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  new_id uuid;
begin
  for r in
    select g.*, pp.player_id, pp.side, d.play_on, c.name as club,
           case pp.side when 'a' then g.score_a else g.score_b end as own, case pp.side when 'a' then g.score_b else g.score_a end as other
    from public.pairings g join public.pairing_players pp on pp.pairing_id = g.id
    join public.community_sessions d on d.id = g.community_session_id join public.communities c on c.id = d.community_id
    where g.id = p_pairing and g.status = 'confirmed'
  loop
    continue when exists (select 1 from public.sessions s where s.pairing_id = p_pairing and s.owner_id = r.player_id);
    insert into public.sessions (owner_id, title, session_date, session_context, play_format, performance_scope, review_mode,
                                 match_result, match_score, actual_start_at, actual_end_at, pairing_id)
    values (r.player_id, 'Open play at ' || r.club, r.play_on, case r.track when 'practice' then 'practice' else 'casual_match' end,
            r.play_format, 'individual', 'self', case when r.own > r.other then 'win' when r.own < r.other then 'loss' end,
            r.own || '-' || r.other, r.started_at, r.finished_at, p_pairing)
    returning id into new_id;
    insert into public.session_participants (session_id, role, display_name)
    select new_id, case when pp.side = r.side then 'partner' else 'opponent' end, p.display_name
    from public.pairing_players pp join public.profiles p on p.id = pp.player_id
    where pp.pairing_id = p_pairing and pp.player_id <> r.player_id;
  end loop;
end $$;

-- One side enters the score, and the other side confirms it or enters what they have instead.
-- An organizer or queuemaster who is not in the game settles it at once. Practice games can finish without a score.
create or replace function public.report_score(p_pairing uuid, p_score_a smallint, p_score_b smallint) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  g public.pairings := public.lock_pairing(p_pairing);
  my_side text;
  settled boolean;
begin
  select pp.side into my_side from public.pairing_players pp where pp.pairing_id = p_pairing and pp.player_id = me;
  if g.status not in ('playing', 'reported') then
    raise exception 'community: that game has no score to enter right now' using errcode = 'P0001';
  end if;
  if (p_score_a is null) <> (p_score_b is null) or (p_score_a is null and g.track <> 'practice') then
    raise exception 'community: enter both scores' using errcode = '22023';
  end if;
  if p_score_a not between 0 and 99 or p_score_b not between 0 and 99 or p_score_a = p_score_b then
    raise exception 'community: enter the final score, with a winner' using errcode = '22023';
  end if;
  -- Entering the same score the other side already sent is a confirmation.
  settled := my_side is null or p_score_a is null
    or (g.status = 'reported' and g.reported_side is distinct from my_side and g.score_a = p_score_a and g.score_b = p_score_b);
  update public.pairings x set score_a = p_score_a, score_b = p_score_b,
         reported_by = case when settled and g.status = 'reported' and my_side is not null then x.reported_by else me end,
         reported_side = case when settled and g.status = 'reported' and my_side is not null then x.reported_side else my_side end,
         status = case when settled then 'confirmed' else 'reported' end, confirmed_by = case when settled then me end,
         finished_at = coalesce(x.finished_at, now())
   where x.id = p_pairing;
  -- The court is free. Players choose for themselves whether to line up again.
  update public.queue_entries q set status = 'left' where q.community_session_id = g.community_session_id and q.status = 'playing'
    and g.status = 'playing' and q.player_id in (select pp.player_id from public.pairing_players pp where pp.pairing_id = p_pairing);
  if settled then perform public.save_pairing_sessions(p_pairing); end if;
  return case when settled then 'confirmed' else 'reported' end;
end $$;

create or replace function public.confirm_score(p_pairing uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  g public.pairings := public.lock_pairing(p_pairing);
  my_side text;
begin
  if g.status = 'confirmed' then return; end if;
  if g.status <> 'reported' then raise exception 'community: there is no score to confirm yet' using errcode = 'P0001'; end if;
  select pp.side into my_side from public.pairing_players pp where pp.pairing_id = p_pairing and pp.player_id = me;
  if my_side is not null and my_side is not distinct from g.reported_side then
    raise exception 'community: the other side confirms your score' using errcode = '42501';
  end if;
  update public.pairings x set status = 'confirmed', confirmed_by = me where x.id = p_pairing;
  perform public.save_pairing_sessions(p_pairing);
end $$;

-- ── What the app shows ───────────────────────────────────────────────────
-- The caller's clubs, with open and coming play days and those of the last 14 days.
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

-- Members see each other's name and level in the club, nothing else. Organizers also see who was removed.
create or replace function public.community_people(p_community uuid)
returns table (player_id uuid, display_name text, role text, level text, status text)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if not public.is_community_member(p_community, me) then
    raise exception 'community: only members of this club can see it' using errcode = '42501';
  end if;
  return query
  select m.player_id, p.display_name, m.role, m.level, m.status
  from public.community_members m join public.profiles p on p.id = m.player_id
  where m.community_id = p_community and (m.status = 'active' or (m.status = 'removed' and public.is_community_member(p_community, me, true)))
  order by m.status, m.role desc, p.display_name
  limit 1000;
end $$;

-- One play day: the line, the games, and what the caller may do.
-- `session_id` is given only for finished games the caller played in, so they can open and rate them.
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
    'queue', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'player_id', q.player_id, 'name', p.display_name,
        'level', coalesce(cm.level, 'beginner'), 'track', q.track, 'play_format', q.play_format, 'status', q.status,
        'games_waited', (select count(*) from public.pairings g where g.community_session_id = d.id and g.status <> 'void' and g.called_at > q.joined_at))
        order by q.position, q.joined_at)
      from public.queue_entries q join public.profiles p on p.id = q.player_id
      left join public.community_members cm on cm.community_id = d.community_id and cm.player_id = q.player_id
      where q.community_session_id = d.id and q.status in ('waiting', 'held')), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'court_no', g.court_no, 'track', g.track, 'play_format', g.play_format,
        'status', g.status, 'score_a', g.score_a, 'score_b', g.score_b, 'reported_side', g.reported_side,
        'players', (select jsonb_agg(jsonb_build_object('player_id', pp.player_id, 'name', p.display_name, 'side', pp.side, 'level', coalesce(cm.level, 'beginner'),
            'session_id', case when g.status = 'confirmed' and exists (select 1 from public.pairing_players i where i.pairing_id = g.id and i.player_id = me)
              then (select s.id from public.sessions s where s.pairing_id = g.id and s.owner_id = pp.player_id) end)
            order by pp.side, p.display_name)
          from public.pairing_players pp join public.profiles p on p.id = pp.player_id
          left join public.community_members cm on cm.community_id = d.community_id and cm.player_id = pp.player_id
          where pp.pairing_id = g.id))
        order by case when g.status in ('called', 'playing') then 0 else 1 end, case when g.status in ('called', 'playing') then g.court_no end, g.called_at desc)
      from public.pairings g where g.community_session_id = d.id and g.status <> 'void'), '[]'::jsonb))
  into out
  from public.community_sessions d join public.communities c on c.id = d.community_id
  join public.community_members m on m.community_id = d.community_id and m.player_id = me and m.status = 'active'
  where d.id = p_day;
  if out is null then
    raise exception 'community: only members of this club can see it' using errcode = '42501';
  end if;
  return out;
end $$;

-- For the number on the Community tab: courts ready for you, and scores you need to confirm.
create or replace function public.community_waiting() returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.pairings g
  join public.pairing_players pp on pp.pairing_id = g.id and pp.player_id = auth.uid()
  join public.community_sessions d on d.id = g.community_session_id
  where public.is_community_member(d.community_id, auth.uid())
    and (g.status = 'called' or (g.status = 'reported' and g.reported_side is distinct from pp.side))
$$;

-- ── Rating after a queue game ────────────────────────────────────────────
-- Everyone in a finished queue game played in it, so they can rate each other without being buddies.
-- Only rating: the video, journal and plan stay private unless the owner shares the game.
create or replace function public.played_in_session(p_session_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.game_tag_can_view(p_session_id) or exists (
    select 1 from public.sessions s join public.pairings g on g.id = s.pairing_id and g.status = 'confirmed'
    join public.pairing_players mine on mine.pairing_id = g.id and mine.player_id = auth.uid()
    join public.pairing_players theirs on theirs.pairing_id = g.id and theirs.player_id = s.owner_id
    where s.id = p_session_id and s.owner_id <> auth.uid())
$$;

-- The others in a finished queue game of yours, to rate them. Works after leaving the club too.
create or replace function public.queue_game_players(p_pairing uuid)
returns table (player_id uuid, name text, same_side boolean, session_id uuid)
language sql stable security definer set search_path = '' as $$
  select pp.player_id, p.display_name, pp.side = mine.side, s.id
  from public.pairings g
  join public.pairing_players mine on mine.pairing_id = g.id and mine.player_id = auth.uid()
  join public.pairing_players pp on pp.pairing_id = g.id and pp.player_id <> mine.player_id
  join public.profiles p on p.id = pp.player_id
  left join public.sessions s on s.pairing_id = g.id and s.owner_id = pp.player_id
  where g.id = p_pairing and g.status = 'confirmed'
  order by pp.side <> mine.side, p.display_name
$$;

create or replace function public.partner_can_rate(p_session_id uuid, p_skill text) returns boolean
language sql stable security definer set search_path = '' as $$
  -- Same as update 19 (game_tag_can_view), plus queue games.
  select p_skill = any (public.self_skill_keys()) and public.played_in_session(p_session_id)
$$;

create or replace function public.rate_shared_skill(p_session_id uuid, p_skill text, p_rating smallint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.partner_check_caller();
begin
  if not public.played_in_session(p_session_id) then
    raise exception 'partners: only players who played in this game can rate it' using errcode = '42501';
  end if;
  if p_skill is null or not (p_skill = any (public.self_skill_keys())) then
    raise exception 'partners: that is not a skill you can rate' using errcode = '22023';
  end if;
  if p_rating is null then
    delete from public.peer_ratings where session_id = p_session_id and author_id = me and skill = p_skill;
    return;
  end if;
  if p_rating not between 1 and 5 then
    raise exception 'partners: ratings go from 1 to 5' using errcode = '22023';
  end if;
  insert into public.peer_ratings (session_id, owner_id, author_id, skill, rating)
  select s.id, s.owner_id, me, p_skill, p_rating from public.sessions s where s.id = p_session_id
  on conflict (session_id, author_id, skill) do update set rating = excluded.rating, updated_at = now();
end $$;

create or replace function public.session_peer_ratings(p_session_id uuid)
returns table (author_id uuid, author_name text, mine boolean, skill text, rating smallint, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  is_owner boolean;
begin
  if me is null then
    raise exception 'partners: sign in first' using errcode = '42501';
  end if;
  is_owner := exists (select 1 from public.sessions s where s.id = p_session_id and s.owner_id = me);
  if not is_owner and not public.partner_can_view(p_session_id) and not public.played_in_session(p_session_id) then
    raise exception 'partners: this session is not shared with you' using errcode = '42501';
  end if;
  return query
  select pr.author_id, a.display_name, pr.author_id = me, pr.skill, pr.rating, pr.updated_at
  from public.peer_ratings pr join public.profiles a on a.id = pr.author_id
  where pr.session_id = p_session_id and (is_owner or (pr.author_id = me and public.partner_can_rate(p_session_id, pr.skill)))
  order by a.display_name, array_position(public.self_skill_keys(), pr.skill);
end $$;

-- ── Access ───────────────────────────────────────────────────────────────
-- Helpers are for the functions above only.
revoke all on function public.check_session_pairing(), public.community_check_caller(), public.is_community_member(uuid, uuid, boolean),
  public.can_run_play_day(uuid, uuid), public.lock_play_day(uuid, boolean), public.new_community_code(), public.leave_play_days(uuid, uuid),
  public.lock_pairing(uuid), public.save_pairing_sessions(uuid), public.played_in_session(uuid) from public, anon, authenticated;
revoke all on function public.create_community(text, text), public.community_by_code(text), public.join_community(text), public.leave_community(uuid),
  public.set_community_member(uuid, uuid, text, text, text), public.renew_community_code(uuid),
  public.create_play_day(uuid, timestamptz, date, smallint), public.set_play_day(uuid, text, smallint), public.set_queuemaster(uuid, uuid),
  public.join_queue(uuid, text, text), public.set_queue_entry(uuid, text), public.move_in_queue(uuid, integer),
  public.call_pairing(uuid, smallint, uuid[], uuid[]), public.start_pairing(uuid), public.call_off_pairing(uuid),
  public.swap_pairing_player(uuid, uuid, uuid), public.report_score(uuid, smallint, smallint), public.confirm_score(uuid),
  public.my_communities(), public.community_people(uuid), public.play_day(uuid), public.queue_game_players(uuid), public.community_waiting() from public, anon;
grant execute on function public.create_community(text, text), public.community_by_code(text), public.join_community(text), public.leave_community(uuid),
  public.set_community_member(uuid, uuid, text, text, text), public.renew_community_code(uuid),
  public.create_play_day(uuid, timestamptz, date, smallint), public.set_play_day(uuid, text, smallint), public.set_queuemaster(uuid, uuid),
  public.join_queue(uuid, text, text), public.set_queue_entry(uuid, text), public.move_in_queue(uuid, integer),
  public.call_pairing(uuid, smallint, uuid[], uuid[]), public.start_pairing(uuid), public.call_off_pairing(uuid),
  public.swap_pairing_player(uuid, uuid, uuid), public.report_score(uuid, smallint, smallint), public.confirm_score(uuid),
  public.my_communities(), public.community_people(uuid), public.play_day(uuid), public.queue_game_players(uuid), public.community_waiting() to authenticated;

-- The app sees the new tables right away.
notify pgrst, 'reload schema';

-- Check: all three should say OK.
select case when to_regclass('public.player_goals') is not null
             and (select count(*) from information_schema.columns where table_schema = 'public'
                  and (table_name, column_name) in (('sessions', 'track'), ('self_assessments', 'trouble_skills'))) = 2
       then 'OK' else 'NOT UPDATED' end as "Update 18",
       case when to_regclass('public.analysis_corrections') is not null
             and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.partner_can_rate(uuid, text)') and p.prosrc like '%game_tag_can_view%')
             and to_regprocedure('public.suggest_correction(uuid, text, jsonb, jsonb)') is not null
       then 'OK' else 'NOT UPDATED' end as "Update 19",
       case when to_regclass('public.communities') is not null and to_regclass('public.pairing_players') is not null
             and to_regprocedure('public.play_day(uuid)') is not null
             and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.partner_can_rate(uuid, text)') and p.prosrc like '%played_in_session%')
             and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sessions' and column_name = 'pairing_id')
       then 'OK' else 'NOT UPDATED' end as "Update 20";
