import { describe, expect, it } from "vitest";
import { daysSince, goalWeeks, startSkills, weeksLabel } from "./goals";

describe("where to start, from joining", () => {
  it("picks the two lowest skills, ties going to the chosen focus", () => {
    expect(startSkills({ serve: 3, dinking: 2, third_shot: 2, consistency: 4 })).toEqual(["third_shot", "dinking"]);
    expect(startSkills({ serve: 2, kitchen_line: 2, consistency: 2 }, ["positioning"])[0]).toBe("kitchen_line");
  });
  it("skips skills already at 5 and handles no answers", () => {
    expect(startSkills({ serve: 5, dinking: 5 })).toEqual([]);
    expect(startSkills(undefined)).toEqual([]);
  });
});

describe("goal length", () => {
  it("is the player's number of weeks, 4 by default", () => {
    expect([goalWeeks(2), goalWeeks(undefined), goalWeeks(0), goalWeeks(53), goalWeeks(1.5)]).toEqual([2, 4, 4, 4, 4]);
    expect([weeksLabel(1), weeksLabel(3)]).toEqual(["1 week", "3 weeks"]);
    expect(daysSince("2026-10-01T00:00:00Z", Date.parse("2026-10-29T12:00:00Z"))).toBe(28);
  });
});
