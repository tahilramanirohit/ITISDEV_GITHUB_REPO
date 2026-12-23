import { SOLO_FORMATS, type SessionRow } from "../api/types";
import { SELF_SKILLS, type SelfRatings, type SelfSkill } from "./selfAssessment";

/** Practice and competition are kept apart: separate goals, ratings and progress (panel revision, Dec 2026). */
export const TRACKS = ["competition", "practice"] as const;
export type Track = (typeof TRACKS)[number];
export const TRACK_LABELS: Record<Track, string> = { competition: "Competition", practice: "Practice" };

/** A session's track, from its type. Same rule as `sessions.track` in 20261223090000_tracks_checkin_goals.sql. */
export function sessionTrack(s: Pick<SessionRow, "session_context" | "play_format">): Track {
  if (s.session_context === "tournament") return "competition";
  return s.session_context === "practice" || s.session_context === "drill" || SOLO_FORMATS.includes(s.play_format) ? "practice" : "competition";
}

/** One rating the player got from someone who played, with the track of the game it was for. */
export type TrackRating = { session_id: string; author_id: string; skill: string; rating: number; updated_at: string; track: Track };

/** How many of the latest ratings make up a skill's level. */
export const LEVEL_WINDOW = 3;
const round1 = (n: number) => Math.round(n * 10) / 10;
const mean = (list: number[]) => round1(list.reduce((a, b) => a + b, 0) / list.length);

export type SkillLevel = { value: number; from: "players" | "start"; count: number };
export type SkillLevels = Partial<Record<SelfSkill, SkillLevel>>;

/** Each skill's level in one track: the average of the last 3 ratings from other players, else the level set when joining. */
export function skillLevels(rows: readonly TrackRating[], track: Track, start?: SelfRatings | null): SkillLevels {
  const latest = rows.filter((r) => r.track === track).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const out: SkillLevels = {};
  for (const skill of SELF_SKILLS) {
    const given = latest.filter((r) => r.skill === skill).slice(0, LEVEL_WINDOW).map((r) => r.rating);
    if (given.length) out[skill] = { value: mean(given), from: "players", count: given.length };
    else if (start?.[skill] != null) out[skill] = { value: start[skill]!, from: "start", count: 0 };
  }
  return out;
}

/** The average rating other players gave one session, or null when nobody rated it. */
export function sessionRating(rows: readonly { session_id: string; rating: number }[], sessionId: string): number | null {
  const given = rows.filter((r) => r.session_id === sessionId).map((r) => r.rating);
  return given.length ? mean(given) : null;
}

/** Each rated session's average from other players in one track, oldest first. */
export function ratingTrend(rows: readonly TrackRating[], sessions: readonly { sessionId: string; date: string; track: Track }[], track: Track): { date: string; value: number }[] {
  return sessions.filter((s) => s.track === track).flatMap((s) => {
    const value = sessionRating(rows, s.sessionId);
    return value == null ? [] : [{ date: s.date, value }];
  });
}

/** "your dinking", but "moving up to the net" (which reads wrong with "your"). */
export const yourSkill = (label: string) => `${/^moving|^returning/i.test(label) ? "" : "your "}${label.toLowerCase()}`;
