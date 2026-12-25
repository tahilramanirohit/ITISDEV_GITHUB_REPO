-- Update 24: starting skills lock, club against club, and ladder nights.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

-- 1-10 play for Kitchen Line (1 creator, 2 queuemaster), 11-14 for Baseline Crew (11 creator), 20 is in neither.
create or replace function tests.u(n integer) returns uuid language sql immutable as $$ select ('ab' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid $$;
create or replace function tests.be(n integer) returns void language sql as $$ select tests.act_as(tests.u(n)) $$;
insert into auth.users (id, email) select tests.u(n), 'c24-' || n || '@example.test' from generate_series(1, 20) n;
insert into public.profiles (id, display_name, self_level, is_adult_confirmed) select tests.u(n), 'P' || lpad(n::text, 2, '0'), 'Novice', true from generate_series(1, 20) n;
create table tests.v (k text primary key, id uuid, t text);
grant all on tests.v to authenticated;
create or replace function tests.g(p text) returns uuid language sql stable as $$ select id from tests.v where k = p $$;
-- Tonight's order on the ladder, as player numbers.
create or replace function tests.ladder(p text) returns text language sql stable as $$
  select string_agg(ltrim(substr(e ->> 'name', 2), '0'), ',' order by (e ->> 'position')::int) from jsonb_array_elements(public.competition(tests.g(p)) -> 'entries') e $$;
create or replace function tests.club_order(p text) returns text language sql stable as $$
  select string_agg(ltrim(substr(name, 2), '0'), ',' order by place) from public.club_ladder_list(tests.g('club')) where play_format = p $$;
create or replace function tests.pair(p text, a integer, b integer) returns uuid language sql stable as $$
  select (g ->> 'id')::uuid from jsonb_array_elements(public.competition(tests.g(p)) -> 'games') g
  where g ->> 'status' = 'scheduled' and (select count(*) from jsonb_array_elements(g -> 'players') x where (x ->> 'player_id')::uuid in (tests.u(a), tests.u(b))) = 2 $$;
-- The queuemaster calls and starts a game, then (in a later transaction, as in real life) settles it for the side with n.
create or replace function tests.court(p text, a integer, b integer) returns void language plpgsql as $$
declare g uuid := tests.pair(p, a, b);
begin perform public.call_match(g, 1::smallint); perform public.start_pairing(g); end $$;
create or replace function tests.win(p text, n integer, won boolean) returns void language plpgsql security definer as $$
declare g uuid; s text;
begin
  select (q ->> 'id')::uuid, x ->> 'side' into g, s from jsonb_array_elements(public.competition(tests.g(p)) -> 'games') q, jsonb_array_elements(q -> 'players') x
   where q ->> 'status' = 'playing' and (x ->> 'player_id')::uuid = tests.u(n);
  -- The queuemaster may play in this game: then the other side confirms.
  if public.report_score(g, (case when (s = 'a') = won then 11 else 5 end)::smallint, (case when (s = 'a') = won then 5 else 11 end)::smallint) = 'reported' then
    perform tests.act_as((select pp.player_id from public.pairing_players pp join public.pairings x on x.id = pp.pairing_id where pp.pairing_id = g and pp.side <> x.reported_side limit 1));
    perform public.confirm_score(g); perform tests.be(2);
  end if;
end $$;
create or replace function tests.games(p jsonb) returns jsonb language sql immutable as $$
  select jsonb_agg(jsonb_build_object('round', 1, 'a', (select jsonb_agg(tests.u(v::int)) from jsonb_array_elements_text(g -> 0) v), 'b', (select jsonb_agg(tests.u(v::int)) from jsonb_array_elements_text(g -> 1) v))) from jsonb_array_elements(p) g $$;
create or replace function tests.us(variadic n integer[]) returns uuid[] language sql immutable as $$ select array_agg(tests.u(x) order by o) from unnest(n) with ordinality t(x, o) $$;
grant execute on all functions in schema tests to authenticated;
set role authenticated;

-- ── Starting skills ─────────────────────────────────────────────────────
select tests.be(20);
update public.profiles set baseline_ratings = '{"serve": 2}' where id = tests.u(20);
update public.profiles set baseline_ratings = '{"serve": 3}', onboarding_completed_at = now() where id = tests.u(20);
select tests.expect_error($$ update public.profiles set baseline_ratings = '{"serve": 5}' where id = tests.u(20) $$, 'starting skills cannot be changed after joining');
select tests.expect_error($$ update public.profiles set baseline_ratings = '{}' where id = tests.u(20) $$, 'or emptied');
update public.profiles set onboarding_completed_at = null where id = tests.u(20);
select tests.expect_error($$ update public.profiles set baseline_ratings = '{"serve": 5}' where id = tests.u(20) $$, 'also not by asking to join again');
update public.profiles set self_level = 'Advanced', baseline_ratings = '{"serve": 3}' where id = tests.u(20);
select tests.expect_count($$ select 1 from public.profiles where id = tests.u(20) and self_level = 'Advanced' and onboarding_completed_at is not null $$, 1, 'the level can still go up');

-- ── Club against club ───────────────────────────────────────────────────
select tests.be(1);
insert into tests.v (k, id) select 'club', public.create_community('Kitchen Line', 'Pasig');
select public.edit_club(tests.g('club'), 'Kitchen Line', null, null, null, null, true);
select tests.be(11);
insert into tests.v (k, id) select 'rival', public.create_community('Baseline Crew', 'Taguig');
select public.edit_club(tests.g('rival'), 'Baseline Crew', null, null, null, null, true);
do $$ begin for n in 2..10 loop perform tests.be(n); perform public.ask_to_join(tests.g('club')); end loop;
  for n in 12..14 loop perform tests.be(n); perform public.ask_to_join(tests.g('rival')); end loop; end $$;
select tests.be(1);
insert into tests.v (k, id) select 'day', public.save_event(tests.g('club'), null, 'Friendly', date_trunc('hour', now()), null, (now() at time zone 'utc')::date, null, 2::smallint, null, array[tests.u(2)]);
select tests.expect_error($$ select public.create_club_match(tests.g('day'), tests.g('club'), 'doubles') $$, 'a club cannot play itself');
insert into tests.v (k, id) select 'm', public.create_club_match(tests.g('day'), tests.g('rival'), 'doubles');
select tests.expect_error($$ select public.create_club_match(tests.g('day'), tests.g('rival'), 'singles') $$, 'a club is invited once');
select tests.expect_error($$ select public.answer_club_match(tests.g('m'), true) $$, 'the host cannot accept for the other club');
select tests.be(12);
select tests.expect_error($$ select public.answer_club_match(tests.g('m'), true) $$, 'only admins answer an invitation');
select tests.expect_error($$ select public.competition(tests.g('m')) $$, 'members see the match once it is accepted');
select tests.expect_error($$ select public.play_day(tests.g('day')) $$, 'and the event too');
select tests.expect_true(public.club_matches(tests.g('rival')) = '[]', 'an open invitation is not in their club yet');
select tests.be(11);
select tests.expect_true(public.community_waiting() = 1 and public.club_matches(tests.g('rival')) -> 0 ->> 'other' = 'Kitchen Line', 'the invited club''s admin is told');
select tests.expect_true(public.competition(tests.g('m')) ->> 'rival_answer' = 'waiting', 'and can look at it before answering');
select public.answer_club_match(tests.g('m'), true);
select tests.expect_true(public.community_waiting() = 0, 'accepting clears it');
do $$ begin for n in 11..14 loop perform tests.be(n); perform public.go_to_event(tests.g('day')); end loop;
  for n in 1..10 loop perform tests.be(n); perform public.go_to_event(tests.g('day')); end loop; end $$;
select tests.be(12);
select tests.expect_true((public.club_events(tests.g('rival')) -> 0 ->> 'name') = 'Friendly' and jsonb_array_length(public.play_day(tests.g('day')) -> 'competitions') = 1, 'members of the invited club find the event in their own club');
select tests.expect_error($$ select public.set_club_lineup(tests.g('m'), 'b', array[tests.u(12)]) $$, 'members do not pick the players');
select tests.be(1);
select tests.expect_error($$ select public.set_club_lineup(tests.g('m'), 'b', array[tests.u(11)]) $$, 'an admin picks only for their own club');
select tests.expect_error($$ select public.set_club_lineup(tests.g('m'), 'a', array[tests.u(11)]) $$, 'and only their own members');
select tests.expect_true(jsonb_array_length(public.competition(tests.g('m')) -> 'bench') = 10 and public.competition(tests.g('m')) -> 'my_sides' = '["a"]', 'they choose from members who are going');
select public.set_club_lineup(tests.g('m'), 'a', tests.us(1, 3, 4, 5));
select public.set_play_day(tests.g('day'), 'open');
select tests.be(11);
select public.set_club_lineup(tests.g('m'), 'b', tests.us(11, 12, 13, 14));
select tests.be(14);
select public.leave_event(tests.g('day'));
select tests.be(2);
select tests.expect_true(jsonb_array_length(public.competition(tests.g('m')) -> 'entries') = 7, 'someone who cannot come drops out of the line-up');
select tests.be(14);
select public.go_to_event(tests.g('day'));
select tests.be(11);
select public.set_club_lineup(tests.g('m'), 'b', tests.us(11, 12, 13, 14));
select tests.be(3);
select tests.expect_error($$ select public.start_competition(tests.g('m'), tests.games('[[[1,3],[11,12]],[[4,5],[13,14]]]')) $$, 'a player cannot start the match');
select tests.be(2);
select tests.expect_error($$ select public.start_competition(tests.g('m'), tests.games('[[[1,11],[3,12]],[[4,5],[13,14]]]')) $$, 'every game has one side from each club');
select public.start_competition(tests.g('m'), tests.games('[[[1,3],[11,12]],[[4,5],[13,14]]]'));
select tests.expect_error($$ select public.swap_match_player(tests.pair('m', 1, 3), tests.u(1), tests.u(13)) $$, 'players are swapped within one club');
select public.swap_match_player(tests.pair('m', 1, 3), tests.u(1), tests.u(4));
select tests.expect_true(tests.pair('m', 3, 4) is not null and tests.pair('m', 1, 5) is not null, 'and trade games');
select tests.court('m', 3, 4); select tests.win('m', 3, true);
select tests.be(13);
select tests.expect_error($$ select public.join_queue(tests.g('day'), 'competition', 'doubles') $$, 'players of a match are not also in the queue');
insert into tests.v (k, id) values ('g', tests.pair('m', 13, 14));
select tests.be(2);
select public.call_match(tests.g('g'), 1::smallint); select public.start_pairing(tests.g('g'));
select tests.be(13);
select tests.expect_true(public.report_score(tests.g('g'), 6::smallint, 11::smallint) = 'reported', 'the invited club enters a score');
select tests.expect_error($$ select public.confirm_score(tests.g('g')) $$, 'which it cannot confirm itself');
select tests.be(5);
select public.confirm_score(tests.g('g'));
select tests.expect_count($$ select 1 from public.sessions where title = 'Kitchen Line vs Baseline Crew at Kitchen Line' and match_result = 'loss' and track = 'competition' $$, 1, 'the game is saved in their Sessions');
select tests.be(2);
select public.finish_competition(tests.g('m'));
select tests.be(12);
select tests.expect_true((select (x ->> 'won_a')::int = 1 and (x ->> 'won_b')::int = 1 and x ->> 'side' = 'b' from jsonb_array_elements(public.club_matches(tests.g('rival'))) x), 'both clubs see the result');
select tests.expect_count($$ select 1 from public.queue_game_players(tests.g('g')) $$, 0, 'someone who was not in a game cannot rate it');
select tests.be(13);
select tests.expect_count($$ select 1 from public.queue_game_players(tests.g('g')) $$, 3, 'players of both clubs can rate each other');
select tests.be(20);
select tests.expect_error($$ select public.competition(tests.g('m')) $$, 'other clubs do not see it');
-- A no.
select tests.be(1);
insert into tests.v (k, id) select 'm2', public.create_club_match(tests.g('day'), tests.g('rival'), 'singles');
select tests.be(11);
select public.answer_club_match(tests.g('m2'), true);
select public.set_club_lineup(tests.g('m2'), 'b', tests.us(11));
select public.answer_club_match(tests.g('m2'), false);
select tests.expect_error($$ select public.answer_club_match(tests.g('m2'), true) $$, 'a no is final for that invitation');
select tests.be(1);
select tests.expect_true(public.competition(tests.g('m2')) ->> 'rival_answer' = 'declined' and public.competition(tests.g('m2')) -> 'entries' = '[]', 'the host sees the no');
select tests.expect_error($$ select public.start_competition(tests.g('m2'), tests.games('[[[1],[11]]]')) $$, 'and cannot start it');
select public.finish_competition(tests.g('m2'));

-- ── Ladder: new partner every round ─────────────────────────────────────
insert into tests.v (k, id) select 'l1', public.create_competition(tests.g('day'), 'ladder', 'Tuesday ladder', 'doubles');
do $$ begin for n in 1..9 loop perform tests.be(n); perform public.join_competition(tests.g('l1')); end loop; end $$;
select tests.be(3);
select tests.expect_error($$ select public.start_ladder(tests.g('l1'), 'matchmaking', tests.us(1,2,3,4,5,6,7,8,9)) $$, 'a player cannot start the ladder');
select tests.be(2);
select tests.expect_error($$ select public.start_ladder(tests.g('l1'), 'matchmaking', tests.us(1,2,3,4,5,6,7,8,8)) $$, 'the order has everyone once');
select tests.expect_error($$ select public.start_ladder(tests.g('l1'), 'locked', tests.us(1,2,3,4,5,6,7,8,9)) $$, 'locked partners need an even number');
select public.start_ladder(tests.g('l1'), 'matchmaking', tests.us(1,2,3,4,5,6,7,8,9));
select tests.expect_error($$ select public.start_ladder_round(tests.g('l1'), 2::smallint, tests.games('[[[1,4],[2,3]]]')) $$, 'rounds go in order');
select tests.expect_error($$ select public.start_ladder_round(tests.g('l1'), 1::smallint, tests.games('[[[1,4],[2,3]],[[1,8],[6,7]]]')) $$, 'nobody plays twice in a round');
select public.start_ladder_round(tests.g('l1'), 1::smallint, tests.games('[[[1,4],[2,3]],[[5,8],[6,7]]]'));
select tests.court('l1', 1, 4); select tests.win('l1', 1, false);
select tests.expect_true(tests.ladder('l1') = '1,2,3,4,5,6,7,8,9', 'nobody moves until the round is over');
select tests.expect_error($$ select public.start_ladder_round(tests.g('l1'), 2::smallint, tests.games('[[[1,4],[2,3]]]')) $$, 'and the next one waits for it');
select tests.court('l1', 5, 8); select tests.win('l1', 5, true);
select tests.expect_true(tests.ladder('l1') = '2,3,5,8,1,4,6,7,9', 'winners go up a rung, losers go down one, and whoever rested stays');
-- 7 rests and 9 plays. 1 and 9 win at the bottom and go up; 2 and 8 win at the top and stay.
select public.start_ladder_round(tests.g('l1'), 2::smallint, tests.games('[[[2,8],[3,5]],[[1,9],[4,6]]]'));
select tests.court('l1', 2, 8); select tests.win('l1', 2, true);
select tests.court('l1', 1, 9); select tests.win('l1', 1, true);
select tests.expect_true(tests.ladder('l1') = '2,8,1,9,3,5,4,7,6', 'a round moves only the people who played it');
-- Someone leaves in the middle of a round: their game is off and the others keep their places.
select public.start_ladder_round(tests.g('l1'), 3::smallint, tests.games('[[[2,9],[8,1]],[[3,4],[5,7]]]'));
select public.leave_competition(tests.g('l1'), tests.u(4));
select tests.court('l1', 2, 9); select tests.win('l1', 2, false);
select tests.expect_true(tests.ladder('l1') = '8,1,2,9,3,5,4,7,6', 'a cancelled game does not hold up the round');
select public.finish_competition(tests.g('l1'));
select tests.expect_true(tests.club_order('doubles') = '8,1,2,9,3,5,4,7,6', 'the night sets the club ladder');

-- ── Ladder: the same partner all night ──────────────────────────────────
select tests.be(1);
insert into tests.v (k, id) select 'l2', public.create_competition(tests.g('day'), 'ladder', 'Partner ladder', 'doubles');
do $$ declare n integer; begin foreach n in array array[8,1,2,3,5,4,6,10] loop perform tests.be(n); perform public.join_competition(tests.g('l2')); end loop; end $$;
select tests.expect_true((select (e ->> 'place')::int = 1 from jsonb_array_elements(public.competition(tests.g('l2')) -> 'entries') e where e ->> 'name' = 'P08'), 'the sign-up shows club ladder places');
select tests.be(2);
select public.start_ladder(tests.g('l2'), 'locked', tests.us(8,1,2,3,5,4,6,10));
select tests.expect_true((select count(*) = 2 and min(e ->> 'team') = '4' from jsonb_array_elements(public.competition(tests.g('l2')) -> 'entries') e where e ->> 'name' in ('P06', 'P10') and e ->> 'team' = '4'), 'partners next to each other are locked');
select public.start_ladder_round(tests.g('l2'), 1::smallint, tests.games('[[[8,1],[2,3]],[[5,4],[6,10]]]'));
select tests.court('l2', 2, 3); select tests.win('l2', 2, true);
select tests.court('l2', 6, 10); select tests.win('l2', 6, true);
select tests.expect_true(tests.ladder('l2') = '2,3,6,10,8,1,5,4', 'pairs move together');
select public.start_ladder_round(tests.g('l2'), 2::smallint, tests.games('[[[2,3],[6,10]],[[8,1],[5,4]]]'));
select tests.court('l2', 6, 10); select tests.win('l2', 6, true);
-- The night ends early. The finished game counts, the other one does not.
select public.finish_competition(tests.g('l2'));
select tests.expect_true(tests.ladder('l2') = '6,10,2,3,8,1,5,4', 'ending early counts the games that were played');
-- 7 and 9 did not play tonight, so they keep places 4 and 8. 10 is new and joins from the bottom.
select tests.expect_true(tests.club_order('doubles') = '6,10,2,9,3,8,1,7,5,4', 'tonight''s players trade the places they held');
select tests.expect_true(tests.club_order('singles') is null, 'singles has its own ladder');

-- ── Leaving ─────────────────────────────────────────────────────────────
select tests.be(9);
select public.leave_community(tests.g('club'));
select tests.be(2);
select tests.expect_true(tests.club_order('doubles') = '6,10,2,3,8,1,7,5,4', 'someone who left is not on the ladder');
select tests.be(1);
insert into tests.v (k, id) select 'l3', public.create_competition(tests.g('day'), 'ladder', 'Singles ladder', 'singles');
do $$ declare n integer; begin foreach n in array array[1,3,4,5] loop perform tests.be(n); perform public.join_competition(tests.g('l3')); end loop; end $$;
select tests.be(2);
select public.start_ladder(tests.g('l3'), null, tests.us(1,3,4,5));
select public.start_ladder_round(tests.g('l3'), 1::smallint, tests.games('[[[1],[3]],[[4],[5]]]'));
select tests.court('l3', 1, 3); select tests.win('l3', 1, true);
reset role;
select set_config('request.jwt.claims', '', false);
delete from auth.users where id = tests.u(5);
set role authenticated;
select tests.be(2);
select tests.expect_true((public.competition(tests.g('l3')) ->> 'round_done') = '1' and tests.ladder('l3') = '1,3,4', 'a deleted account does not hold up the round');
select tests.be(1);
select public.delete_club(tests.g('club'));
select tests.be(12);
select tests.expect_true(public.club_matches(tests.g('rival')) = '[]', 'deleting the host club deletes its matches');
select tests.expect_error($$ select * from public.club_ladder $$, 'nobody reads the ladder table directly');
reset role;
drop table tests.v;
select set_config('request.jwt.claims', '', false);
