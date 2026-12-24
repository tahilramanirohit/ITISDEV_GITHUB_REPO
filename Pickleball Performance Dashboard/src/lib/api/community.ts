// Communities, play days and the queue (database update 20). Every rule is checked in the
// database; these helpers only call it.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BuddyLevel } from "./buddy";
import type { GameFormat, QueueEntry, QueueGame, Track } from "../community/queue";
import type { Entry, Match, PlannedGame } from "../community/roundRobin";

export type DayStatus = "planned" | "open" | "closed";
/** Leveling games or a round robin on a play day (database update 22). */
export type DayCompetition = {
  id: string; kind: "leveling" | "round_robin"; name: string; play_format: GameFormat | null;
  status: "signup" | "live" | "finished"; players: number; joined: boolean;
};
export type ClubDay = {
  id: string; starts_at: string; court_count: number; status: DayStatus; is_queuemaster: boolean;
  checked_in: number; my_status: "waiting" | "held" | "called" | "playing" | null; my_games: number; competitions?: DayCompetition[];
};
export type Club = {
  id: string; name: string; home_court: string | null; role: "member" | "organizer"; level: BuddyLevel;
  /** Organizers only. */ join_code: string | null; members: number; days: ClubDay[];
};
export type ClubMember = { player_id: string; display_name: string; role: "member" | "organizer"; level: BuddyLevel; status: "active" | "removed" };
export type ClubPreview = { name: string; home_court: string | null; members: number; joined: boolean };
export type PlayDay = {
  id: string; community_id: string; club: string; starts_at: string; court_count: number; status: DayStatus;
  queuemaster_id: string | null; queuemaster_name: string | null; level: BuddyLevel; is_organizer: boolean; can_run: boolean;
  queue: QueueEntry[]; games: QueueGame[];
  /** Missing before database update 22, so competitions stay hidden. */ competitions?: DayCompetition[];
};
export type Competition = {
  id: string; kind: "round_robin"; name: string; play_format: GameFormat; status: DayCompetition["status"];
  community_id: string; club: string; day_id: string; day_status: DayStatus; starts_at: string; court_count: number;
  can_run: boolean; is_queuemaster: boolean; busy_courts: number[]; busy: string[]; entries: Entry[]; games: Match[];
};
/** Leveling games that count since the level was last set: up to 5. */
export type LevelProgress = { player_id: string; display_name: string; level: BuddyLevel; games: number; won: number; suggested_level: BuddyLevel | null };
export type Teammate = { player_id: string; name: string; same_side: boolean; session_id: string | null };

async function call<T = void>(sb: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(communityErrorText(error.message));
  return data as T;
}

/** The player's clubs. Null before database update 20, so the club section stays hidden. */
export async function listMyCommunities(sb: SupabaseClient): Promise<Club[] | null> {
  const { data, error } = await sb.rpc("my_communities");
  return error || !Array.isArray(data) ? null : data as Club[];
}
export const previewCommunity = (sb: SupabaseClient, code: string) => call<ClubPreview>(sb, "community_by_code", { p_code: code });
export const joinCommunity = (sb: SupabaseClient, code: string) => call<string>(sb, "join_community", { p_code: code });
export const createCommunity = (sb: SupabaseClient, name: string, homeCourt: string) => call<string>(sb, "create_community", { p_name: name, p_home_court: homeCourt || null });
export const leaveCommunity = (sb: SupabaseClient, id: string) => call(sb, "leave_community", { p_community: id });
export const renewCommunityCode = (sb: SupabaseClient, id: string) => call<string>(sb, "renew_community_code", { p_community: id });
export const listClubMembers = async (sb: SupabaseClient, id: string) => (await call<ClubMember[] | null>(sb, "community_people", { p_community: id })) ?? [];
export const setClubMember = (sb: SupabaseClient, id: string, player: string, change: { role?: ClubMember["role"]; level?: BuddyLevel; status?: ClubMember["status"] }) =>
  call(sb, "set_community_member", { p_community: id, p_player: player, p_role: change.role ?? null, p_level: change.level ?? null, p_status: change.status ?? null });

/** `date` and `time` are what the organizer's clock says; the date is kept so games are saved on the right day. */
export const createPlayDay = (sb: SupabaseClient, club: string, date: string, time: string, courts: number) =>
  call<string>(sb, "create_play_day", { p_community: club, p_starts_at: new Date(`${date}T${time}`).toISOString(), p_play_on: date, p_courts: courts });
export const getPlayDay = (sb: SupabaseClient, day: string) => call<PlayDay>(sb, "play_day", { p_day: day });
export const setPlayDay = (sb: SupabaseClient, day: string, change: { status?: "open" | "closed"; courts?: number }) =>
  call(sb, "set_play_day", { p_day: day, p_status: change.status ?? null, p_courts: change.courts ?? null });
export const setQueuemaster = (sb: SupabaseClient, day: string, player: string | null) => call(sb, "set_queuemaster", { p_day: day, p_player: player });

export const joinQueue = (sb: SupabaseClient, day: string, track: Track, format: GameFormat) => call(sb, "join_queue", { p_day: day, p_track: track, p_format: format });
/** "held" keeps the place while resting, "waiting" is back in line, "left" leaves. */
export const setQueueEntry = (sb: SupabaseClient, entry: string, status: "waiting" | "held" | "left") => call(sb, "set_queue_entry", { p_entry: entry, p_status: status });
export const moveInQueue = (sb: SupabaseClient, entry: string, place: number) => call(sb, "move_in_queue", { p_entry: entry, p_place: place });

export const callGame = (sb: SupabaseClient, day: string, court: number, a: string[], b: string[]) => call(sb, "call_pairing", { p_day: day, p_court: court, p_side_a: a, p_side_b: b });
export const startGame = (sb: SupabaseClient, game: string) => call(sb, "start_pairing", { p_pairing: game });
export const callOffGame = (sb: SupabaseClient, game: string) => call(sb, "call_off_pairing", { p_pairing: game });
export const swapPlayer = (sb: SupabaseClient, game: string, out: string, into: string) => call(sb, "swap_pairing_player", { p_pairing: game, p_out: out, p_in: into });
export const reportScore = (sb: SupabaseClient, game: string, a: number | null, b: number | null) =>
  call<"reported" | "confirmed">(sb, "report_score", { p_pairing: game, p_score_a: a, p_score_b: b });
export const confirmScore = (sb: SupabaseClient, game: string) => call(sb, "confirm_score", { p_pairing: game });

export const createLeveling = (sb: SupabaseClient, day: string) => call<string>(sb, "create_competition", { p_day: day, p_kind: "leveling", p_name: null, p_format: null });
export const createRoundRobin = (sb: SupabaseClient, day: string, name: string, format: GameFormat) =>
  call<string>(sb, "create_competition", { p_day: day, p_kind: "round_robin", p_name: name, p_format: format });
export const getCompetition = (sb: SupabaseClient, id: string) => call<Competition>(sb, "competition", { p_competition: id });
export const joinCompetition = (sb: SupabaseClient, id: string) => call(sb, "join_competition", { p_competition: id });
export const leaveCompetition = (sb: SupabaseClient, id: string, player: string) => call(sb, "leave_competition", { p_competition: id, p_player: player });
export const startCompetition = (sb: SupabaseClient, id: string, games: PlannedGame[]) => call(sb, "start_competition", { p_competition: id, p_games: games });
export const finishCompetition = (sb: SupabaseClient, id: string) => call(sb, "finish_competition", { p_competition: id });
export const callMatch = (sb: SupabaseClient, game: string, court: number) => call(sb, "call_match", { p_pairing: game, p_court: court });
export const swapMatchPlayer = (sb: SupabaseClient, game: string, out: string, into: string) => call(sb, "swap_match_player", { p_pairing: game, p_out: out, p_in: into });

/** Leveling progress: everyone for an organizer, only yourself otherwise. Empty before update 22. */
export async function listClubLevels(sb: SupabaseClient, club: string): Promise<LevelProgress[]> {
  const { data, error } = await sb.rpc("club_levels", { p_community: club });
  return error || !Array.isArray(data) ? [] : data as LevelProgress[];
}
export const decideLevel = (sb: SupabaseClient, club: string, player: string, accept: boolean) =>
  call(sb, "decide_level", { p_community: club, p_player: player, p_accept: accept });

/** The others in a finished queue game, to rate them. Empty when there are none or before update 20. */
export async function listTeammates(sb: SupabaseClient, pairing: string): Promise<Teammate[]> {
  const { data, error } = await sb.rpc("queue_game_players", { p_pairing: pairing });
  return error || !Array.isArray(data) ? [] : data as Teammate[];
}

/** Courts ready for the player and scores to confirm, for the number on the Community tab. */
export async function countCommunityWaiting(sb: SupabaseClient): Promise<number> {
  const { data, error } = await sb.rpc("community_waiting");
  return error || typeof data !== "number" ? 0 : data;
}

/** Codes are shown in two groups of four. */
export const formatClubCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

export function communityErrorText(message: string): string {
  if (/schema cache|PGRST20[02]/i.test(message)) {
    return "Clubs need a database update. Run supabase/scripts/check_database.sql to see which file is missing in the Supabase SQL Editor, then reload.";
  }
  return message.replace(/^community:\s*/, "").replace(/^./, (c) => c.toUpperCase());
}
