-- Update 19: everyone who played in a game can rate it and suggest video corrections.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

-- A = Ana (owner), C = Carlo (played), D = Dee (played), W = Wes (linked partner, did not play), X = Xia (stranger).
insert into auth.users (id, email) values
  ('fc111111-1111-4111-8111-111111111111', 'ana19@example.test'), ('fc222222-2222-4222-8222-222222222222', 'carlo19@example.test'),
  ('fc333333-3333-4333-8333-333333333333', 'dee19@example.test'), ('fc444444-4444-4444-8444-444444444444', 'wes19@example.test'),
  ('fc555555-5555-4555-8555-555555555555', 'xia19@example.test');
insert into public.profiles (id, display_name) values
  ('fc111111-1111-4111-8111-111111111111', 'Ana'), ('fc222222-2222-4222-8222-222222222222', 'Carlo'),
  ('fc333333-3333-4333-8333-333333333333', 'Dee'), ('fc444444-4444-4444-8444-444444444444', 'Wes'),
  ('fc555555-5555-4555-8555-555555555555', 'Xia');
select tests.make_buddies('fc111111-1111-4111-8111-111111111111', 'fc222222-2222-4222-8222-222222222222');
select tests.make_buddies('fc111111-1111-4111-8111-111111111111', 'fc333333-3333-4333-8333-333333333333');
select tests.make_buddies('fc111111-1111-4111-8111-111111111111', 'fc444444-4444-4444-8444-444444444444');
insert into public.partners (inviter_id, invitee_id, status, linked_at) values
  ('fc111111-1111-4111-8111-111111111111', 'fc444444-4444-4444-8444-444444444444', 'active', now());
insert into public.sessions (id, owner_id, title, session_context, play_format) values
  ('fc000000-0000-4000-8000-000000000001', 'fc111111-1111-4111-8111-111111111111', 'Club game', 'casual_match', 'doubles');
insert into public.video_assets (id, owner_id, session_id, storage_path, original_filename, mime_type, byte_size, upload_status, uploaded_at) values
  ('fc700000-0000-4000-8000-000000000001', 'fc111111-1111-4111-8111-111111111111', 'fc000000-0000-4000-8000-000000000001',
   'fc111111-1111-4111-8111-111111111111/fc000000-0000-4000-8000-000000000001/fc700000-0000-4000-8000-000000000001.mp4', 'g.mp4', 'video/mp4', 10, 'uploaded', now());
insert into public.analysis_jobs (id, owner_id, video_asset_id, session_id, status) values
  ('fc900000-0000-4000-8000-000000000001', 'fc111111-1111-4111-8111-111111111111', 'fc700000-0000-4000-8000-000000000001', 'fc000000-0000-4000-8000-000000000001', 'completed');
insert into public.analysis_runs (id, owner_id, session_id, video_asset_id, job_id, run_number, status) values
  ('fca00000-0000-4000-8000-000000000001', 'fc111111-1111-4111-8111-111111111111', 'fc000000-0000-4000-8000-000000000001',
   'fc700000-0000-4000-8000-000000000001', 'fc900000-0000-4000-8000-000000000001', 1, 'queued'),
  ('fca00000-0000-4000-8000-000000000002', 'fc111111-1111-4111-8111-111111111111', 'fc000000-0000-4000-8000-000000000001',
   'fc700000-0000-4000-8000-000000000001', 'fc900000-0000-4000-8000-000000000001', 2, 'queued');
insert into public.analysis_results (job_id, run_id, owner_id, session_id, video_asset_id, schema_version, result_status, data_origin, pipeline_version, result) values
  ('fc900000-0000-4000-8000-000000000001', 'fca00000-0000-4000-8000-000000000001', 'fc111111-1111-4111-8111-111111111111', 'fc000000-0000-4000-8000-000000000001',
   'fc700000-0000-4000-8000-000000000001', '1', 'ok', 'measured', 'test',
   '{"players":[{"player_id":1,"on_court":true},{"player_id":3,"on_court":true},{"player_id":9,"on_court":false}],
     "player_selection":{"method":"track_id","track_id":1},
     "metrics":{"shot_classification":{"value":{"shots":[{"time_seconds":24.13,"hitter_track_id":3,"shot_type":"drive","public_shot_type":null},
                                                        {"time_seconds":30,"hitter_track_id":null,"shot_type":"dink","public_shot_type":"dink"}]}},
                "rally_segmentation":{"value":{"rallies":[{"rally_index":0,"start_s":2,"end_s":20},{"rally_index":1,"start_s":22,"end_s":35}]}}}}');

create or replace function tests.act_as(p uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p::text, false), set_config('request.jwt.claims', json_build_object('sub', p, 'is_anonymous', false)::text, false);
$$;
grant execute on function tests.act_as(uuid) to authenticated;
set role authenticated;

-- ── Only people who played ──────────────────────────────────────────────
select tests.act_as('fc111111-1111-4111-8111-111111111111');
select public.tag_buddies_in_game('fc000000-0000-4000-8000-000000000001',
  array['fc222222-2222-4222-8222-222222222222', 'fc333333-3333-4333-8333-333333333333']::uuid[]);
select public.share_session('fc000000-0000-4000-8000-000000000001', 'fc444444-4444-4444-8444-444444444444', array['dinking'], true);
select tests.act_as('fc222222-2222-4222-8222-222222222222');
select tests.expect_error($$ select public.rate_shared_skill('fc000000-0000-4000-8000-000000000001', 'dinking', 3::smallint) $$, 'a player cannot rate before accepting the game');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'shot_label', '{"time_seconds":24.13,"track_id":3}', '{"shot_type":"drop"}') $$, 'or correct it');
select public.respond_game_tag((select id from public.my_game_shares()), true);
select tests.act_as('fc333333-3333-4333-8333-333333333333');
select public.respond_game_tag((select id from public.my_game_shares()), true);
select public.rate_shared_skill('fc000000-0000-4000-8000-000000000001', 'serve', 2::smallint);

select tests.act_as('fc444444-4444-4444-8444-444444444444');
select tests.expect_true(not (public.shared_report('fc000000-0000-4000-8000-000000000001') ->> 'can_rate')::boolean, 'a partner who did not play is told they cannot rate');
select tests.expect_error($$ select public.rate_shared_skill('fc000000-0000-4000-8000-000000000001', 'dinking', 3::smallint) $$, 'a partner who did not play cannot rate');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'player_track', '{}', '{"track_id":3}') $$, 'or correct the video');
select tests.expect_true(public.add_peer_note('fc000000-0000-4000-8000-000000000001', 3, 'Nice', 'dinking') is not null, 'but can still comment on the asked skill');
select tests.act_as('fc555555-5555-4555-8555-555555555555');
select tests.expect_error($$ select public.rate_shared_skill('fc000000-0000-4000-8000-000000000001', 'dinking', 3::smallint) $$, 'a stranger cannot rate');
select tests.expect_error($$ select * from public.session_corrections('fc000000-0000-4000-8000-000000000001') $$, 'a stranger cannot list corrections');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'player_track', '{}', '{"track_id":3}') $$, 'a stranger cannot correct');

-- ── Suggesting ──────────────────────────────────────────────────────────
select tests.act_as('fc222222-2222-4222-8222-222222222222');
select public.rate_shared_skill('fc000000-0000-4000-8000-000000000001', 'dinking', 3::smallint);
select tests.expect_count($$ select 1 from public.session_peer_ratings('fc000000-0000-4000-8000-000000000001') $$, 1, 'a player sees only their own ratings');
select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'shot_label', '{"time_seconds":24.13,"track_id":3}', '{"shot_type":"lob"}');
select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'shot_label', '{"time_seconds":24.13,"track_id":3}', '{"shot_type":"drop","extra":"x"}');
select tests.expect_true((select count(*) = 1 and bool_and(original_value ->> 'shot_type' = 'drive' and corrected_value = '{"shot_type":"drop"}' and status = 'proposed')
  from public.session_corrections('fc000000-0000-4000-8000-000000000001')), 'suggesting again replaces the open suggestion; the original comes from the result');
select tests.expect_true(public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'shot_label', '{"time_seconds":30,"track_id":null}', '{"not_a_shot":true}') is not null, 'a shot with no known hitter can be marked as not a shot');
select tests.expect_true(public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'rally_boundary', '{"rally_index":1}', '{"end_s":31}') is not null, 'a rally end can be corrected');
select tests.expect_true(public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'player_track', '{}', '{"track_id":3}') is not null, 'the player can be corrected');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'shot_label', '{"time_seconds":25,"track_id":3}', '{"shot_type":"drop"}') $$, 'a shot that is not in the result is rejected');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'shot_label', '{"time_seconds":24.13,"track_id":3}', '{"shot_type":"smash"}') $$, 'unknown shot types are rejected');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'shot_label', null, null) $$, 'empty input is rejected');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'rally_boundary', '{"rally_index":0}', '{"end_s":25}') $$, 'a rally cannot run into the next one');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'rally_boundary', '{"rally_index":0}', '{"end_s":1}') $$, 'or end before it starts');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'player_track', '{}', '{"track_id":9}') $$, 'someone off the court cannot be picked');
select tests.expect_error($$ insert into public.analysis_corrections (session_id, run_id, owner_id, author_id, kind, target_key, original_value, corrected_value, status)
  values ('fc000000-0000-4000-8000-000000000001', 'fca00000-0000-4000-8000-000000000001', 'fc111111-1111-4111-8111-111111111111', auth.uid(), 'shot_label', 'x', '{}', '{}', 'accepted') $$, 'corrections cannot be written directly');
select tests.expect_error($$ select public.respond_correction((select id from public.session_corrections('fc000000-0000-4000-8000-000000000001') where kind = 'player_track'), true) $$, 'the author cannot accept their own correction');
select public.withdraw_correction((select id from public.session_corrections('fc000000-0000-4000-8000-000000000001') where kind = 'rally_boundary'));
select tests.expect_count($$ select 1 from public.session_corrections('fc000000-0000-4000-8000-000000000001') $$, 3, 'an open suggestion can be taken back');

select tests.act_as('fc333333-3333-4333-8333-333333333333');
select tests.expect_count($$ select 1 from public.session_corrections('fc000000-0000-4000-8000-000000000001') $$, 0, 'another player does not see open suggestions');
select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'shot_label', '{"time_seconds":24.13,"track_id":3}', '{"shot_type":"dink"}');

-- ── The owner decides ───────────────────────────────────────────────────
select tests.act_as('fc111111-1111-4111-8111-111111111111');
select tests.expect_count($$ select 1 from public.analysis_corrections where status = 'proposed' $$, 4, 'the owner sees every open suggestion');
select tests.expect_count($$ select 1 from public.peer_ratings $$, 2, 'and ratings from both players');
select public.respond_correction((select id from public.session_corrections('fc000000-0000-4000-8000-000000000001') where author_name = 'Carlo' and corrected_value ? 'shot_type'), true);
select public.respond_correction((select id from public.session_corrections('fc000000-0000-4000-8000-000000000001') where author_name = 'Dee'), true);
select tests.expect_true((select array_agg(author_name) = array['Dee'] from public.session_corrections('fc000000-0000-4000-8000-000000000001') where status = 'accepted'),
  'accepting a second correction of the same shot replaces the first');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'shot_label', '{"time_seconds":24.13,"track_id":3}', '{"shot_type":"drop"}') $$, 'the owner cannot correct their own shots');
select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'player_track', '{}', '{"track_id":1}');
select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'player_track', '{}', '{"track_id":3}');
select tests.expect_true((select array_agg(corrected_value ->> 'track_id') = array['3'] from public.session_corrections('fc000000-0000-4000-8000-000000000001') where kind = 'player_track' and status = 'accepted'),
  'the owner saying which player they are counts at once, and can change');
select tests.act_as('fc444444-4444-4444-8444-444444444444');
select tests.expect_count($$ select 1 from public.session_corrections('fc000000-0000-4000-8000-000000000001') $$, 2, 'a partner with the video sees accepted corrections only');
select tests.expect_count($$ select 1 from public.analysis_corrections $$, 0, 'and cannot read the table');

-- ── A new analysis, and leaving the game ────────────────────────────────
reset role;
update public.analysis_results set run_id = 'fca00000-0000-4000-8000-000000000002' where session_id = 'fc000000-0000-4000-8000-000000000001';
set role authenticated;
select tests.act_as('fc111111-1111-4111-8111-111111111111');
select tests.expect_count($$ select 1 from public.session_corrections('fc000000-0000-4000-8000-000000000001') $$, 0, 'corrections of an older analysis are not used on a new one');
select public.untag_buddy_in_game('fc000000-0000-4000-8000-000000000001', 'fc222222-2222-4222-8222-222222222222');
select tests.act_as('fc222222-2222-4222-8222-222222222222');
select tests.expect_error($$ select public.rate_shared_skill('fc000000-0000-4000-8000-000000000001', 'dinking', 4::smallint) $$, 'someone removed from the game cannot rate it');
select tests.expect_error($$ select public.suggest_correction('fc000000-0000-4000-8000-000000000001', 'player_track', '{}', '{"track_id":3}') $$, 'or correct it');
reset role;
select set_config('request.jwt.claims', '', false);
