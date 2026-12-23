-- Update 18: tracks, the quick check-in and goals per track.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

insert into auth.users (id, email) values
  ('fa111111-1111-4111-8111-111111111111', 'goals@example.test'),
  ('fa222222-2222-4222-8222-222222222222', 'other-goals@example.test');
set role authenticated;
select set_config('request.jwt.claim.sub', 'fa111111-1111-4111-8111-111111111111', false);
select set_config('request.jwt.claims', '{"sub":"fa111111-1111-4111-8111-111111111111"}', false);

insert into public.sessions (id, title, session_context, play_format) values
  ('fa000000-0000-4000-8000-000000000001', 'Casual', 'casual_match', 'doubles'),
  ('fa000000-0000-4000-8000-000000000002', 'Leveling', 'leveling_game', 'singles'),
  ('fa000000-0000-4000-8000-000000000003', 'Tournament', 'tournament', 'doubles'),
  ('fa000000-0000-4000-8000-000000000004', 'Practice game', 'practice', 'doubles'),
  ('fa000000-0000-4000-8000-000000000005', 'Wall', 'casual_match', 'wall_practice');
select tests.expect_true((select array_agg(track order by id) = array['competition','competition','competition','practice','practice']
  from public.sessions where id::text like 'fa000000%'), 'each session gets its track from its type');
select tests.expect_rows($$ update public.sessions set session_context = 'practice' where title = 'Casual' and track = 'competition' $$, 1, 'the type can be changed');
select tests.expect_true((select track = 'practice' from public.sessions where title = 'Casual'), 'changing the type moves the session to the other track');

insert into public.self_assessments (session_id, unforced_errors, trouble_skills)
  values ('fa000000-0000-4000-8000-000000000002', 'some', '{dinking,serve}');
select tests.expect_true((select ratings = '{}'::jsonb from public.self_assessments where session_id = 'fa000000-0000-4000-8000-000000000002'),
  'a check-in saves without any skill ratings');
select tests.expect_error($$ update public.self_assessments set trouble_skills = '{lobs}' where session_id = 'fa000000-0000-4000-8000-000000000002' $$, 'unknown trouble spots are rejected');
select tests.expect_error($$ update public.self_assessments set trouble_skills = '{serve,return,dinking,volleys}' where session_id = 'fa000000-0000-4000-8000-000000000002' $$, 'at most 3 trouble spots');

insert into public.player_goals (track, measure, skill, from_value, target_value, due_on) values
  ('competition', 'partner_rating', 'dinking', 2, 3, current_date + 28), ('competition', 'kitchen_share', null, 25, 40, current_date + 28),
  ('practice', 'court_test', 'serve', 9, 14, current_date + 28);
select tests.expect_error($$ insert into public.player_goals (track, measure, skill, from_value, target_value, due_on)
  values ('competition', 'partner_rating', 'serve', 2, 3, current_date + 28) $$, 'a third active goal in one track is rejected');
insert into public.player_goals (track, measure, skill, from_value, target_value, due_on) values ('practice', 'court_test', 'dinking', 8, 12, current_date + 28);
select tests.expect_count($$ select 1 from public.player_goals where status = 'active' $$, 4, 'each track has its own 2 goals');
select tests.expect_rows($$ update public.player_goals set status = 'ended' where track = 'competition' and skill = 'dinking' $$, 1, 'a goal can be ended');
insert into public.player_goals (track, measure, skill, from_value, target_value, due_on) values ('competition', 'partner_rating', 'serve', 2, 3, current_date + 28);
select tests.expect_error($$ update public.player_goals set status = 'active' where status = 'ended' $$, 'an ended goal cannot come back as a third');
select tests.expect_error($$ insert into public.player_goals (track, measure, skill, from_value, target_value, due_on, status)
  values ('practice', 'partner_rating', 'serve', 4, 6, current_date + 28, 'ended') $$, 'a rating goal stays within 5');
select tests.expect_error($$ insert into public.player_goals (track, measure, skill, from_value, target_value, due_on, status)
  values ('practice', 'kitchen_share', 'serve', 4, 6, current_date + 28, 'ended') $$, 'kitchen share has no skill');
select tests.expect_error($$ insert into public.player_goals (player_id, track, measure, skill, from_value, target_value, due_on)
  values ('fa222222-2222-4222-8222-222222222222', 'practice', 'court_test', 'serve', 4, 6, current_date + 28) $$, 'a player cannot set goals for someone else');

select set_config('request.jwt.claim.sub', 'fa222222-2222-4222-8222-222222222222', false);
select set_config('request.jwt.claims', '{"sub":"fa222222-2222-4222-8222-222222222222"}', false);
select tests.expect_count($$ select 1 from public.player_goals $$, 0, 'other players cannot read anyone''s goals');
select tests.expect_rows($$ update public.player_goals set status = 'ended' $$, 0, 'other players cannot change them');
select tests.expect_rows($$ delete from public.player_goals $$, 0, 'other players cannot delete them');
reset role;
select set_config('request.jwt.claims', '', false);
set role anon;
select tests.expect_error($$ select * from public.player_goals $$, 'signed-out visitors cannot read goals');
reset role;
