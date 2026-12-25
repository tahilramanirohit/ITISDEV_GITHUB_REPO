import { expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listGoals } from "./goals";

it("reports goals as not available yet instead of failing", async () => {
  const sb = { from: () => ({ select: () => ({ order: async () => ({ data: null, error: { message: "Could not find the table 'public.player_goals'" } }) }) }) } as unknown as SupabaseClient;
  expect(await listGoals(sb)).toBeNull();
});
