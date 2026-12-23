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

-- Check: shows "OK" once the update is in place.
select case when to_regclass('public.analysis_corrections') is not null
             and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.partner_can_rate(uuid, text)') and p.prosrc like '%game_tag_can_view%')
             and to_regprocedure('public.suggest_correction(uuid, text, jsonb, jsonb)') is not null
       then 'OK' else 'NOT UPDATED' end as "Update 19";
