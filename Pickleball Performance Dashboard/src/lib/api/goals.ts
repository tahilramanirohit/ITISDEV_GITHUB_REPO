// Goals per track, private to the player (supabase/migrations/20261223090000_tracks_checkin_goals.sql).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NewGoal, PlayerGoal } from "../coaching/trackGoals";

const COLUMNS = "id, track, measure, skill, from_value, target_value, starts_on, due_on, status";
// numeric columns can arrive as strings from PostgREST.
const toGoal = (row: Record<string, unknown>) =>
  ({ ...row, from_value: Number(row.from_value), target_value: Number(row.target_value) }) as PlayerGoal;

/** The player's goals, or null while the database doesn't have them yet (update 18). */
export async function listGoals(sb: SupabaseClient): Promise<PlayerGoal[] | null> {
  const { data, error } = await sb.from("player_goals").select(COLUMNS).order("starts_on");
  if (error) {
    if (/player_goals/.test(error.message)) return null;
    throw new Error(error.message);
  }
  return ((data ?? []) as Record<string, unknown>[]).map(toGoal);
}

export async function addGoal(sb: SupabaseClient, goal: NewGoal, startsOn: string, dueOn: string): Promise<PlayerGoal> {
  const { data, error } = await sb.from("player_goals").insert({ ...goal, starts_on: startsOn, due_on: dueOn }).select(COLUMNS).single();
  if (error) throw new Error(error.message);
  return toGoal(data as Record<string, unknown>);
}

export async function closeGoal(sb: SupabaseClient, id: string, status: "reached" | "ended"): Promise<void> {
  const { error } = await sb.from("player_goals").update({ status }).eq("id", id);
  if (error) throw new Error(error.message);
}
