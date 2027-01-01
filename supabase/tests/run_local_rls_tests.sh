#!/usr/bin/env bash
# Apply the migrations to a throwaway local PostgreSQL cluster (with a small
# stub of Supabase's auth/storage schemas) and run the access + job tests.
#
# Requires PostgreSQL >= 15 binaries (initdb, pg_ctl, psql) on PATH. Does not
# need Docker or Supabase credentials. This does NOT prove behaviour on hosted
# Supabase; see docs/SUPABASE_SETUP.md for the on-project verification steps.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MIGRATIONS="$HERE/../migrations"
PORT="${PGTEST_PORT:-54329}"
TMP="$(mktemp -d)"

cleanup() {
  pg_ctl -D "$TMP/data" stop -m immediate >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

# The Homebrew postmaster refuses to start without a valid locale.
export LC_ALL=C
initdb -D "$TMP/data" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null
# TCP on localhost only; unix sockets are disabled because macOS temp paths
# exceed the 103-byte socket path limit.
if ! pg_ctl -D "$TMP/data" -o "-p $PORT -c listen_addresses=localhost -c unix_socket_directories=''" \
    -l "$TMP/pg.log" -w start >/dev/null; then
  cat "$TMP/pg.log"; exit 1
fi

PSQL=(psql -h localhost -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -X -q)

"${PSQL[@]}" -f "$HERE/local/00_supabase_stub.sql"
for f in "$MIGRATIONS"/*.sql; do
  if [ "$(basename "$f")" = "20260929000200_versioned_analysis_runs.sql" ]; then
    "${PSQL[@]}" -f "$HERE/local/04_legacy_run_fixture.sql"
  fi
  echo "applying $(basename "$f")"
  "${PSQL[@]}" -f "$f"
done
# The hosted ITISDEV project uses this idempotent upgrade path. Check that it
# can be run again after the normal migrations without changing access tests.
"${PSQL[@]}" -f "$HERE/../scripts/itisdev_upgrade.sql" >/dev/null 2>&1
"${PSQL[@]}" -f "$HERE/local/05_helpers.sql"
"${PSQL[@]}" -f "$HERE/local/06_legacy_run_assertions.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/10_access_and_jobs.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/20_dev_mock_data.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/30_self_assessment.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/40_adviser_notes.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/50_profile_photos.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/60_buddy.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/70_partners.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/80_baseline_tests.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/90_peer_feedback.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/95_buddy_match.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/97_injury.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/96_video_comments.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/96b_buddy_session_video.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/98_shot_results_goal_weeks.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/99_buddy_friends.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/99b_tracks_checkin_goals.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/99c_players_rate_and_correct.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/99d_community_queue.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/99f_competitions.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/99g_clubs_events.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/99h_club_matches_ladder.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/99i_club_game_videos.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
"${PSQL[@]}" -f "$HERE/local/99e_account_deletion.sql" 2>&1 >/dev/null | sed -e 's/^psql:[^ ]* NOTICE:  /  /'
# The self-assessment migration is documented as safe to paste again into an existing project.
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261006090000_self_assessment.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261006100000_player_onboarding.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261006110000_adviser_notes.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261007090000_profile_photos.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261022090000_buddy_finder.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261023090000_buddy_meetup.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261023100000_buddy_cancel.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261024090000_partners.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261105090000_baseline_tests.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261105100000_peer_feedback.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261105110000_buddy_match.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261105120000_injury.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261105130000_buddy_friends.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261110090000_shot_results_goal_weeks.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261111090000_video_comments_player_photos.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261112090000_buddy_session_video.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261223090000_tracks_checkin_goals.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261224090000_players_rate_and_correct.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261225090000_community_queue.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261226090000_account_deletion.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261227090000_friendly_competitions.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261228090000_clubs_events.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261229090000_club_matches_ladder.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$MIGRATIONS/20261230090000_club_game_videos.sql" >/dev/null
echo "  PASS self-assessment, onboarding, profile, buddy, partner, court-test, peer-feedback, buddy-match, injury, buddy-friends, shot-results, video-comments, buddy-video, tracks, corrections, community, account deletion, competition, event, club match, ladder and club video migrations can be applied twice"
# The copy-paste script for the hosted SQL editor must also run cleanly on top.
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_2.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_3.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_4.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_5.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_6.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_7.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_8.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_9.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_10.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_11.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_12.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_13.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_14.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_15.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_16.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_17.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_18.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_19.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_20.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_21.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_22.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_23.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_24.sql" >/dev/null
"${PSQL[@]}" -c "set client_min_messages = warning" -f "$HERE/../scripts/pickleproapp_upgrade_25.sql" >/dev/null
"${PSQL[@]}" -f "$HERE/../scripts/check_database.sql" | grep -q MISSING && { echo "  FAIL check_database.sql reports something missing"; exit 1; } || echo "  PASS check_database.sql finds nothing missing"
echo "  PASS pickleproapp_upgrade.sql and _2.sql to _25.sql run on an up-to-date database"

# Concurrency: 20 simultaneous finalize calls (double clicks, two tabs) → one job.
"${PSQL[@]}" <<'SQL'
insert into auth.users (id, email) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'c@example.test');
insert into public.sessions (id, owner_id, title, session_context, play_format)
values ('5c000000-0000-4000-8000-00000000000c', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'C', 'practice', 'singles');
insert into public.video_assets (id, owner_id, session_id, storage_path, original_filename, mime_type, byte_size)
values ('7c000000-0000-4000-8000-00000000000c', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', '5c000000-0000-4000-8000-00000000000c',
        'cccccccc-cccc-4ccc-8ccc-cccccccccccc/5c000000-0000-4000-8000-00000000000c/7c000000-0000-4000-8000-00000000000c.mp4',
        'c.mp4', 'video/mp4', 1);
insert into storage.objects (bucket_id, name, metadata) values ('session-videos',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc/5c000000-0000-4000-8000-00000000000c/7c000000-0000-4000-8000-00000000000c.mp4', '{"size":1}');
SQL
pids=()
for _ in $(seq 1 20); do
  "${PSQL[@]}" -c "set role authenticated; select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false); select public.finalize_video_upload('7c000000-0000-4000-8000-00000000000c');" >/dev/null &
  pids+=($!)
done
for p in "${pids[@]}"; do wait "$p"; done
jobs=$("${PSQL[@]}" -tA -c "select count(*) from public.analysis_jobs where video_asset_id = '7c000000-0000-4000-8000-00000000000c'")
if [ "$jobs" != "1" ]; then
  echo "FAIL concurrent finalize created $jobs jobs"; exit 1
fi
echo "  PASS 20 concurrent finalize calls created exactly one job"
# The one-file setup for a new project must list every migration (rebuild it after adding one).
bash "$HERE/../scripts/make_new_project_setup.sh" "$TMP/new_project_setup.sql" >/dev/null
if cmp -s "$TMP/new_project_setup.sql" "$HERE/../scripts/new_project_setup.sql"; then
  echo "  PASS new_project_setup.sql matches the migrations"
else
  echo "FAIL new_project_setup.sql is out of date: run bash supabase/scripts/make_new_project_setup.sh"; exit 1
fi
echo "LOCAL SQL TESTS PASSED ($(postgres --version))"
