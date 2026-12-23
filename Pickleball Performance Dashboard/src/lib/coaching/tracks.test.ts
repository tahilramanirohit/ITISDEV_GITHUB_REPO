import { describe, expect, it } from "vitest";
import { ratingTrend, sessionRating, sessionTrack, skillLevels, type TrackRating } from "./tracks";

const r = (session_id: string, skill: string, rating: number, updated_at: string, track: TrackRating["track"] = "competition"): TrackRating =>
  ({ session_id, author_id: "k", skill, rating, updated_at, track });

describe("tracks", () => {
  it("keeps practice and competition apart by session type", () => {
    const t = (session_context: string, play_format = "doubles") => sessionTrack({ session_context, play_format } as Parameters<typeof sessionTrack>[0]);
    expect([t("casual_match"), t("leveling_game"), t("tournament")]).toEqual(["competition", "competition", "competition"]);
    expect([t("practice"), t("drill"), t("casual_match", "wall_practice")]).toEqual(["practice", "practice", "practice"]);
  });

  it("averages the last 3 ratings in one track, else shows the starting level", () => {
    const rows = [r("a", "dinking", 1, "2026-10-01"), r("b", "dinking", 3, "2026-10-02"), r("c", "dinking", 3, "2026-10-03"),
      r("d", "dinking", 4, "2026-10-04"), r("e", "dinking", 5, "2026-10-05", "practice")];
    const levels = skillLevels(rows, "competition", { dinking: 2, serve: 4 });
    expect(levels.dinking).toEqual({ value: 3.3, from: "players", count: 3 });
    expect(levels.serve).toEqual({ value: 4, from: "start", count: 0 });
    expect(skillLevels(rows, "practice").dinking?.value).toBe(5);
  });

  it("charts only rated sessions of the track", () => {
    const rows = [r("a", "dinking", 2, "1"), r("a", "serve", 3, "1"), r("p", "serve", 5, "1", "practice")];
    expect(sessionRating(rows, "a")).toBe(2.5);
    expect(sessionRating(rows, "x")).toBeNull();
    const sessions = [{ sessionId: "a", date: "2026-10-01", track: "competition" as const }, { sessionId: "x", date: "2026-10-02", track: "competition" as const },
      { sessionId: "p", date: "2026-10-03", track: "practice" as const }];
    expect(ratingTrend(rows, sessions, "competition")).toEqual([{ date: "2026-10-01", value: 2.5 }]);
  });
});
