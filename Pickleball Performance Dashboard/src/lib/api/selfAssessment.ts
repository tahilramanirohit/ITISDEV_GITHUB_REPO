import type { SupabaseClient } from "@supabase/supabase-js";
import { parseRatings, SELF_SKILLS, type ErrorLevel, type SelfRatings, type SelfSkill } from "../coaching/selfAssessment";

export type SelfAssessment = {
  session_id: string;
  /** Skill ratings from before December 2026, kept as read-only history. */
  ratings: SelfRatings;
  games_played: number | null;
  games_won: number | null;
  unforced_errors: ErrorLevel | null;
  biggest_struggle: string | null;
  /** Up to 3 skills that gave the player trouble (update 18). */
  trouble_skills: SelfSkill[];
  updated_at: string;
};

/** The quick check-in after a game: what happened, never a score of yourself. */
export type CheckInInput = Pick<SelfAssessment, "games_played" | "games_won" | "unforced_errors" | "biggest_struggle" | "trouble_skills">;

const OLD_COLUMNS = "session_id,ratings,games_played,games_won,unforced_errors,biggest_struggle,updated_at";
const COLUMNS = `${OLD_COLUMNS},trouble_skills`;
/** Before update 18 there is no trouble_skills column: everything else still loads and saves. */
const noTrouble = (error: { message: string } | null) => !!error && /trouble_skills/.test(error.message);

function toAssessment(row: Record<string, unknown>): SelfAssessment {
  const trouble = Array.isArray(row.trouble_skills) ? row.trouble_skills : [];
  return { ...(row as SelfAssessment), ratings: parseRatings(row.ratings), trouble_skills: SELF_SKILLS.filter((s) => trouble.includes(s)) };
}

export async function getSelfAssessment(sb: SupabaseClient, sessionId: string): Promise<SelfAssessment | null> {
  const read = (columns: string) => sb.from("self_assessments").select(columns).eq("session_id", sessionId).maybeSingle();
  let { data, error } = await read(COLUMNS);
  if (noTrouble(error)) ({ data, error } = await read(OLD_COLUMNS));
  if (error) throw new Error(error.message);
  return data ? toAssessment(data as unknown as Record<string, unknown>) : null;
}

/**
 * Saves the check-in. Skill ratings from before December 2026 stay untouched as history.
 * `troubleSaved` is false when the database can't store trouble spots yet.
 */
export async function saveCheckIn(sb: SupabaseClient, sessionId: string, input: CheckInInput): Promise<{ row: SelfAssessment; troubleSaved: boolean }> {
  const write = (values: object, columns: string) => sb.from("self_assessments")
    .upsert({ session_id: sessionId, ...values }, { onConflict: "session_id" }).select(columns).single();
  const { trouble_skills, ...rest } = input;
  let { data, error } = await write(input, COLUMNS);
  const missing = noTrouble(error);
  if (missing) ({ data, error } = await write(rest, OLD_COLUMNS));
  if (error) throw new Error(error.message);
  return { row: toAssessment(data as unknown as Record<string, unknown>), troubleSaved: !missing || !trouble_skills.length };
}

/** All of the player's check-ins (with any older skill ratings). */
export async function listSelfAssessments(sb: SupabaseClient): Promise<SelfAssessment[]> {
  let { data, error } = await sb.from("self_assessments").select(COLUMNS);
  if (noTrouble(error)) ({ data, error } = await sb.from("self_assessments").select(OLD_COLUMNS) as unknown as { data: typeof data; error: typeof error });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Record<string, unknown>[]).map(toAssessment);
}

/** Explains a missing database migration instead of showing a raw PostgREST error. */
export function friendlyDbError(message: string): string {
  if (/review_mode|self_assessments/.test(message))
    return "The database is missing the self-assessment update. Apply supabase/migrations/20261006090000_self_assessment.sql, then try again.";
  if (/play_frequency|play_reasons|main_goals|baseline_ratings|onboarding_completed_at/.test(message))
    return "The database is missing the onboarding update. Apply supabase/migrations/20261006100000_player_onboarding.sql, then try again.";
  if (/default_review_mode|default_session_kind|default_play_format|tournament_|match_result|match_score|display_name.*session_participants|duration_s/.test(message))
    return "The database is missing the latest update. Apply supabase/migrations/20261006110000_adviser_notes.sql, then try again.";
  return message;
}
