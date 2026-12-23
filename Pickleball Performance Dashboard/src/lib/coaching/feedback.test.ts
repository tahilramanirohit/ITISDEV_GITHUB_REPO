import { describe, expect, it } from "vitest";
import { buildFeedback, videoFocus } from "./feedback";
import { RECOVERY_PLAN } from "./injury";
import { skillLevels } from "./tracks";

const kyle = (skill: "dinking" | "serve", rating: number) => ({ skill, rating, author_name: "Kyle" });
const start = skillLevels([], "competition", { serve: 4, dinking: 2, volleys: 3 });

describe("feedback as soon as a game is saved", () => {
  it("falls back to the levels set when joining, and says so", () => {
    const f = buildFeedback({ track: "competition", levels: start });
    expect(f.focus.map((x) => x.skill)).toEqual(["dinking", "volleys"]);
    expect(f.basis).toBe("From the levels you set when you joined.");
    expect(f.headline).toBe("Next, work on your dinking.");
  });

  it("puts a low rating from someone who played before the video and the check-in", () => {
    const f = buildFeedback({ track: "competition", levels: start, ratings: [kyle("dinking", 2), kyle("serve", 4)],
      video: [{ skill: "kitchen_line", text: "You stayed back." }], trouble: ["volleys"] });
    expect(f.focus.map((x) => [x.skill, x.reasons[0].source])).toEqual([["dinking", "players"], ["kitchen_line", "video"], ["volleys", "checkin"]]);
    expect(f.basis).toBe("From Kyle's ratings, your video and your check-in.");
    expect(f.headline).toBe("Your serve is working. Now work on your dinking.");
  });

  it("never asks to fix a skill someone rated 4 or 5 in the same game", () => {
    const f = buildFeedback({ track: "competition", ratings: [kyle("dinking", 5)], trouble: ["dinking"] });
    expect(f.focus).toEqual([]);
    expect(f.working[0].text).toBe("Kyle rated it 5/5");
  });

  it("reads trouble spots from the note and many errors", () => {
    const f = buildFeedback({ track: "competition", note: "my dinks kept popping up", errors: "many" });
    expect(f.focus.map((x) => x.skill)).toEqual(["dinking", "consistency"]);
  });

  it("gives a lighter plan after a hard session, and a recovery plan while injured", () => {
    expect(buildFeedback({ track: "competition", levels: start }).plan[0].detail).toMatch(/^15 minutes/);
    expect(buildFeedback({ track: "competition", levels: start, recovery: { soreness: 4, exertion: null } }).plan[0].detail).toMatch(/^Easy pace, 10 minutes/);
    expect(buildFeedback({ track: "competition", levels: start, injured: true }).plan.map((p) => p.title)).toEqual(RECOVERY_PLAN.map((p) => p.title));
  });

  it("ends with a player's rating for games, and never sends practice there without a game", () => {
    expect(buildFeedback({ track: "competition", trouble: ["volleys"] }).plan.at(-1)?.title).toBe("Get it rated");
    expect(buildFeedback({ track: "practice", trouble: ["strategy"] }).plan.at(-1)?.title).toMatch(/^Test it|^Take it to a game$/);
  });

  it("says what to do when it has nothing to go on", () => {
    const f = buildFeedback({ track: "competition" });
    expect([f.headline, f.basis, f.plan]).toEqual(["Game saved.", "Do the check-in to get your first drill.", []]);
    expect(videoFocus(null)).toEqual([]);
  });
});
