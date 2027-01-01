// Clubs, events (play days in the database) and the queue: database updates 20, 22 and 23. Every rule is
// checked in the database; these helpers only call it. A club admin is an "organizer" there.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BuddyLevel } from "./buddy";
import type { GameFormat, QueueEntry, QueueGame, Track } from "../community/queue";
import type { PairMode } from "../community/ladder";
import type { Entry, Match, PlannedGame } from "../community/roundRobin";

export type DayStatus = "planned" | "open" | "closed";
export type RivalAnswer = "waiting" | "accepted" | "declined";
/** Leveling games, a round robin (database update 22), a ladder night or a club match (update 24) at an event. */
export type DayCompetition = {
  id: string; kind: "leveling" | "round_robin" | "ladder" | "club_match"; name: string; play_format: GameFormat | null;
  status: "signup" | "live" | "finished"; players: number; joined: boolean; /** Club match: what the invited club said. */ rival_answer?: RivalAnswer | null;
};
export type ClubDay = {
  id: string; starts_at: string; court_count: number; status: DayStatus; is_queuemaster: boolean;
  checked_in: number; my_status: "waiting" | "held" | "called" | "playing" | null; my_games: number; competitions?: DayCompetition[];
};
/** A club's days so far, for members. */
export type ClubHistory = { id: string; days: ClubDay[] };
export type ClubRole = "creator" | "admin" | "member";
/** A club in a list. `cover` is the drawn court shown until there is a photo. */
export type ClubCard = {
  id: string; name: string; home_court: string | null; about: string | null; cover: string; photo_path: string | null; is_open: boolean;
  members: number; mine: ClubRole | "requested" | null; /** People waiting for an answer, for admins. */ requests: number;
};
/** One club. The level and creator are for members, the code for admins. */
export type Club = ClubCard & { level: BuddyLevel | null; creator_id: string | null; join_code: string | null };
export type ClubRequest = {
  player_id: string; display_name: string; level: BuddyLevel; note: string | null;
  /** Empty when they want to join the club, otherwise the event they want to come to. */ event_id: string | null; event_name: string | null; starts_at: string | null;
};
export type EventStatus = "going" | "waitlist" | "invited" | "asked" | "declined";
type EventInfo = {
  id: string; community_id: string; club: string; cover: string; photo_path: string | null; name: string | null; place: string | null;
  starts_at: string; ends_at: string | null; player_limit: number | null; status: DayStatus; my_status: EventStatus | null;
};
export type EventCard = EventInfo & {
  court_count: number; checked_in: boolean; waitlist_place: number | null; is_queuemaster: boolean; going: number; waiting: number; faces: { player_id: string; name: string }[];
};
/** What someone who cannot open the event yet sees. */
export type EventPreview = EventInfo & { is_open: boolean; going: number; link_ok: boolean };
export type EventPerson = { player_id: string; name: string; level: BuddyLevel; status: Exclude<EventStatus, "declined">; checked_in: boolean; guest: boolean };
export type ClubMember = { player_id: string; display_name: string; role: "member" | "organizer"; level: BuddyLevel; status: "active" | "removed" };
/** One event with its queue and games. */
export type PlayDay = EventInfo & {
  is_open: boolean; court_count: number; level: BuddyLevel; is_member: boolean; is_organizer: boolean; can_run: boolean;
  queuemasters: { player_id: string; name: string }[]; /** Whether you pick the queuemasters, and who does. */ can_pick: boolean; picker: string | null;
  /** Admins only, while the guest link is on. */ guest_code: string | null;
  /** Invited people and requests are listed for admins only. */ people: EventPerson[];
  queue: QueueEntry[]; games: QueueGame[]; competitions: DayCompetition[];
};
export type Competition = {
  id: string; kind: Exclude<DayCompetition["kind"], "leveling">; name: string; play_format: GameFormat; status: DayCompetition["status"];
  community_id: string; club: string; day_id: string; day_status: DayStatus; starts_at: string; court_count: number;
  can_run: boolean; busy_courts: number[]; busy: string[]; entries: Entry[]; games: Match[];
  event?: string | null; place?: string | null;
  /** Ladder: how partners are made, and the last round that was counted. */ pair_mode?: PairMode | null; round_done?: number;
  /** Club match. */ rival_id?: string | null; rival_name?: string | null; rival_answer?: RivalAnswer | null;
  /** The clubs whose players you pick, and the members who are going. */ my_sides?: ("a" | "b")[]; bench?: { player_id: string; name: string; level: BuddyLevel; side: "a" | "b" }[];
};
/** A club's match against another club. `side` is which one this club is. */
export type ClubMatch = { id: string; name: string; play_format: GameFormat; status: DayCompetition["status"]; rival_answer: RivalAnswer; side: "a" | "b"; other: string; starts_at: string; event: string | null; won_a: number; won_b: number };
export type LadderPlace = { play_format: GameFormat; player_id: string; name: string; place: number };
/** Leveling games that count since the level was last set: up to 5. */
export type LevelProgress = { player_id: string; display_name: string; level: BuddyLevel; games: number; won: number; suggested_level: BuddyLevel | null };
export type Teammate = { player_id: string; name: string; same_side: boolean; session_id: string | null };

async function call<T = void>(sb: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(communityErrorText(error.message));
  return data as T;
}

/** Your clubs and requests. Null before database update 23, so the club section stays hidden. */
export async function listMyClubs(sb: SupabaseClient): Promise<ClubCard[] | null> {
  const { data, error } = await sb.rpc("club_list", { p_search: null, p_mine: true });
  return error || !Array.isArray(data) ? null : data as ClubCard[];
}
/** Every club, or the ones whose name, place or full code matches. */
export const findClubs = async (sb: SupabaseClient, search: string) => (await call<ClubCard[] | null>(sb, "club_list", { p_search: search || null, p_mine: false })) ?? [];
export const getClub = (sb: SupabaseClient, id: string) => call<Club>(sb, "club", { p_community: id });
/** Events that are not finished: of one club, or all of yours. */
export const listEvents = async (sb: SupabaseClient, club?: string) => (await call<EventCard[] | null>(sb, "club_events", { p_community: club ?? null })) ?? [];
/** The days of a club you are in, finished ones included, with their competitions. */
export async function listClubDays(sb: SupabaseClient, id: string): Promise<ClubDay[]> {
  const { data, error } = await sb.rpc("my_communities");
  return error || !Array.isArray(data) ? [] : (data as ClubHistory[]).find((c) => c.id === id)?.days ?? [];
}

export const createCommunity = (sb: SupabaseClient, name: string, homeCourt: string) => call<string>(sb, "create_community", { p_name: name, p_home_court: homeCourt || null });
export type ClubEdit = { name: string; place: string; about: string; cover: string; photo_path: string | null; is_open: boolean };
export const editClub = (sb: SupabaseClient, id: string, v: ClubEdit) =>
  call(sb, "edit_club", { p_community: id, p_name: v.name, p_place: v.place, p_about: v.about, p_cover: v.cover, p_photo_path: v.photo_path, p_open: v.is_open });
export const handOverClub = (sb: SupabaseClient, id: string, player: string) => call(sb, "hand_over_club", { p_community: id, p_player: player });
export const deleteClub = (sb: SupabaseClient, id: string) => call(sb, "delete_club", { p_community: id });
/** Open clubs let you in right away; a private club gets a request. */
export const askToJoin = (sb: SupabaseClient, id: string, note = "") => call<"joined" | "requested">(sb, "ask_to_join", { p_community: id, p_note: note || null });
export const cancelJoinRequest = (sb: SupabaseClient, id: string) => call(sb, "cancel_join_request", { p_community: id });
export const listClubRequests = async (sb: SupabaseClient, id: string) => (await call<ClubRequest[] | null>(sb, "club_requests", { p_community: id })) ?? [];
/** "undo" takes back an answer from the last 10 minutes. */
export const answerRequest = (sb: SupabaseClient, club: string, r: Pick<ClubRequest, "player_id" | "event_id">, answer: "accept" | "decline" | "undo") => r.event_id
  ? call(sb, "answer_event_request", { p_day: r.event_id, p_player: r.player_id, p_answer: answer })
  : call(sb, "answer_join_request", { p_community: club, p_player: r.player_id, p_answer: answer });
export const leaveCommunity = (sb: SupabaseClient, id: string) => call(sb, "leave_community", { p_community: id });
export const renewCommunityCode = (sb: SupabaseClient, id: string) => call<string>(sb, "renew_community_code", { p_community: id });
export const listClubMembers = async (sb: SupabaseClient, id: string) => (await call<ClubMember[] | null>(sb, "community_people", { p_community: id })) ?? [];
export const setClubMember = (sb: SupabaseClient, id: string, player: string, change: { role?: ClubMember["role"]; level?: BuddyLevel; status?: ClubMember["status"] }) =>
  call(sb, "set_community_member", { p_community: id, p_player: player, p_role: change.role ?? null, p_level: change.level ?? null, p_status: change.status ?? null });

export type EventEdit = { name: string; date: string; start: string; end: string; place: string; courts: number; limit: number | null; /** Left out when you may not pick them. */ queuemasters: string[] | null };
/** Creates an event, or changes one when `day` is given. The date and times are what the admin's clock says. */
export const saveEvent = (sb: SupabaseClient, club: string, day: string | null, v: EventEdit) => call<string>(sb, "save_event", {
  p_community: club, p_day: day, p_name: v.name, p_starts_at: new Date(`${v.date}T${v.start}`).toISOString(), p_ends_at: v.end ? new Date(`${v.date}T${v.end}`).toISOString() : null,
  p_play_on: v.date, p_place: v.place, p_courts: v.courts, p_limit: v.limit, p_queuemasters: v.queuemasters });
export const cancelEvent = (sb: SupabaseClient, day: string) => call(sb, "cancel_event", { p_day: day });
export const setEventLink = (sb: SupabaseClient, day: string, on: boolean) => call<string | null>(sb, "set_event_link", { p_day: day, p_on: on });
export const inviteToEvent = (sb: SupabaseClient, day: string, players: string[]) => call(sb, "invite_to_event", { p_day: day, p_players: players });
export const goToEvent = (sb: SupabaseClient, day: string, code: string | null = null) => call<"going" | "waitlist" | "asked">(sb, "go_to_event", { p_day: day, p_code: code });
/** Yourself, or `player` when you are an admin. */
export const leaveEvent = (sb: SupabaseClient, day: string, player?: string) => call(sb, "leave_event", { p_day: day, p_player: player ?? null });
export const previewEvent = (sb: SupabaseClient, day: string, code: string | null) => call<EventPreview>(sb, "event_preview", { p_day: day, p_code: code });
export const getPlayDay = (sb: SupabaseClient, day: string) => call<PlayDay>(sb, "play_day", { p_day: day });
export const setPlayDay = (sb: SupabaseClient, day: string, change: { status?: "open" | "closed"; courts?: number }) =>
  call(sb, "set_play_day", { p_day: day, p_status: change.status ?? null, p_courts: change.courts ?? null });

/** Checks you in and puts you in line. */
export const joinQueue = (sb: SupabaseClient, day: string, track: Track, format: GameFormat) => call(sb, "join_queue", { p_day: day, p_track: track, p_format: format });
/** "held" keeps the place while resting, "waiting" is back in line, "left" leaves. */
export const setQueueEntry = (sb: SupabaseClient, entry: string, status: "waiting" | "held" | "left") => call(sb, "set_queue_entry", { p_entry: entry, p_status: status });
export const moveInQueue = (sb: SupabaseClient, entry: string, place: number) => call(sb, "move_in_queue", { p_entry: entry, p_place: place });

/** Puts someone who checked in back in line. */
export const addToQueue = (sb: SupabaseClient, day: string, player: string, track: Track, format: GameFormat) => call<string>(sb, "add_to_queue", { p_day: day, p_player: player, p_track: track, p_format: format });
export const setQueueKind = (sb: SupabaseClient, entry: string, track: Track, format: GameFormat) => call(sb, "set_queue_kind", { p_entry: entry, p_track: track, p_format: format });

export const callGame = (sb: SupabaseClient, day: string, court: number, a: string[], b: string[], format: GameFormat) =>
  call<string>(sb, "call_pairing", { p_day: day, p_court: court, p_side_a: a, p_side_b: b, p_format: format });
/** Doubles: the two who come in, the first on side a. Singles: one from each side who goes back in line. */
export const setGameFormat = (sb: SupabaseClient, game: string, format: GameFormat, players: string[]) => call(sb, "set_pairing_format", { p_pairing: game, p_format: format, p_players: players });
export const moveGame = (sb: SupabaseClient, game: string, court: number) => call(sb, "move_pairing", { p_pairing: game, p_court: court });
export const startGame = (sb: SupabaseClient, game: string) => call(sb, "start_pairing", { p_pairing: game });
export const callOffGame = (sb: SupabaseClient, game: string) => call(sb, "call_off_pairing", { p_pairing: game });
export const swapPlayer = (sb: SupabaseClient, game: string, out: string, into: string) => call(sb, "swap_pairing_player", { p_pairing: game, p_out: out, p_in: into });
export const reportScore = (sb: SupabaseClient, game: string, a: number | null, b: number | null) =>
  call<"reported" | "confirmed">(sb, "report_score", { p_pairing: game, p_score_a: a, p_score_b: b });
export const confirmScore = (sb: SupabaseClient, game: string) => call(sb, "confirm_score", { p_pairing: game });

export const createLeveling = (sb: SupabaseClient, day: string) => call<string>(sb, "create_competition", { p_day: day, p_kind: "leveling", p_name: null, p_format: null });
export const createRoundRobin = (sb: SupabaseClient, day: string, name: string, format: GameFormat) =>
  call<string>(sb, "create_competition", { p_day: day, p_kind: "round_robin", p_name: name, p_format: format });
export const createLadder = (sb: SupabaseClient, day: string, name: string, format: GameFormat) =>
  call<string>(sb, "create_competition", { p_day: day, p_kind: "ladder", p_name: name, p_format: format });
/** `order`: top first. With the same partner all night, partners are next to each other. */
export const startLadder = (sb: SupabaseClient, id: string, mode: PairMode | null, order: string[]) => call(sb, "start_ladder", { p_competition: id, p_mode: mode, p_order: order });
export const startLadderRound = (sb: SupabaseClient, id: string, round: number, games: PlannedGame[]) => call(sb, "start_ladder_round", { p_competition: id, p_round: round, p_games: games });
export const inviteClub = (sb: SupabaseClient, day: string, rival: string, format: GameFormat) => call<string>(sb, "create_club_match", { p_day: day, p_rival: rival, p_format: format });
export const answerClubMatch = (sb: SupabaseClient, id: string, accept: boolean) => call(sb, "answer_club_match", { p_competition: id, p_accept: accept });
export const setLineup = (sb: SupabaseClient, id: string, side: "a" | "b", players: string[]) => call(sb, "set_club_lineup", { p_competition: id, p_side: side, p_players: players });
/** False before database update 24: then only round robins can be added. */
export const canPlayLadder = async (sb: SupabaseClient, club: string) => { const { data, error } = await sb.rpc("club_ladder_list", { p_community: club }); return !error && Array.isArray(data); };
/** Empty before database update 24. */
async function rows<T>(sb: SupabaseClient, fn: string, club: string): Promise<T[]> {
  const { data, error } = await sb.rpc(fn, { p_community: club });
  return error || !Array.isArray(data) ? [] : data as T[];
}
export const listClubMatches = (sb: SupabaseClient, club: string) => rows<ClubMatch>(sb, "club_matches", club);
export const listClubLadder = (sb: SupabaseClient, club: string) => rows<LadderPlace>(sb, "club_ladder_list", club);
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

/** Someone else's video of a club game you played in. */
export type ClubVideo = { player_id: string; name: string; session_id: string };
/** The videos you may open from a finished club game. Empty when there are none or before update 25. */
export async function listClubVideos(sb: SupabaseClient, pairing: string): Promise<ClubVideo[]> {
  const { data, error } = await sb.rpc("club_game_videos", { p_pairing: pairing });
  return error || !Array.isArray(data) ? [] : data as ClubVideo[];
}

/** Courts ready, scores to confirm, invites, and requests to answer, for the number on the Community tab. */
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
  return message.replace(/^community:\s*/, "").replace(/an organizer/g, "a club admin").replace(/your organizer/g, "your club's admin").replace(/play day/g, "event").replace(/^./, (c) => c.toUpperCase());
}
