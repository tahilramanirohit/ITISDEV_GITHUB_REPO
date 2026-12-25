import { parseGameScore } from "./scoreParse";
import type { SessionRow } from "../api/types";
import { sessionTrack, type Track } from "./tracks";

/** What a saved game says without asking the player anything. */
export type RecentGame = Pick<SessionRow, "id" | "session_date" | "session_context" | "match_score" | "play_format">;

const scores = (text: string | null | undefined) => (text ?? "").split(",")
  .flatMap((game) => { const m = /^\s*(\d{1,2})\s*[-–:]\s*(\d{1,2})\s*$/.exec(game); return m && m[1] !== m[2] ? [[Number(m[1]), Number(m[2])]] : []; });

/** How many recent games the close-loss pattern looks at, and what counts as close. */
const CLOSE_WINDOW = 8;
const CLOSE_BY = 2;

/** Games lost by 2 points or fewer, up to and including this day, in this track. */
export function closeLosses(games: readonly RecentGame[], day: string, track: Track): number {
  return games.filter((g) => g.session_date <= day && sessionTrack(g) === track && parseGameScore(g.match_score ?? ""))
    .sort((a, b) => b.session_date.localeCompare(a.session_date)).slice(0, CLOSE_WINDOW)
    .reduce((n, g) => n + scores(g.match_score).filter(([ours, theirs]) => ours < theirs && theirs - ours <= CLOSE_BY).length, 0);
}

/**
 * Effort from 2 to 5, estimated from the points played that day. An 11-7 game is 18 points,
 * so four or more games in a day count as hard. Null when no score was saved.
 */
export function estimateEffort(games: readonly RecentGame[], day: string): number | null {
  const points = games.filter((g) => g.session_date === day).flatMap((g) => scores(g.match_score)).reduce((n, [a, b]) => n + a + b, 0);
  return !points ? null : points < 25 ? 2 : points < 65 ? 3 : points < 110 ? 4 : 5;
}
