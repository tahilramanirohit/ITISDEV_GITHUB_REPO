import { describe, expect, it } from "vitest";
import { goalDue, goalSentence, goalState, suggestGoals, type PlayerGoal } from "./trackGoals";
import { skillLevels } from "./tracks";

const goal: PlayerGoal = { id: "g", track: "competition", measure: "partner_rating", skill: "dinking", from_value: 2, target_value: 3, starts_on: "2026-12-01", due_on: "2026-12-29", status: "active" };
const rated = (rating: number) => skillLevels([{ session_id: "s", author_id: "k", skill: "dinking", rating, updated_at: "1", track: "competition" }], "competition");

describe("goals per track", () => {
  it("counts only other players' ratings, never the level set when joining", () => {
    expect(goalState(goal, skillLevels([], "competition", { dinking: 3 }), [])).toMatchObject({ now: null, fraction: 0, reached: false });
    expect(goalState(goal, rated(3), [])).toMatchObject({ now: 3, fraction: 1, reached: true });
    expect(goalState(goal, rated(1), []).fraction).toBe(0);
  });

  it("suggests the lowest skills, leaving out active goals in the same track", () => {
    const levels = skillLevels([], "competition", { dinking: 2, serve: 3, volleys: 5 });
    expect(suggestGoals("competition", levels, [], []).map((g) => [g.skill, g.from_value, g.target_value])).toEqual([["dinking", 2, 3], ["serve", 3, 4]]);
    expect(suggestGoals("competition", levels, [], [goal]).map((g) => g.skill)).toEqual(["serve"]);
    expect(suggestGoals("competition", levels, [], [{ ...goal, track: "practice" }])).toHaveLength(2);
    expect(suggestGoals("practice", levels, [], [])).toEqual([]); // practice goals need a court test first
  });

  it("dates goals in whole weeks plus paused days", () => {
    expect(goalDue("2026-10-01", 4)).toBe("2026-10-29");
    expect(goalDue("2026-10-01", 2, 2)).toBe("2026-10-17");
  });

  it("sums up the goal that has come furthest", () => {
    expect(goalSentence([])).toBeNull();
    expect(goalSentence([{ label: "Serve", fraction: 0, reached: false }, { label: "Dinking", fraction: 0.5, reached: false }])).toBe("Your dinking goal is about halfway.");
    expect(goalSentence([{ label: "Serve", fraction: 1, reached: true }])).toBe("You reached your serve goal.");
  });
});
