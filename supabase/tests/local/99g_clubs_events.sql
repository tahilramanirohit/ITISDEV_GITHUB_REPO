-- Update 23: finding clubs, admins, events, the waitlist, guests and the queue editor.
\set ON_ERROR_STOP 1
set client_min_messages = notice;

-- 1 Cora = creator, 2 Adam = admin, 3 Quin = queuemaster, 4-8 = players, 9 Gus = outsider.
insert into auth.users (id, email) select ('fb' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid, 'c23-' || n || '@example.test' from generate_series(1, 9) n;
insert into public.profiles (id, display_name, self_level, is_adult_confirmed)
select ('fb' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid, (array['Cora','Adam','Quin','Dan','Eve','Fay','Gia','Hal','Gus'])[n], 'Novice', true from generate_series(1, 9) n;
create or replace function tests.u(n integer) returns uuid language sql immutable as $$ select ('fb' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid $$;
create or replace function tests.be(n integer) returns void language sql as $$ select tests.act_as(tests.u(n)) $$;
create table tests.v (k text primary key, id uuid, t text);
grant all on tests.v to authenticated;
create or replace function tests.g(p text) returns uuid language sql stable as $$ select id from tests.v where k = p $$;
create or replace function tests.entry(n integer) returns uuid language sql stable as $$
  select (e ->> 'id')::uuid from jsonb_array_elements(public.play_day(tests.g('day')) -> 'queue') e where (e ->> 'player_id')::uuid = tests.u(n) $$;
create or replace function tests.line() returns text language sql stable as $$
  select string_agg(e ->> 'name', ',' order by o) from jsonb_array_elements(public.play_day(tests.g('day')) -> 'queue') with ordinality q(e, o) $$;
create or replace function tests.who(s text) returns text language sql stable as $$
  select string_agg(e ->> 'name', ',' order by o) from jsonb_array_elements(public.play_day(tests.g('day')) -> 'people') with ordinality q(e, o) where e ->> 'status' = s $$;
create or replace function tests.save(p_name text, p_limit integer, p_qm uuid[] default null, p_courts integer default 2) returns uuid language sql as $$
  select public.save_event(tests.g('club'), tests.g('day'), p_name, date_trunc('hour', now()), date_trunc('hour', now()) + interval '3 hours', (now() at time zone 'utc')::date, 'Court 3', p_courts::smallint, p_limit::smallint, p_qm) $$;
grant execute on all functions in schema tests to authenticated;
set role authenticated;

-- ── Clubs: finding, asking, answering ───────────────────────────────────
select tests.be(1);
insert into tests.v (k, id) select 'club', public.create_community('Kitchen Line', 'Pasig');
update tests.v set t = public.club(tests.g('club')) ->> 'join_code' where k = 'club';
select tests.expect_true(public.club(tests.g('club')) ->> 'mine' = 'creator' and not (public.club(tests.g('club')) ->> 'is_open')::boolean, 'a new club is private and its maker is the creator');
select tests.be(4);
select tests.expect_true((public.club_list('kitchen') -> 0 ->> 'name') = 'Kitchen Line', 'everyone finds a private club by name');
select tests.expect_true((public.club_list('pasig') -> 0 ->> 'name') = 'Kitchen Line' and (select public.club_list(t) -> 0 ->> 'name' = 'Kitchen Line' from tests.v where k = 'club'), 'by place, or by its code');
select tests.expect_true(public.club_list('100%') = '[]', 'search signs are only text');
select tests.expect_true(public.club(tests.g('club')) ->> 'join_code' is null and public.club(tests.g('club')) ->> 'creator_id' is null, 'an outsider sees no code and no creator');
select public.join_community((select t from tests.v where k = 'club'));
select tests.expect_true(public.club(tests.g('club')) ->> 'mine' = 'requested', 'the code of a private club only sends a request');
select tests.expect_error($$ select * from public.community_people(tests.g('club')) $$, 'which does not show the members');
select tests.expect_true(public.my_communities() = '[]', 'and is not a membership');
select tests.expect_error($$ select public.answer_join_request(tests.g('club'), tests.u(4), 'accept') $$, 'nobody accepts themselves');
do $$ begin for n in 2..8 loop perform tests.be(n); perform public.ask_to_join(tests.g('club'), 'Hi'); end loop; end $$;
select public.cancel_join_request(tests.g('club'));
select tests.expect_true(public.club(tests.g('club')) ->> 'mine' is null, 'a request can be taken back');
select tests.expect_error($$ select * from public.club_requests(tests.g('club')) $$, 'only admins see requests');
select tests.be(1);
select tests.expect_true(public.community_waiting() = 6, 'the creator is told how many people wait');
select tests.expect_true((select count(*) = 6 and bool_and(note = 'Hi' and event_id is null) from public.club_requests(tests.g('club'))), 'and sees who, with their note');
select public.answer_join_request(tests.g('club'), tests.u(2), 'accept');
select tests.expect_error($$ select public.answer_join_request(tests.g('club'), tests.u(2), 'accept') $$, 'a request is answered once');
select public.set_community_member(tests.g('club'), tests.u(2), 'organizer');
select tests.be(2);
select public.answer_join_request(tests.g('club'), tests.u(3), 'decline');
select public.answer_join_request(tests.g('club'), tests.u(3), 'undo');
do $$ begin for n in 3..7 loop perform public.answer_join_request(tests.g('club'), tests.u(n), 'accept'); end loop; end $$;
select tests.expect_true((public.club(tests.g('club')) ->> 'members')::int = 7, 'an admin accepts people, and can undo a slip');

-- ── Creator and admins ──────────────────────────────────────────────────
select public.edit_club(tests.g('club'), 'Kitchen Line Club', 'Pasig', 'Friendly games', 'kitchen', tests.g('club') || '/cover-1.webp', false);
select tests.expect_true(public.club(tests.g('club')) ->> 'name' = 'Kitchen Line Club' and public.club(tests.g('club')) ->> 'photo_path' like '%/cover-1.webp', 'an admin edits the name and photo');
select tests.expect_error($$ select public.edit_club(tests.g('club'), 'X', null, null, null, 'someone-else/cover-1.webp', false) $$, 'but only with a photo from this club''s folder');
insert into storage.objects (bucket_id, name) values ('club-photos', tests.g('club') || '/cover-1.webp');
select tests.expect_error($$ select public.set_community_member(tests.g('club'), tests.u(4), 'organizer') $$, 'an admin cannot make admins');
select tests.expect_error($$ select public.set_community_member(tests.g('club'), tests.u(1), null, null, 'removed') $$, 'or remove the creator');
select tests.expect_error($$ select public.delete_club(tests.g('club')) $$, 'or delete the club');
select tests.expect_error($$ select public.hand_over_club(tests.g('club'), tests.u(2)) $$, 'or take it over');
select tests.be(4);
select tests.expect_error($$ select public.edit_club(tests.g('club'), 'Mine', null, null, null, null, true) $$, 'a member cannot edit the club');
select tests.expect_error($$ insert into storage.objects (bucket_id, name) values ('club-photos', tests.g('club') || '/cover-2.webp') $$, 'or upload its photo');
select tests.expect_error($$ select tests.save('Mine', null) $$, 'or create an event');
select tests.be(1);
select tests.expect_error($$ select public.leave_community(tests.g('club')) $$, 'the creator hands the club over before leaving');
select tests.expect_error($$ select public.hand_over_club(tests.g('club'), tests.u(4)) $$, 'to an admin');

-- ── Events ──────────────────────────────────────────────────────────────
select tests.be(2);
insert into tests.v (k, id) select 'day', tests.save('Open play night', 4, array[tests.u(3)]);
select tests.expect_true(tests.who('going') = 'Adam', 'whoever creates an event is going');
select tests.expect_error($$ select public.save_event(tests.g('club'), null, 'Bad', now(), now() - interval '1 hour', (now() at time zone 'utc')::date, null, 1::smallint, null) $$, 'an event ends after it starts');
select public.invite_to_event(tests.g('day'), array[tests.u(4), tests.u(9)]);
select tests.expect_true(tests.who('invited') = 'Dan', 'only members can be invited');
select tests.be(4);
select tests.expect_true(public.community_waiting() = 1, 'an invite shows as something waiting');
select tests.expect_true(tests.who('invited') is null, 'players do not see who was invited');
select tests.expect_true(public.go_to_event(tests.g('day')) = 'going', 'and can be accepted');
do $$ begin for n in 5..7 loop perform tests.be(n); perform public.go_to_event(tests.g('day')); end loop; end $$;
select tests.expect_true(tests.who('going') = 'Adam,Dan,Eve,Fay' and tests.who('waitlist') = 'Gia', 'a full event has a waitlist');
select tests.expect_true((public.club_events() -> 0 ->> 'waitlist_place') = '1', 'with your place on it');
select tests.expect_error($$ select public.leave_event(tests.g('day'), tests.u(5)) $$, 'a player cannot take someone else off');
select tests.be(5);
select public.leave_event(tests.g('day'));
select tests.expect_true(tests.who('going') = 'Adam,Dan,Fay,Gia', 'when someone cancels, the next person moves up');
select public.go_to_event(tests.g('day'));
select tests.be(1);
select tests.expect_error($$ select tests.save('Open play night', 3) $$, 'the limit cannot go below who is going');
select tests.expect_error($$ select tests.save('Open play night', 5, array[tests.u(4)]) $$, 'another admin cannot change the queuemasters, not even the creator');
select tests.expect_true((public.play_day(tests.g('day')) ->> 'can_pick') = 'false' and (public.play_day(tests.g('day')) ->> 'picker') = 'Adam', 'and is told who can');
select tests.save('Friday open play', 5, array[tests.u(3)]);
select tests.expect_true(tests.who('waitlist') is null and public.play_day(tests.g('day')) ->> 'name' = 'Friday open play', 'but can edit the rest; a higher limit moves people up');
select tests.be(2);
select tests.save('Friday open play', null, array[tests.u(3), tests.u(2)]);
select tests.expect_true(jsonb_array_length(public.play_day(tests.g('day')) -> 'queuemasters') = 2, 'an event can have several queuemasters');
select tests.expect_error($$ select tests.save('Friday open play', null, array[tests.u(9)]) $$, 'who are members');

-- ── Guests ──────────────────────────────────────────────────────────────
select tests.be(9);
select tests.expect_error($$ select public.go_to_event(tests.g('day')) $$, 'an outsider needs the guest link');
select tests.expect_error($$ select public.event_preview(tests.g('day'), null) $$, 'even to see the event');
select tests.be(4);
select tests.expect_error($$ select public.set_event_link(tests.g('day'), true) $$, 'which only admins turn on');
select tests.be(2);
insert into tests.v (k, t) select 'link', public.set_event_link(tests.g('day'), true);
select tests.be(9);
select tests.expect_true((select (public.event_preview(tests.g('day'), t) ->> 'link_ok')::boolean from tests.v where k = 'link'), 'the link shows what the event is');
select tests.expect_true((select public.go_to_event(tests.g('day'), t) = 'asked' from tests.v where k = 'link'), 'a private club accepts its guests first');
select tests.expect_error($$ select public.play_day(tests.g('day')) $$, 'until then they see nobody');
select tests.expect_error($$ select public.answer_event_request(tests.g('day'), tests.u(9), 'accept') $$, 'or accept themselves');
select tests.be(1);
select tests.expect_true((select count(*) = 1 and bool_and(event_name = 'Friday open play') from public.club_requests(tests.g('club'))), 'admins see the guest''s request');
select public.answer_event_request(tests.g('day'), tests.u(9), 'accept');
select tests.be(9);
select tests.expect_true((public.play_day(tests.g('day')) ->> 'is_member') = 'false' and tests.who('going') like '%Gus', 'then the guest is in');
select tests.expect_error($$ select * from public.community_people(tests.g('club')) $$, 'without joining the club');

-- ── The queue editor ────────────────────────────────────────────────────
select tests.be(3);
select public.set_play_day(tests.g('day'), 'open');
select tests.expect_error($$ select public.add_to_queue(tests.g('day'), tests.u(4), 'competition', 'doubles') $$, 'someone who did not check in cannot be put in line');
do $$ begin for n in 4..7 loop perform tests.be(n); perform public.join_queue(tests.g('day'), 'competition', 'doubles'); end loop;
  perform tests.be(9); perform public.join_queue(tests.g('day'), 'competition', 'singles');
  perform tests.be(3); perform public.join_queue(tests.g('day'), 'practice', 'singles'); end $$;
select tests.expect_true(tests.line() = 'Dan,Eve,Fay,Gia,Gus,Quin', 'a queuemaster plays too, and so does a guest');
select public.set_queue_kind(tests.entry(3), 'competition', 'doubles');
select public.set_queue_entry(tests.entry(4), 'left');
select public.add_to_queue(tests.g('day'), tests.u(4), 'competition', 'doubles');
select tests.expect_true(tests.line() = 'Eve,Fay,Gia,Gus,Quin,Dan', 'a queuemaster puts someone who checked in back in line');
select tests.be(5);
select tests.expect_error($$ select public.set_queue_kind(tests.entry(6), 'practice', 'singles') $$, 'a player changes only their own choice');
select tests.expect_error($$ select public.add_to_queue(tests.g('day'), tests.u(4), 'practice', 'singles') $$, 'and adds nobody');
select tests.be(3);
insert into tests.v (k, id) select 'g1', public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(5)], array[tests.u(6)], 'singles');
select tests.expect_true((public.play_day(tests.g('day')) -> 'games' -> 0 ->> 'play_format') = 'singles', 'the queuemaster can call a doubles pair for singles');
select tests.expect_error($$ select public.set_pairing_format(tests.g('g1'), 'doubles', array[tests.u(5), tests.u(7)]) $$, 'doubles needs two people from the line');
select public.set_pairing_format(tests.g('g1'), 'doubles', array[tests.u(7), tests.u(9)]);
select tests.expect_true((select string_agg(p ->> 'name', ',' order by p ->> 'side', p ->> 'name') = 'Eve,Gia,Fay,Gus' from jsonb_array_elements(public.play_day(tests.g('day')) -> 'games' -> 0 -> 'players') p), 'a game on court becomes doubles');
select tests.expect_error($$ select public.set_pairing_format(tests.g('g1'), 'singles', array[tests.u(5), tests.u(7)]) $$, 'singles keeps one player on each side');
select public.set_pairing_format(tests.g('g1'), 'singles', array[tests.u(7), tests.u(9)]);
select tests.expect_true(tests.line() = 'Gia,Gus,Quin,Dan', 'back to singles: two people return to their places');
select public.move_pairing(tests.g('g1'), 2::smallint);
select tests.expect_error($$ select public.move_pairing(tests.g('g1'), 3::smallint) $$, 'a game moves only to a court that exists');
select tests.be(5);
select tests.expect_error($$ select public.set_pairing_format(tests.g('g1'), 'doubles', array[tests.u(7), tests.u(9)]) $$, 'players cannot change the game');
select tests.be(3);
insert into tests.v (k, id) select 'g2', public.call_pairing(tests.g('day'), 1::smallint, array[tests.u(3)], array[tests.u(9)], 'singles');
select public.start_pairing(tests.g('g2'));
select tests.expect_true(public.report_score(tests.g('g2'), 11::smallint, 4::smallint) = 'reported', 'a queuemaster in the game still needs the other side');
select tests.expect_error($$ select public.confirm_score(tests.g('g2')) $$, 'and cannot confirm their own score');
select tests.be(9);
select public.confirm_score(tests.g('g2'));
select tests.expect_true((select count(*) = 1 and bool_and(match_result = 'loss' and title = 'Friday open play at Kitchen Line Club') from public.sessions), 'the guest''s game is saved like everyone else''s');
select tests.be(2);
select tests.expect_error($$ select public.cancel_event(tests.g('day')) $$, 'an event with games is ended, not cancelled');

-- ── Removing, opening and closing the club ──────────────────────────────
select public.set_community_member(tests.g('club'), tests.u(4), null, null, 'removed');
select tests.expect_true(tests.who('going') not like '%Dan%' and tests.line() is not distinct from 'Gia', 'a removed member leaves the event and the line');
select tests.be(4);
select tests.expect_error($$ select public.go_to_event(tests.g('day'), (select t from tests.v where k = 'link')) $$, 'and cannot come back as a guest');
select tests.be(8);
select public.ask_to_join(tests.g('club'));
select tests.be(2);
select public.edit_club(tests.g('club'), 'Kitchen Line Club', null, null, 'kitchen', null, true);
select tests.expect_true((select count(*) = 1 from public.community_people(tests.g('club')) where player_id = tests.u(8)), 'opening the club lets in whoever was waiting');
select tests.be(9);
select tests.expect_true(public.ask_to_join(tests.g('club')) = 'joined', 'an open club lets people in right away');
select tests.be(1);
select public.hand_over_club(tests.g('club'), tests.u(2));
select public.leave_community(tests.g('club'));
select tests.be(2);
select tests.expect_true(public.club(tests.g('club')) ->> 'mine' = 'creator', 'the club has a new creator');
select public.delete_club(tests.g('club'));
select tests.expect_true(public.club_list(null, true) = '[]' and public.club_events() = '[]', 'who can delete it, with its events');
select tests.be(9);
select tests.expect_count($$ select 1 from public.sessions $$, 1, 'games in people''s Sessions stay');
reset role;
drop table tests.v;
select set_config('request.jwt.claims', '', false);
