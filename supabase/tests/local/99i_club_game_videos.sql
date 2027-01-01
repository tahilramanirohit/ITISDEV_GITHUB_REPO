-- Update 25: players from a club game watch and correct its video without a tag.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
-- 1 and 2 against 3 and 4. 1 has the video. 5 is in the club but not in the game.
create or replace function tests.u(n integer) returns uuid language sql immutable as $$ select ('ac' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid $$;
create or replace function tests.be(n integer) returns void language sql as $$ select tests.act_as(tests.u(n)) $$;
insert into auth.users (id, email) select tests.u(n), 'c25-' || n || '@example.test' from generate_series(1, 5) n;
insert into public.profiles (id, display_name, self_level, is_adult_confirmed) select tests.u(n), 'V' || n, 'Novice', true from generate_series(1, 5) n;
create table tests.v (k text primary key, id uuid, t text);
grant all on tests.v to authenticated;
create or replace function tests.g(p text) returns uuid language sql stable as $$ select id from tests.v where k = p $$;
grant execute on all functions in schema tests to authenticated;
set role authenticated;
select tests.be(1);
insert into tests.v (k, id) select 'club', public.create_community('Video Club', 'Court 1');
select public.edit_club(tests.g('club'), 'Video Club', null, null, null, null, true);
do $$ begin for n in 2..5 loop perform tests.be(n); perform public.ask_to_join(tests.g('club')); end loop; end $$;
select tests.be(1);
insert into tests.v (k, id) select 'day', public.create_play_day(tests.g('club'), now(), (now() at time zone 'utc')::date, 1::smallint);
select public.set_play_day(tests.g('day'), 'open');
do $$ begin for n in 1..4 loop perform tests.be(n); perform public.join_queue(tests.g('day'), 'competition', 'doubles'); end loop; end $$;
select tests.be(1);
insert into tests.v (k, id) select 'game', public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(1), tests.u(2)], array[tests.u(3), tests.u(4)]);
select public.start_pairing(tests.g('game'));
select public.report_score(tests.g('game'), 11::smallint, 6::smallint);
select tests.be(3);
select public.confirm_score(tests.g('game'));
reset role;
insert into tests.v (k, id) select 's' || n, s.id from generate_series(1, 4) n join public.sessions s on s.owner_id = tests.u(n) and s.pairing_id = tests.g('game');
insert into tests.v (k, id) values ('video', gen_random_uuid()), ('job', gen_random_uuid()), ('run', gen_random_uuid());
update tests.v set t = tests.u(1) || '/' || tests.g('s1') || '/' || id || '.mp4' where k = 'video';
set role authenticated;
select tests.be(3);
select tests.expect_count($$ select 1 from public.club_game_videos(tests.g('game')) $$, 0, 'nothing to watch before there is a video');
select tests.expect_error($$ select public.shared_game(tests.g('s1')) $$, 'and the game does not open');
reset role;
insert into public.video_assets (id, owner_id, session_id, storage_path, original_filename, mime_type, byte_size, upload_status, uploaded_at)
  select id, tests.u(1), tests.g('s1'), t, 'clip.mp4', 'video/mp4', 10, 'uploaded', now() from tests.v where k = 'video';
insert into storage.objects (bucket_id, name, metadata) select 'session-videos', t, '{"size":10}' from tests.v where k = 'video';
insert into public.analysis_jobs (id, owner_id, video_asset_id, session_id, status) values (tests.g('job'), tests.u(1), tests.g('video'), tests.g('s1'), 'completed');
insert into public.analysis_runs (id, owner_id, session_id, video_asset_id, job_id, run_number, status) values (tests.g('run'), tests.u(1), tests.g('s1'), tests.g('video'), tests.g('job'), 1, 'queued');
insert into public.analysis_results (job_id, run_id, owner_id, session_id, video_asset_id, schema_version, result_status, data_origin, pipeline_version, result) values
  (tests.g('job'), tests.g('run'), tests.u(1), tests.g('s1'), tests.g('video'), '1', 'ok', 'measured', 'test',
   '{"players":[{"player_id":1,"on_court":true},{"player_id":3,"on_court":true}],"player_selection":{"method":"track_id","track_id":1},
     "metrics":{"shot_classification":{"value":{"shots":[{"time_seconds":5,"hitter_track_id":3,"shot_type":"drive","public_shot_type":"drive"}]}}}}');
create or replace function tests.fix() returns uuid language sql as $$
  select public.suggest_correction(tests.g('s1'), 'shot_label', '{"time_seconds":5,"track_id":3}', '{"shot_type":"drop"}') $$;
grant execute on function tests.fix() to authenticated;
set role authenticated;

-- ── People from the game ────────────────────────────────────────────────
do $$ begin for n in 2..4 loop perform tests.be(n);
  perform tests.expect_true((select count(*) = 1 and bool_and(session_id = tests.g('s1') and name = 'V1') from public.club_game_videos(tests.g('game'))), 'player ' || n || ' is shown the video');
  perform tests.expect_true(public.shared_game(tests.g('s1')) ->> 'video_path' = (select t from tests.v where k = 'video') and public.shared_game(tests.g('s1')) ->> 'tagged' = 'false'
    and (public.shared_game(tests.g('s1')) ->> 'my_session_id')::uuid = tests.g('s' || n), 'player ' || n || ' opens the game without a tag');
  perform tests.expect_count($q$ select 1 from storage.objects where bucket_id = 'session-videos' $q$, 1, 'player ' || n || ' can play the video');
end loop; end $$;
select tests.expect_count($$ select 1 from public.sessions where owner_id = tests.u(1) $$, 0, 'but cannot read the owner''s session, notes or ratings');
select tests.be(3);
insert into tests.v (k, id) select 'fix', tests.fix();
select tests.expect_true((select mine and status = 'proposed' from public.session_corrections(tests.g('s1'))), 'an opponent suggests a correction, which waits');
select tests.be(2);
select tests.expect_count($$ select 1 from public.session_corrections(tests.g('s1')) $$, 0, 'others do not see it before it is accepted');
select tests.expect_error($$ select public.respond_correction(tests.g('fix'), true) $$, 'and cannot accept it');
select tests.be(1);
select public.respond_correction(tests.g('fix'), true);
select tests.expect_count($$ select 1 from public.session_corrections(tests.g('s1')) where status = 'accepted' $$, 1, 'the owner accepts it');
select tests.expect_count($$ select 1 from public.club_game_videos(tests.g('game')) $$, 0, 'the owner''s own video is not listed as someone else''s');

-- ── Nobody else ─────────────────────────────────────────────────────────
select tests.be(5);
select tests.expect_count($$ select 1 from public.club_game_videos(tests.g('game')) $$, 0, 'a club member who did not play is not shown the video');
select tests.expect_error($$ select public.shared_game(tests.g('s1')) $$, 'cannot open the game');
select tests.expect_count($$ select 1 from storage.objects where bucket_id = 'session-videos' $$, 0, 'cannot play the video');
select tests.expect_error($$ select tests.fix() $$, 'and cannot correct it');
select tests.expect_error($$ select public.club_game_can_view(tests.g('s1')) $$, 'helper functions cannot be called');

-- ── The owner's switch ──────────────────────────────────────────────────
select tests.be(3);
select tests.expect_rows($$ update public.sessions set club_video = false where id = tests.g('s1') $$, 0, 'a player cannot change the owner''s switch');
select tests.be(1);
update public.sessions set club_video = false where id = tests.g('s1');
select tests.be(3);
select tests.expect_count($$ select 1 from public.club_game_videos(tests.g('game')) $$, 0, 'turned off: the video is no longer shown');
select tests.expect_error($$ select public.shared_game(tests.g('s1')) $$, 'the game no longer opens');
select tests.expect_count($$ select 1 from storage.objects where bucket_id = 'session-videos' $$, 0, 'the video no longer plays');
select tests.expect_error($$ select tests.fix() $$, 'no more corrections');
select public.rate_shared_skill(tests.g('s1'), 'dinking', 4::smallint);
select tests.expect_count($$ select 1 from public.session_peer_ratings(tests.g('s1')) $$, 1, 'but players can still rate each other');
reset role;
select tests.make_buddies(tests.u(1), tests.u(3));
set role authenticated;
select tests.be(1);
select public.tag_buddies_in_game(tests.g('s1'), array[tests.u(3)]);
select tests.be(3);
select public.respond_game_tag((select id from public.game_tags where session_id = tests.g('s1')), true);
select tests.expect_true(public.shared_game(tests.g('s1')) ->> 'tagged' = 'true', 'a buddy the owner shared it with still opens it');
reset role;

-- ── Videos from before this update ──────────────────────────────────────
alter table public.sessions drop column club_video;
set client_min_messages = warning;
\ir ../../migrations/20261230090000_club_game_videos.sql
set client_min_messages = notice;
select tests.expect_true((select not club_video from public.sessions where id = tests.g('s1')), 'a video added before the update stays private');
select tests.expect_true((select club_video from public.sessions where id = tests.g('s2')), 'a club game without one starts open to its players');
drop table tests.v;
select set_config('request.jwt.claims', '', false);
