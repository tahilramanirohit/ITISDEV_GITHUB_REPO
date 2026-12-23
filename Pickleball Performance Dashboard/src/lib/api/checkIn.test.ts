import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listGoals } from "./goals";
import { saveCheckIn } from "./selfAssessment";

const input = { games_played: 3, games_won: 2, unforced_errors: "some" as const, biggest_struggle: null, trouble_skills: ["dinking" as const] };
/** `updated`: whether the database has update 18. */
function fakeSb(updated: boolean) {
  const writes: Record<string, unknown>[] = [];
  const sb = { from: () => ({
    upsert: (row: Record<string, unknown>) => { writes.push(row); return { select: () => ({ single: async () => "trouble_skills" in row && !updated
      ? { data: null, error: { message: "Could not find the 'trouble_skills' column" } } : { data: row, error: null } }) }; },
    select: () => ({ order: async () => ({ data: null, error: { message: "Could not find the table 'public.player_goals'" } }) }),
  }) } as unknown as SupabaseClient;
  return { sb, writes };
}

describe("check-in", () => {
  it("saves trouble spots and never sends skill ratings, so old ones stay as history", async () => {
    const { sb, writes } = fakeSb(true);
    const saved = await saveCheckIn(sb, "s1", input);
    expect(saved.troubleSaved).toBe(true);
    expect(saved.row.trouble_skills).toEqual(["dinking"]);
    expect(writes).toHaveLength(1);
    expect("ratings" in writes[0]).toBe(false);
  });
  it("still saves the rest on a database without update 18, and says trouble spots were not kept", async () => {
    const { sb, writes } = fakeSb(false);
    const saved = await saveCheckIn(sb, "s1", input);
    expect(saved.troubleSaved).toBe(false);
    expect(writes[1]).toEqual({ session_id: "s1", games_played: 3, games_won: 2, unforced_errors: "some", biggest_struggle: null });
  });
  it("reports goals as not available yet instead of failing", async () => {
    expect(await listGoals(fakeSb(false).sb)).toBeNull();
  });
});
