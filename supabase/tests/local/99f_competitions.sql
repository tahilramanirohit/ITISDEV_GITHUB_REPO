-- Update 22: leveling games and round robin.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

-- 1 Olga = organizer, 2 Quin = queuemaster, 3-8 = players, 9 Xia = stranger.
insert into auth.users (id, email) select ('fc' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid, 'c22-' || n || '@example.test' from generate_series(1, 9) n;
insert into public.profiles (id, display_name, self_level, is_adult_confirmed)
select ('fc' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid, (array['Olga','Quin','Ana','Ben','Cleo','Dan','Eve','Fay','Xia'])[n], 'Novice', true from generate_series(1, 9) n;
create or replace function tests.u(n integer) returns uuid language sql immutable as $$ select ('fc' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid $$;
create or replace function tests.be(n integer) returns void language sql as $$ select tests.act_as(tests.u(n)) $$;
create table tests.v (k text primary key, id uuid, t text);
grant all on tests.v to authenticated;
create or replace function tests.g(p text) returns uuid language sql stable as $$ select id from tests.v where k = p $$;
create or replace function tests.game(r integer, a integer[], b integer[]) returns jsonb language sql immutable as $$
  select jsonb_build_object('round', r, 'a', (select jsonb_agg(tests.u(x)) from unnest(a) x), 'b', (select jsonb_agg(tests.u(x)) from unnest(b) x)) $$;
-- The nth game of a competition, as the caller sees it.
create or replace function tests.match(c text, n integer) returns uuid language sql stable as $$
  select (e ->> 'id')::uuid from jsonb_array_elements(public.competition(tests.g(c)) -> 'games') with ordinality x(e, o) where o = n $$;
create or replace function tests.state(c text) returns text language sql stable as $$
  select string_agg(e ->> 'status', ',' order by o) from jsonb_array_elements(public.competition(tests.g(c)) -> 'games') with ordinality x(e, o) $$;
-- One leveling game from check-in to settled score, run by the queuemaster. Leaves the queuemaster signed in.
create or replace procedure tests.level_game(a integer, b integer, sa integer, sb integer, track text default 'competition') language plpgsql as $$
declare g uuid; begin
  perform tests.be(a); perform public.join_queue(tests.g('day'), track, 'singles');
  perform tests.be(b); perform public.join_queue(tests.g('day'), track, 'singles');
  perform tests.be(2); g := public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(a)], array[tests.u(b)]);
  perform public.start_pairing(g); commit; perform public.report_score(g, sa::smallint, sb::smallint); commit;
end $$;
grant execute on all routines in schema tests to authenticated;
set role authenticated;

select tests.be(1);
insert into tests.v (k, id) select 'club', public.create_community('Rally Club');
update tests.v set t = (public.my_communities() -> 0 ->> 'join_code') where k = 'club';
do $$ begin for n in 2..8 loop perform tests.be(n); perform public.join_community((select t from tests.v where k = 'club')); end loop; end $$;
select tests.be(1);
insert into tests.v (k, id) select 'day', public.create_play_day(tests.g('club'), now(), (now() at time zone 'utc')::date, 2::smallint);
select public.set_queuemaster(tests.g('day'), tests.u(2));

-- ── Leveling games ──────────────────────────────────────────────────────
select tests.be(2);
select tests.expect_error($$ select public.create_competition(tests.g('day'), 'leveling') $$, 'the queuemaster cannot turn leveling games on');
select public.set_play_day(tests.g('day'), 'open');
call tests.level_game(3, 4, 11, 1);
select tests.be(1);
select tests.expect_count($$ select 1 from public.club_levels(tests.g('club')) $$, 0, 'games before leveling is on do not count');
insert into tests.v (k, id) select 'lev', public.create_competition(tests.g('day'), 'leveling');
select tests.expect_true(public.create_competition(tests.g('day'), 'leveling') = tests.g('lev'), 'turning it on twice changes nothing');
do $$ begin for i in 1..4 loop call tests.level_game(3, 4, 11, i); end loop; call tests.level_game(3, 4, 3, 11, 'practice'); end $$;
select tests.be(1);
select tests.expect_true((select games = 4 and won = 4 and suggested_level is null from public.club_levels(tests.g('club')) where player_id = tests.u(3)), 'four wins are not enough yet, and practice games never count');
select tests.expect_error($$ select public.decide_level(tests.g('club'), tests.u(3), true) $$, 'so there is nothing to decide');
call tests.level_game(3, 4, 9, 11);
select tests.be(1);
select tests.expect_true((select games = 5 and won = 4 and suggested_level = 'intermediate' from public.club_levels(tests.g('club')) where player_id = tests.u(3)), 'winning 4 of 5 suggests one level up');
select tests.expect_true((select won = 1 and suggested_level = 'beginner' from public.club_levels(tests.g('club')) where player_id = tests.u(4)), 'losing 4 of 5 suggests one level down');
select tests.expect_true((select level = 'novice' from public.community_people(tests.g('club')) where player_id = tests.u(3)), 'nothing changes by itself');
select tests.be(3);
select tests.expect_count($$ select 1 from public.club_levels(tests.g('club')) $$, 1, 'a player sees only their own count');
select tests.expect_error($$ select public.decide_level(tests.g('club'), tests.u(3), true) $$, 'and cannot decide their own level');
select tests.be(2);
select tests.expect_error($$ select public.decide_level(tests.g('club'), tests.u(3), true) $$, 'nor can the queuemaster');
select tests.be(1);
select public.decide_level(tests.g('club'), tests.u(3), true);
select public.decide_level(tests.g('club'), tests.u(4), false);
select tests.expect_true((select string_agg(level, ',' order by display_name) = 'intermediate,novice' from public.community_people(tests.g('club')) where player_id in (tests.u(3), tests.u(4))), 'the organizer accepts one and keeps the other');
select tests.expect_count($$ select 1 from public.club_levels(tests.g('club')) $$, 0, 'and both counts start again');
call tests.level_game(3, 4, 11, 2);
select tests.be(1);
select tests.expect_count($$ select 1 from public.club_levels(tests.g('club')) $$, 0, 'a higher level beating a lower one counts for neither');
call tests.level_game(3, 4, 5, 11);
select tests.be(1);
select tests.expect_count($$ select 1 from public.club_levels(tests.g('club')) $$, 2, 'an upset counts for both');
select public.set_community_member(tests.g('club'), tests.u(4), null, 'novice');
select tests.expect_count($$ select 1 from public.club_levels(tests.g('club')) $$, 1, 'an organizer setting a level starts that count again');
select public.finish_competition(tests.g('lev'));
call tests.level_game(3, 4, 5, 11);
select tests.be(3);
select tests.expect_true((select games = 1 from public.club_levels(tests.g('club'))), 'games after it is turned off do not count');
select tests.expect_true((select count(*) filter (where session_context = 'leveling_game' and title = 'Leveling game at Rally Club' and track = 'competition') = 7 from public.sessions), 'leveling games are saved as such');

-- ── Round robin: sign-up ────────────────────────────────────────────────
select tests.expect_error($$ select public.create_competition(tests.g('day'), 'round_robin', 'Mine', 'singles') $$, 'a member cannot set up a round robin');
select tests.be(1);
select tests.expect_error($$ select public.create_competition(tests.g('day'), 'ladder', 'L', 'singles') $$, 'no ladder yet');
insert into tests.v (k, id) select 'rr', public.create_competition(tests.g('day'), 'round_robin', ' December round robin ', 'singles');
insert into tests.v (k, id) select 'rr2', public.create_competition(tests.g('day'), 'round_robin', 'Doubles night', 'doubles');
select tests.be(9);
select tests.expect_error($$ select public.join_competition(tests.g('rr')) $$, 'a stranger cannot join');
select tests.expect_error($$ select public.competition(tests.g('rr')) $$, 'or see it');
select tests.expect_error($$ select * from public.competitions $$, 'the tables cannot be read directly');
select tests.expect_error($$ select * from public.competition_entries $$, 'nor who is in');
select tests.be(2);
select tests.expect_error($$ select public.join_competition(tests.g('rr')) $$, 'the queuemaster does not play');
do $$ begin for n in 3..6 loop perform tests.be(n); perform public.join_competition(tests.g('rr')); end loop; perform public.join_competition(tests.g('rr')); end $$;
select tests.expect_error($$ select public.join_competition(tests.g('rr2')) $$, 'one round robin a day each');
select tests.expect_error($$ select public.leave_competition(tests.g('rr'), tests.u(3)) $$, 'a player cannot take someone else out');
select public.leave_competition(tests.g('rr'), tests.u(6));
select tests.be(1);
select tests.expect_error($$ select public.set_queuemaster(tests.g('day'), tests.u(3)) $$, 'someone signed up cannot become the queuemaster');
select tests.be(3);
select public.join_queue(tests.g('day'), 'practice', 'singles');
select tests.expect_error($$ select public.start_competition(tests.g('rr'), '[]') $$, 'a player cannot start it');

-- ── Starting with a schedule ────────────────────────────────────────────
select tests.be(2);
select tests.expect_error($$ select public.start_competition(tests.g('rr'), jsonb_build_array(tests.game(1, '{3}', '{4}'))) $$, 'everyone signed up must have a game');
select tests.expect_error($$ select public.start_competition(tests.g('rr'), jsonb_build_array(tests.game(1, '{3}', '{4}'), tests.game(2, '{5}', '{6}'))) $$, 'only players who signed up');
select tests.expect_error($$ select public.start_competition(tests.g('rr'), jsonb_build_array(tests.game(1, '{3}', '{4}'), tests.game(1, '{3}', '{5}'))) $$, 'one game per round each');
select tests.expect_error($$ select public.start_competition(tests.g('rr'), jsonb_build_array(tests.game(1, '{3}', '{4}'), tests.game(2, '{4}', '{3}'), tests.game(3, '{4}', '{5}'))) $$, 'singles players meet once');
select tests.expect_error($$ select public.start_competition(tests.g('rr'), jsonb_build_array(tests.game(1, '{3}', '{3}'))) $$, 'nobody plays themselves');
select tests.expect_true(tests.state('rr') is null, 'a refused schedule leaves nothing behind');
select public.start_competition(tests.g('rr'), jsonb_build_array(tests.game(1, '{3}', '{4}'), tests.game(2, '{4}', '{5}'), tests.game(3, '{5}', '{3}')));
select tests.expect_true(tests.state('rr') = 'scheduled,scheduled,scheduled', 'the queuemaster starts it with the schedule');
select tests.expect_error($$ select public.start_competition(tests.g('rr'), jsonb_build_array(tests.game(1, '{3}', '{4}'))) $$, 'only once');
select tests.expect_true(public.play_day(tests.g('day')) -> 'queue' = '[]', 'its players leave the queue');
select tests.expect_true(not exists (select 1 from jsonb_array_elements(public.play_day(tests.g('day')) -> 'games') g where g ->> 'status' = 'scheduled'), 'the play day does not list games still to be called');
select tests.be(3);
select tests.expect_error($$ select public.join_queue(tests.g('day'), 'practice', 'singles') $$, 'and cannot join the queue again meanwhile');
select tests.be(6);
select tests.expect_error($$ select public.join_competition(tests.g('rr')) $$, 'nobody joins after the start');

-- ── Playing it ──────────────────────────────────────────────────────────
insert into tests.v (k, id) select 'm1', tests.match('rr', 1);
insert into tests.v (k, id) select 'm2', tests.match('rr', 2);
insert into tests.v (k, id) select 'm3', tests.match('rr', 3);
select tests.be(3);
select tests.expect_error($$ select public.call_match(tests.g('m1'), 1::smallint) $$, 'a player cannot call games');
select tests.expect_error($$ select public.start_pairing(tests.g('m1')) $$, 'or start one that was not called');
select tests.be(2);
select tests.expect_error($$ select public.call_match(tests.g('m1'), 3::smallint) $$, 'only courts that exist');
select public.call_match(tests.g('m1'), 1::smallint);
select tests.expect_error($$ select public.call_match(tests.g('m3'), 1::smallint) $$, 'one game per court');
select tests.expect_error($$ select public.call_match(tests.g('m2'), 2::smallint) $$, 'nobody is on two courts at once');
select tests.be(3);
select tests.expect_true(public.community_waiting() = 1, 'the called player is told');
select public.call_off_pairing(tests.g('m1'));
select tests.expect_true(tests.state('rr') = 'scheduled,scheduled,scheduled', 'a skipped game goes back to the schedule');
select tests.be(2);
select public.call_match(tests.g('m3'), 2::smallint);
select public.start_pairing(tests.g('m3'));
select tests.expect_error($$ select public.swap_pairing_player(tests.g('m3'), tests.u(5), tests.u(3)) $$, 'players are not swapped in from the queue');
select tests.expect_error($$ select public.swap_match_player(tests.g('m1'), tests.u(3), tests.u(5)) $$, 'singles players are not swapped');
select tests.expect_error($$ select public.leave_competition(tests.g('rr'), tests.u(3)) $$, 'nobody leaves from the court');
select tests.be(5);
select public.report_score(tests.g('m3'), 11::smallint, 6::smallint);
select tests.expect_error($$ select public.confirm_score(tests.g('m3')) $$, 'the other side confirms, as in the queue');
select tests.be(3);
select public.confirm_score(tests.g('m3'));
select tests.expect_count($$ select 1 from public.sessions where title = 'December round robin at Rally Club' and session_context = 'tournament' and track = 'competition' and match_result = 'loss' and match_score = '6-11' $$, 1, 'the game is in Sessions under the round robin''s name');
select public.leave_competition(tests.g('rr'), tests.u(3));
select tests.expect_true(tests.state('rr') = 'scheduled,confirmed', 'leaving cancels the games left and keeps the results');
select public.join_queue(tests.g('day'), 'practice', 'singles');
select tests.be(2);
select public.finish_competition(tests.g('rr'));
select tests.expect_true(tests.state('rr') = 'confirmed' and public.competition(tests.g('rr')) ->> 'status' = 'finished', 'ending it early keeps the results');

-- ── Doubles: changing partners ──────────────────────────────────────────
do $$ begin for n in 4..8 loop perform tests.be(n); perform public.join_competition(tests.g('rr2')); end loop; perform tests.be(1); perform public.join_competition(tests.g('rr2')); end $$;
select tests.expect_true((public.competition(tests.g('rr2')) -> 'entries' -> 5 ->> 'name') = 'Olga', 'an organizer can play too');
select tests.be(2);
select public.start_competition(tests.g('rr2'), jsonb_build_array(tests.game(1, '{4,5}', '{6,7}'), tests.game(2, '{8,1}', '{4,6}')));
insert into tests.v (k, id) select 'd1', tests.match('rr2', 1);
select tests.be(4);
select tests.expect_error($$ select public.swap_match_player(tests.g('d1'), tests.u(4), tests.u(6)) $$, 'a player cannot change partners');
select tests.be(2);
select public.swap_match_player(tests.g('d1'), tests.u(5), tests.u(6));
select public.swap_match_player(tests.g('d1'), tests.u(7), tests.u(8));
select tests.expect_true((select string_agg(p ->> 'name', ',' order by p ->> 'side', p ->> 'name') = 'Ben,Dan,Cleo,Fay' from jsonb_array_elements(public.competition(tests.g('rr2')) -> 'games' -> 0 -> 'players') p), 'the queuemaster changes partners and brings in someone resting');
select tests.expect_error($$ select public.swap_match_player(tests.g('d1'), tests.u(4), tests.u(3)) $$, 'but nobody from outside');
select tests.be(8);
select public.leave_community(tests.g('club'));
select tests.be(2);
select tests.expect_true(tests.state('rr2') is null, 'leaving the club cancels that player''s games');
select tests.be(1);
insert into tests.v (k, id) select 'rr3', public.create_competition(tests.g('day'), 'round_robin', 'Never started', 'doubles');
select public.set_play_day(tests.g('day'), 'closed');
select tests.expect_error($$ select public.competition(tests.g('rr3')) $$, 'closing the day drops a sign-up that never started');
select tests.expect_true(public.competition(tests.g('rr2')) ->> 'status' = 'finished', 'and finishes the rest');
select tests.expect_error($$ select public.level_progress(tests.g('club')) $$, 'helper functions cannot be called');
select tests.expect_true(jsonb_array_length(public.my_communities() -> 0 -> 'days' -> 0 -> 'competitions') = 3, 'the club lists the day''s competitions');
reset role;
drop table tests.v;
drop procedure tests.level_game;
select set_config('request.jwt.claims', '', false);
