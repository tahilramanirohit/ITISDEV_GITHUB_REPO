import { describe, expect, it } from "vitest";
import { SELF_SKILLS, SKILL_INFO, isHeavyRecovery, parseRatings, RATING_MAX, skillsMentioned } from "./selfAssessment";

describe("helpers", () => {
  it("matches keywords at word starts only", () => {
    expect(skillsMentioned("my third shot drop and returns")).toEqual(expect.arrayContaining(["third_shot", "return"]));
    expect(skillsMentioned("I was undinkable")).not.toContain("dinking");
    expect(skillsMentioned(null)).toEqual([]);
  });

  it("drops invalid stored ratings", () => {
    expect(parseRatings({ serve: 3, dinking: 7, volleys: 2.5, unknown: 3, footwork: "4" })).toEqual({ serve: 3 });
    expect(parseRatings(null)).toEqual({});
    expect(parseRatings([1, 2])).toEqual({});
  });
});

describe("every rating out of 5", () => {
  it("every skill explains itself and describes each of its 5 levels", () => {
    for (const skill of SELF_SKILLS) {
      expect(SKILL_INFO[skill].meaning.length).toBeGreaterThan(20);
      expect(SKILL_INFO[skill].anchors).toHaveLength(RATING_MAX);
    }
  });

  it("makes the plan lighter after effort or soreness of 4 out of 5", () => {
    expect(isHeavyRecovery({ soreness: null, exertion: 4 })).toBe(true);
    expect(isHeavyRecovery({ soreness: 3, exertion: 3 })).toBe(false);
  });
});
