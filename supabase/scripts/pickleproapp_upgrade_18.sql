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

-- Check: shows "OK" once the update is in place.
select case when to_regclass('public.player_goals') is not null
             and (select count(*) from information_schema.columns where table_schema = 'public'
                  and (table_name, column_name) in (('sessions', 'track'), ('self_assessments', 'trouble_skills'))) = 2
       then 'OK' else 'NOT UPDATED' end as "Update 18",
       (select count(*) from public.sessions where track = 'practice') as "Practice sessions",
       (select count(*) from public.sessions where track = 'competition') as "Competition sessions";
