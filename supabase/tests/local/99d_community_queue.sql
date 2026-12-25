-- Update 20: communities, play days, the queue, pairings and scores.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

-- O = organizer, Q = queuemaster, A B C D E = players, X = stranger, K = did not confirm 18+.
insert into auth.users (id, email) select ('fd' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid, 'c20-' || n || '@example.test' from generate_series(1, 9) n;
insert into public.profiles (id, display_name, self_level, is_adult_confirmed)
select ('fd' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid, (array['Olga','Quin','Ana','Ben','Cleo','Dan','Eve','Xia','Kid'])[n], 'Intermediate (3.0-3.5)', n <> 9 from generate_series(1, 9) n;
create or replace function tests.u(n integer) returns uuid language sql immutable as $$ select ('fd' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid $$;
create or replace function tests.be(n integer) returns void language sql as $$ select tests.act_as(tests.u(n)) $$;
create table tests.v (k text primary key, id uuid, t text);
grant all on tests.v to authenticated;
create or replace function tests.g(p text) returns uuid language sql stable as $$ select id from tests.v where k = p $$;
create or replace function tests.entry(n integer) returns uuid language sql stable as $$
  select (e ->> 'id')::uuid from jsonb_array_elements(public.play_day(tests.g('day')) -> 'queue') e where (e ->> 'player_id')::uuid = tests.u(n) $$;
create or replace function tests.line() returns text language sql stable as $$
  select string_agg(e ->> 'name', ',' order by o) from jsonb_array_elements(public.play_day(tests.g('day')) -> 'queue') with ordinality q(e, o) $$;
grant execute on all functions in schema tests to authenticated;
set role authenticated;

-- ── Clubs ───────────────────────────────────────────────────────────────
select tests.be(9);
select tests.expect_error($$ select public.create_community('Kids club') $$, 'someone who did not confirm 18+ cannot create a club');
select tests.be(1);
select tests.expect_error($$ select public.create_community('  ') $$, 'a club needs a name');
insert into tests.v (k, id) select 'club', public.create_community('Kitchen Line Club', 'Court 9');
update tests.v set t = (public.my_communities() -> 0 ->> 'join_code') where k = 'club';
select public.edit_club(tests.g('club'), 'Kitchen Line Club', 'Court 9', null, null, null, true);
select tests.expect_true((select t ~ '^[A-HJ-NP-Z2-9]{8}$' from tests.v where k = 'club'), 'the organizer gets a join code without look-alikes');
select tests.be(8);
select tests.expect_true(public.my_communities() = '[]', 'a stranger has no clubs');
select tests.expect_error($$ select public.community_by_code('AAAAAAAA') $$, 'a wrong code shows nothing');
select tests.expect_true((select public.community_by_code(lower(left(t, 4) || '-' || right(t, 4))) ->> 'name' = 'Kitchen Line Club' from tests.v where k = 'club'), 'a valid code shows the name, in any spelling');
select tests.expect_error($$ select * from public.community_people(tests.g('club')) $$, 'but not the members');
select tests.expect_error($$ select * from public.communities $$, 'the tables cannot be read directly');
select tests.expect_error($$ select * from public.queue_entries $$, 'nor the queue');
select tests.expect_error($$ insert into public.community_members (community_id, player_id, role, level) values (tests.g('club'), auth.uid(), 'organizer', 'advanced') $$, 'nobody can add themselves directly');
select tests.expect_error($$ select public.save_pairing_sessions(gen_random_uuid()) $$, 'helper functions cannot be called');
do $$ begin for n in 2..7 loop perform tests.be(n); perform public.join_community((select t from tests.v where k = 'club')); end loop; end $$;
select tests.expect_true((public.my_communities() -> 0 -> 'join_code') = 'null'::jsonb, 'members do not see the join code');
select tests.expect_count($$ select 1 from public.community_people(tests.g('club')) $$, 7, 'members see each other');
select tests.expect_error($$ select public.set_community_member(tests.g('club'), tests.u(7), 'organizer') $$, 'a member cannot promote anyone');
select tests.expect_error($$ select public.create_play_day(tests.g('club'), now(), current_date, 2::smallint) $$, 'a member cannot create a play day');
select tests.be(1);
select tests.expect_error($$ select public.leave_community(tests.g('club')) $$, 'the only organizer cannot leave the others behind');
select tests.expect_error($$ select public.set_community_member(tests.g('club'), tests.u(1), 'member') $$, 'an organizer cannot demote themselves');
select public.set_community_member(tests.g('club'), tests.u(6), null, 'novice');
select tests.expect_true((select level = 'novice' from public.community_people(tests.g('club')) where player_id = tests.u(6)), 'the organizer sets the level in the club');

-- ── Checking in ─────────────────────────────────────────────────────────
insert into tests.v (k, id) select 'day', public.create_play_day(tests.g('club'), now(), (now() at time zone 'utc')::date, 2::smallint);
select tests.be(3);
select tests.expect_error($$ select public.join_queue(tests.g('day'), 'competition', 'doubles') $$, 'check-in is closed before the organizer opens the day');
select tests.expect_error($$ select public.set_play_day(tests.g('day'), 'open') $$, 'a player cannot open it');
select tests.be(1);
select public.set_queuemaster(tests.g('day'), tests.u(2));
select tests.be(2);
select public.set_play_day(tests.g('day'), 'open');
select public.set_queue_entry(public.join_queue(tests.g('day'), 'competition', 'doubles'), 'left'); -- a queuemaster can play too
select tests.expect_error($$ select public.set_queuemaster(tests.g('day'), null) $$, 'and cannot hand over the job');
select tests.be(8);
select tests.expect_error($$ select public.join_queue(tests.g('day'), 'competition', 'doubles') $$, 'a stranger cannot join the queue');
select tests.expect_error($$ select public.play_day(tests.g('day')) $$, 'or see the play day');
do $$ begin for n in 3..6 loop perform tests.be(n); perform public.join_queue(tests.g('day'), 'competition', 'doubles'); end loop;
  perform tests.be(7); perform public.join_queue(tests.g('day'), 'practice', 'doubles'); end $$;
select tests.expect_error($$ select public.join_queue(tests.g('day'), 'practice', 'singles') $$, 'one place in the line each');
select tests.expect_true(tests.line() = 'Ana,Ben,Cleo,Dan,Eve', 'first come, first in line');

-- ── The queuemaster changes the line ────────────────────────────────────
select tests.be(3);
select tests.expect_error($$ select public.move_in_queue(tests.entry(3), 1) $$, 'a player cannot move themselves up');
select tests.expect_error($$ select public.set_queue_entry(tests.entry(4), 'left') $$, 'or take someone else out');
select public.set_queue_entry(tests.entry(3), 'held');
select tests.be(2);
select public.move_in_queue(tests.entry(5), 1);
select tests.expect_true(tests.line() = 'Cleo,Ana,Ben,Dan,Eve', 'the queuemaster moves a player to the front');
select public.move_in_queue(tests.entry(5), 3);
select tests.expect_true(tests.line() = 'Ana,Ben,Cleo,Dan,Eve', 'or to any place');
select tests.expect_error($$ select public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(3), tests.u(4)], array[tests.u(5), tests.u(6)]) $$, 'someone resting cannot be called');
select public.set_queue_entry(tests.entry(3), 'waiting');
select tests.expect_error($$ select public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(3), tests.u(4)], array[tests.u(5), tests.u(7)]) $$, 'practice and competition players are not mixed');
select tests.expect_error($$ select public.call_pairing(tests.g('day'), 3::smallint, array[tests.u(3), tests.u(4)], array[tests.u(5), tests.u(6)]) $$, 'only courts that exist');
select tests.expect_error($$ select public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(3)], array[tests.u(5)]) $$, 'doubles needs four');
select tests.expect_error($$ select public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(3), tests.u(3)], array[tests.u(5), tests.u(6)]) $$, 'nobody plays twice in a game');
select tests.be(3);
select tests.expect_error($$ select public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(3), tests.u(4)], array[tests.u(5), tests.u(6)]) $$, 'a player cannot call games');

-- ── On court ────────────────────────────────────────────────────────────
select tests.be(2);
insert into tests.v (k, id) select 'g0', public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(3), tests.u(4)], array[tests.u(5), tests.u(6)]);
select tests.be(3);
select tests.expect_true(public.community_waiting() = 1, 'a called player has something waiting');
select public.call_off_pairing(tests.g('g0'));
select tests.expect_true(tests.line() = 'Ben,Cleo,Dan,Eve,Ana', 'skipping a turn: the others keep their places');
select tests.be(2);
insert into tests.v (k, id) select 'g1', public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(3), tests.u(4)], array[tests.u(5), tests.u(6)]);
select tests.be(3);
select tests.expect_error($$ select public.report_score(tests.g('g1'), 11::smallint, 8::smallint) $$, 'no score before the game starts');
select public.start_pairing(tests.g('g1'));
select tests.expect_error($$ select public.call_off_pairing(tests.g('g1')) $$, 'a player cannot call off a running game');
select tests.expect_error($$ select public.swap_pairing_player(tests.g('g1'), tests.u(4), tests.u(5)) $$, 'or swap players');
select tests.be(2);
select tests.expect_error($$ select public.swap_pairing_player(tests.g('g1'), tests.u(4), tests.u(7)) $$, 'someone waiting for practice cannot be swapped into competition');
select public.swap_pairing_player(tests.g('g1'), tests.u(4), tests.u(5));
select public.swap_pairing_player(tests.g('g1'), tests.u(4), tests.u(5));
select tests.be(7);
select public.set_queue_entry(tests.entry(7), 'left');
select public.join_queue(tests.g('day'), 'competition', 'doubles');
select tests.be(2);
select public.swap_pairing_player(tests.g('g1'), tests.u(4), tests.u(7));
select tests.expect_true(tests.line() = 'Ben', 'swapped out players are waiting again');
select public.swap_pairing_player(tests.g('g1'), tests.u(7), tests.u(4));
select tests.expect_error($$ select public.set_queue_entry((select id from public.queue_entries limit 1), 'left') $$, 'and the queue still cannot be read directly');

-- ── Scores ──────────────────────────────────────────────────────────────
select tests.be(8);
select tests.expect_error($$ select public.report_score(tests.g('g1'), 11::smallint, 8::smallint) $$, 'a stranger cannot enter a score');
select tests.be(7);
select tests.expect_error($$ select public.report_score(tests.g('g1'), 11::smallint, 8::smallint) $$, 'nor a member who is not in the game');
select tests.be(3);
select tests.expect_error($$ select public.report_score(tests.g('g1'), 11::smallint, 11::smallint) $$, 'a game has a winner');
select tests.expect_error($$ select public.report_score(tests.g('g1'), null, null) $$, 'a competition game needs a score');
select tests.expect_true(public.report_score(tests.g('g1'), 11::smallint, 8::smallint) = 'reported', 'one side enters the score');
select tests.expect_error($$ select public.confirm_score(tests.g('g1')) $$, 'and cannot confirm it');
select tests.be(4);
select tests.expect_error($$ select public.confirm_score(tests.g('g1')) $$, 'neither can their partner');
select tests.expect_count($$ select 1 from public.sessions $$, 0, 'nothing is saved before it is confirmed');
select tests.be(5);
select tests.expect_true(public.report_score(tests.g('g1'), 11::smallint, 9::smallint) = 'reported', 'the other side can send a different score');
select tests.expect_error($$ select public.confirm_score(tests.g('g1')) $$, 'then the first side confirms');
select tests.be(3);
select public.confirm_score(tests.g('g1'));
select public.confirm_score(tests.g('g1'));
select tests.expect_true((select count(*) = 1 and bool_and(match_result = 'win' and match_score = '11-9' and track = 'competition' and title = 'Open play at Kitchen Line Club'
  and play_format = 'doubles') from public.sessions), 'the game is in the winner''s Sessions, once');
select tests.expect_true((select string_agg(role || ':' || display_name, ',' order by role, display_name) from public.session_participants where display_name is not null) = 'opponent:Cleo,opponent:Dan,partner:Ben', 'with who they played');
select tests.be(6);
select tests.expect_true((select count(*) = 1 and bool_and(match_result = 'loss' and match_score = '9-11') from public.sessions), 'and in the loser''s, from their side');
select tests.expect_error($$ select public.report_score(tests.g('g1'), 1::smallint, 2::smallint) $$, 'a confirmed score cannot be changed');

-- ── Rating each other, without being buddies ────────────────────────────
insert into tests.v (k, id) select 's_ana', (p ->> 'session_id')::uuid from jsonb_array_elements(public.play_day(tests.g('day')) -> 'games') g, jsonb_array_elements(g -> 'players') p
  where g ->> 'id' = tests.g('g1')::text and p ->> 'player_id' = tests.u(3)::text;
select public.rate_shared_skill(tests.g('s_ana'), 'dinking', 4::smallint);
select tests.expect_count($$ select 1 from public.session_peer_ratings(tests.g('s_ana')) $$, 1, 'an opponent rates a player after a queue game');
select tests.expect_true((select count(*) = 3 and count(session_id) = 3 and count(*) filter (where same_side) = 1 from public.queue_game_players(tests.g('g1'))), 'a player is given everyone else in the game to rate');
select tests.expect_error($$ select public.shared_game(tests.g('s_ana')) $$, 'but cannot open their game or video');
select tests.expect_count($$ select 1 from public.sessions where id = tests.g('s_ana') $$, 0, 'or read their session');
select tests.be(7);
select tests.expect_error($$ select public.rate_shared_skill(tests.g('s_ana'), 'dinking', 1::smallint) $$, 'a member who was not in the game cannot rate it');
select tests.expect_count($$ select 1 from public.queue_game_players(tests.g('g1')) $$, 0, 'or given its players');
select tests.expect_true(not exists (select 1 from jsonb_array_elements(public.play_day(tests.g('day')) -> 'games') g, jsonb_array_elements(g -> 'players') p where p ->> 'session_id' is not null), 'and is not given its id');
select tests.expect_error($$ insert into public.sessions (title, session_context, play_format, pairing_id) values ('x', 'casual_match', 'doubles', tests.g('g1')) $$, 'a session cannot claim someone else''s game');

-- ── Practice, the queuemaster settling a score, and closing ─────────────
do $$ begin for n in 5..6 loop perform tests.be(n); perform public.join_queue(tests.g('day'), 'practice', 'singles'); end loop; end $$;
select tests.be(2);
insert into tests.v (k, id) select 'g2', public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(5)], array[tests.u(6)]);
select public.start_pairing(tests.g('g2'));
select tests.be(5);
select tests.expect_true(public.report_score(tests.g('g2'), null, null) = 'confirmed', 'a practice game can finish without a score');
select tests.expect_true((select track = 'practice' and match_result is null and match_score is null from public.sessions order by created_at desc limit 1), 'and counts as practice');
do $$ begin for n in 5..6 loop perform tests.be(n); perform public.join_queue(tests.g('day'), 'competition', 'singles'); end loop; end $$;
select tests.be(2);
insert into tests.v (k, id) select 'g3', public.call_pairing(tests.g('day'), 2::smallint, array[tests.u(5)], array[tests.u(6)]);
select public.start_pairing(tests.g('g3'));
select tests.be(5);
select public.report_score(tests.g('g3'), 11::smallint, 2::smallint);
select tests.be(6);
select tests.expect_true(public.community_waiting() = 1, 'the other side sees a score to confirm');
select tests.be(1);
select public.set_play_day(tests.g('day'), 'closed');
select tests.expect_true(tests.line() is null, 'closing the day empties the line');
select tests.be(2);
select tests.expect_true(public.report_score(tests.g('g3'), 11::smallint, 5::smallint) = 'confirmed', 'the queuemaster settles a score nobody confirmed, even after closing');
select tests.expect_count($$ select 1 from public.sessions $$, 0, 'the queuemaster gets no game');
select tests.be(3);
select tests.expect_error($$ select public.join_queue(tests.g('day'), 'competition', 'doubles') $$, 'a closed day takes nobody');

-- ── Leaving ─────────────────────────────────────────────────────────────
select tests.be(1);
select public.set_community_member(tests.g('club'), tests.u(7), null, null, 'removed');
select tests.be(7);
select tests.expect_error($$ select public.play_day(tests.g('day')) $$, 'a removed member sees nothing');
select tests.expect_error($$ select public.join_community((select t from tests.v where k = 'club')) $$, 'and cannot come back with the code');
select tests.be(1);
select public.set_community_member(tests.g('club'), tests.u(7), null, null, 'active');
select tests.expect_true(public.renew_community_code(tests.g('club')) <> (select t from tests.v where k = 'club'), 'the organizer can change the code');
select tests.be(8);
select tests.expect_error($$ select public.join_community((select t from tests.v where k = 'club')) $$, 'the old code stops working');
do $$ begin for n in 2..7 loop perform tests.be(n); perform public.leave_community(tests.g('club')); end loop; perform tests.be(1); perform public.leave_community(tests.g('club')); end $$;
select tests.expect_true(public.my_communities() = '[]', 'the last member leaving closes the club');
select tests.be(3);
select tests.expect_count($$ select 1 from public.sessions where match_score = '11-9' $$, 1, 'games already saved stay');
reset role;
select tests.expect_count($$ select 1 from public.communities $$, 0, 'and the club is gone');
drop table tests.v;
select set_config('request.jwt.claims', '', false);
