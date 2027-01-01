-- PicklePro update 25: players from a club game can watch its video and correct it, unless the owner turns that off.
-- Paste the whole file into Supabase Dashboard -> SQL Editor -> New query -> Run.
-- Run AFTER update 24. Safe to run more than once. The last result should say OK.

-- People from a club game can watch its video and suggest corrections without being tagged.
-- "From the game" = they are in the same confirmed queue, round robin, ladder or club match game.
-- The video's owner can turn this off for any game. A correction still counts only after they accept it.
-- Videos already added to club games stay private until their owner turns this on.
-- Run AFTER 20261229090000_club_matches_ladder.sql. Safe to run more than once.

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sessions' and column_name = 'club_video') then
    alter table public.sessions add column club_video boolean not null default true;
    update public.sessions s set club_video = false
     where s.pairing_id is not null and exists (select 1 from public.video_assets v where v.session_id = s.id);
  end if;
end $$;
comment on column public.sessions.club_video is 'Players from the same club game may watch this game''s video and suggest corrections.';

-- ── Who may watch ────────────────────────────────────────────────────────
-- The caller played in this confirmed club game, it has a video, and the owner has not turned this off.
create or replace function public.club_game_can_view(p_session_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sessions s join public.pairings g on g.id = s.pairing_id and g.status = 'confirmed'
    join public.pairing_players mine on mine.pairing_id = g.id and mine.player_id = auth.uid()
    join public.pairing_players theirs on theirs.pairing_id = g.id and theirs.player_id = s.owner_id
    where s.id = p_session_id and s.owner_id <> auth.uid() and s.club_video
      and exists (select 1 from public.video_assets v where v.session_id = s.id and v.upload_status = 'uploaded'))
$$;

-- Tagged and accepted, or from the club game.
create or replace function public.game_video_can_view(p_session_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.game_tag_can_view(p_session_id) or public.club_game_can_view(p_session_id)
$$;

create or replace function public.club_game_can_view_video(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.video_assets v
    where v.storage_path = p_name and v.upload_status = 'uploaded' and v.raw_video_deleted_at is null
      and public.club_game_can_view(v.session_id))
$$;
drop policy if exists session_videos_select_club_game on storage.objects;
create policy session_videos_select_club_game on storage.objects for select to authenticated
  using (bucket_id = 'session-videos' and public.club_game_can_view_video(name));

-- The others' videos of a club game of yours that you may open.
create or replace function public.club_game_videos(p_pairing uuid)
returns table (player_id uuid, name text, session_id uuid)
language sql stable security definer set search_path = '' as $$
  select s.owner_id, p.display_name, s.id
  from public.sessions s join public.profiles p on p.id = s.owner_id
  where s.pairing_id = p_pairing and public.club_game_can_view(s.id)
  order by p.display_name
$$;

-- As before, plus club games.
create or replace function public.shared_game(p_session_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  out jsonb;
begin
  if not public.game_video_can_view(p_session_id) then
    raise exception 'game shares: this game is not shared with you' using errcode = '42501';
  end if;
  select jsonb_build_object(
    -- False for a club game nobody tagged them in. Their own copy of the game is the way back.
    'tagged', public.game_tag_can_view(s.id),
    'my_session_id', (select mine.id from public.sessions mine where mine.pairing_id = s.pairing_id and mine.owner_id = auth.uid() limit 1),
    'session', jsonb_build_object('id', s.id, 'title', s.title, 'session_date', s.session_date,
      'session_context', s.session_context, 'play_format', s.play_format, 'match_result', s.match_result,
      'match_score', s.match_score, 'owner_id', s.owner_id, 'owner_name', o.display_name),
    'players', coalesce((select jsonb_agg(jsonb_build_object('role', sp.role, 'display_name', sp.display_name))
                          from public.session_participants sp
                         where sp.session_id = s.id and sp.role in ('partner', 'opponent') and sp.display_name is not null), '[]'::jsonb),
    'result', (select r.result from public.video_assets v
                 join public.analysis_jobs j on j.video_asset_id = v.id
                 join public.analysis_results r on r.job_id = j.id
                where v.session_id = s.id limit 1),
    'video_path', (select v.storage_path from public.video_assets v
                    where v.session_id = s.id and v.upload_status = 'uploaded'
                      and v.raw_video_deleted_at is null and v.raw_video_deleting_at is null))
  into out
  from public.sessions s join public.profiles o on o.id = s.owner_id
  where s.id = p_session_id;
  return out;
end $$;

-- ── Corrections ──────────────────────────────────────────────────────────
-- As in update 19, plus club games.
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
  if owner is null or (owner <> me and not public.game_video_can_view(p_session_id)) then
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
  if not is_owner and not public.game_video_can_view(p_session_id)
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

-- ── Access ───────────────────────────────────────────────────────────────
revoke all on function public.club_game_can_view(uuid), public.game_video_can_view(uuid) from public, anon, authenticated;
revoke all on function public.club_game_can_view_video(text), public.club_game_videos(uuid) from public, anon;
grant execute on function public.club_game_can_view_video(text), public.club_game_videos(uuid) to authenticated;

-- The app sees the new functions right away.
notify pgrst, 'reload schema';

-- Check: shows "OK" once the update is in place.
select case when to_regprocedure('public.club_game_videos(uuid)') is not null
       and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sessions' and column_name = 'club_video')
       and exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'session_videos_select_club_game')
       and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.suggest_correction(uuid, text, jsonb, jsonb)') and p.prosrc like '%game_video_can_view%')
       then 'OK' else 'NOT UPDATED' end as "Update 25";
