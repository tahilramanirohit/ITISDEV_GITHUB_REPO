-- Update 21: deleting an account.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
insert into auth.users (id, email) select ('fe' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid, 'c21-' || n || '@example.test' from generate_series(1, 3) n;
insert into public.profiles (id, display_name, self_level, is_adult_confirmed)
select ('fe' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid, (array['Gone','Stays','Later'])[n], 'Novice', true from generate_series(1, 3) n;
create function tests.d(n integer) returns uuid language sql immutable as $$ select ('fe' || lpad(n::text, 6, '0') || '-0000-4000-8000-000000000000')::uuid $$;
insert into public.sessions (id, owner_id, title, session_context, play_format) values
  ('fe0000a1-0000-4000-8000-000000000000', tests.d(1), 'Mine', 'casual_match', 'doubles'), ('fe0000a2-0000-4000-8000-000000000000', tests.d(2), 'Theirs', 'casual_match', 'doubles');
insert into public.checkins (participant_id, readiness) select id, 3 from public.session_participants where session_id = 'fe0000a1-0000-4000-8000-000000000000';
insert into public.session_participants (session_id, player_id, role, link_status, display_name) values ('fe0000a2-0000-4000-8000-000000000000', tests.d(1), 'partner', 'accepted', 'Gone');
insert into public.communities (id, name, join_code, created_by) values ('fe0000c1-0000-4000-8000-000000000000', 'Shared club', 'FEFEFEF2', tests.d(1)), ('fe0000c2-0000-4000-8000-000000000000', 'Solo club', 'FEFEFEF3', tests.d(1));
insert into public.community_members (community_id, player_id, role, level, joined_at) values
  ('fe0000c1-0000-4000-8000-000000000000', tests.d(1), 'organizer', 'novice', now()), ('fe0000c2-0000-4000-8000-000000000000', tests.d(1), 'organizer', 'novice', now()),
  ('fe0000c1-0000-4000-8000-000000000000', tests.d(3), 'member', 'novice', now() + interval '2 hours'), ('fe0000c1-0000-4000-8000-000000000000', tests.d(2), 'member', 'novice', now() + interval '1 hour');
delete from auth.users where id = tests.d(1);
select tests.expect_count($$ select 1 from public.sessions where title = 'Mine' $$, 0, 'an account with sessions can be deleted, with its sessions');
select tests.expect_count($$ select 1 from public.profiles where display_name = 'Gone' $$, 0, 'and its profile');
select tests.expect_true((select player_id is null and link_status = 'anonymous' and display_name = 'Gone' from public.session_participants where session_id = 'fe0000a2-0000-4000-8000-000000000000' and role = 'partner'), 'another player''s game keeps the name they had, unlinked');
select tests.expect_true((select role = 'organizer' from public.community_members where player_id = tests.d(2)), 'the member who joined first runs the club');
select tests.expect_count($$ select 1 from public.communities where name = 'Solo club' $$, 0, 'an empty club is deleted');
delete from public.communities where name = 'Shared club';
select tests.expect_count($$ select 1 from public.community_members where player_id in (tests.d(2), tests.d(3)) $$, 0, 'deleting a club still works');

-- Every account the other tests made (videos, analyses, ratings, corrections, buddies, clubs) can go too.
do $$ declare u record; n integer := 0; t record; left_ integer; begin
  for u in select id from auth.users loop
    begin
      delete from auth.users where id = u.id;
      for t in select c.conrelid::regclass as tbl, a.attname as col from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
               where c.contype = 'f' and c.connamespace = 'public'::regnamespace and c.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass) loop
        execute format('select count(*) from %s where %I = $1', t.tbl, t.col) into left_ using u.id;
        if left_ > 0 then raise exception 'left behind in %.%', t.tbl, t.col; end if;
      end loop;
      raise exception 'undo' using errcode = 'UNDO1';
    exception when sqlstate 'UNDO1' then n := n + 1;
    end;
  end loop;
  perform tests.expect_true(n > 20, 'each of the ' || n || ' test accounts can be deleted, with nothing of theirs left');
end $$;
rollback;
