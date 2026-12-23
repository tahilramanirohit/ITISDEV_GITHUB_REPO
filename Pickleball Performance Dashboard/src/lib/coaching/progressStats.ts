import { sessionKind, type MatchResult, type SessionKind, type SessionRow } from "../api/types";
import type { SelfAssessment } from "../api/selfAssessment";
import { MIN_RATED_SKILLS, SELF_SKILLS, type ErrorLevel, type SelfRatings } from "./selfAssessment";
import { parseGameScore } from "./scoreParse";
import { sessionTrack, type Track } from "./tracks";

/** How many recent games the results card looks at. */
export const RESULTS_WINDOW = 8;

/** One logged session, with its self-assessment when there is one. */
export type SessionPoint = {
  sessionId: string;
  date: string;
  title: string;
  kind: SessionKind;
  track: Track;
  /** The quick check-in (or an older self-rating) is saved. */
  checkedIn: boolean;
  /** History only: average of the player's own ratings from before December 2026, or null with fewer than MIN_RATED_SKILLS ratings. */
  overall: number | null;
  ratings: SelfRatings;
  matchResult: MatchResult | null;
  gamesPlayed: number | null;
  gamesWon: number | null;
  errors: ErrorLevel | null;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Average of the rated skills, or null when too few are rated to mean anything. */
export function averageRating(ratings: SelfRatings | null | undefined): number | null {
  if (!ratings) return null;
  const values = SELF_SKILLS.flatMap((s) => (ratings[s] != null ? [ratings[s]!] : []));
  return values.length >= MIN_RATED_SKILLS ? round1(values.reduce((a, b) => a + b, 0) / values.length) : null;
}

/** Every session as a point, oldest first. */
export function buildPoints(sessions: SessionRow[], assessments: SelfAssessment[]): SessionPoint[] {
  const byId = new Map(assessments.map((a) => [a.session_id, a]));
  return [...sessions]
    .sort((a, b) => a.session_date.localeCompare(b.session_date) || a.created_at.localeCompare(b.created_at))
    .map((s) => {
      const a = byId.get(s.id);
      const score = parseGameScore(s.match_score ?? "");
      return {
        sessionId: s.id, date: s.session_date, title: s.title, kind: sessionKind(s), track: sessionTrack(s), checkedIn: !!a,
        overall: averageRating(a?.ratings), ratings: a?.ratings ?? {},
        matchResult: s.match_result ?? null, gamesPlayed: a?.games_played ?? score?.games_played ?? null, gamesWon: a?.games_played != null ? a.games_won : score?.games_won ?? null,
        errors: a?.unforced_errors ?? null,
      };
    });
}

export type GameResults = {
  /** Wins and losses in the last games with a result; null with fewer than 2. */
  record: { won: number; lost: number; rate: number } | null;
  /** Games won out of played, recent window vs the window before; null with fewer than 2 sessions counted. */
  gamesWon: { won: number; played: number; before: { won: number; played: number } | null } | null;
  /** Unforced errors, oldest to newest, for the recent window; null with fewer than 2. */
  errors: { levels: ErrorLevel[]; latest: ErrorLevel; first: ErrorLevel } | null;
};

/** Results from the most recent games. Expects points oldest first; solo practice is ignored. */
export function gameResults(points: SessionPoint[], window = RESULTS_WINDOW): GameResults {
  const games = points.filter((p) => p.kind !== "solo");

  const decided = games.filter((p) => p.matchResult).slice(-window);
  const won = decided.filter((p) => p.matchResult === "win").length;
  const record = decided.length >= 2 ? { won, lost: decided.length - won, rate: Math.round((won / decided.length) * 100) } : null;

  const counted = games.filter((p) => p.gamesPlayed);
  const sum = (list: SessionPoint[]) => list.reduce((acc, p) => ({ won: acc.won + (p.gamesWon ?? 0), played: acc.played + (p.gamesPlayed ?? 0) }), { won: 0, played: 0 });
  const recent = counted.slice(-window);
  const earlier = counted.slice(-window * 2, -window);
  const gamesWon = recent.length >= 2 ? { ...sum(recent), before: earlier.length >= 2 ? sum(earlier) : null } : null;

  const levels = games.flatMap((p) => (p.errors ? [p.errors] : [])).slice(-window);
  const errors = levels.length >= 2 ? { levels, latest: levels[levels.length - 1], first: levels[0] } : null;

  return { record, gamesWon, errors };
}
