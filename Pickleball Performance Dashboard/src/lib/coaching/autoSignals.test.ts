import { describe, expect, it } from "vitest";
import { closeLosses, estimateEffort, type RecentGame } from "./autoSignals";

const game = (day: string, match_score: string | null, session_context: RecentGame["session_context"] = "casual_match"): RecentGame => ({ id: day + match_score, session_date: day, session_context, play_format: "doubles", match_score });

describe("what a saved game says by itself", () => {
  it("counts games lost by 2 or fewer, in the same track and not later ones", () => {
    const games = [game("2026-12-20", "9-11, 11-4, 10-12"), game("2026-12-21", "3-11"), game("2026-12-21", "10-12", "practice"), game("2026-12-24", "9-11")];
    expect(closeLosses(games, "2026-12-22", "competition")).toBe(2);
    expect(closeLosses(games, "2026-12-24", "competition")).toBe(3);
  });
  it("estimates effort from everything played that day", () => {
    expect(estimateEffort([game("2026-12-20", "11-7")], "2026-12-20")).toBe(2);
    expect(estimateEffort([game("2026-12-20", "11-7, 9-11"), game("2026-12-20", "11-8")], "2026-12-20")).toBe(3);
    expect(estimateEffort(Array.from({ length: 4 }, (_, i) => game("2026-12-20", `11-${i + 5}`)), "2026-12-20")).toBe(4);
    expect(estimateEffort([game("2026-12-20", null), game("2026-12-19", "11-7")], "2026-12-20")).toBeNull();
  });
});
