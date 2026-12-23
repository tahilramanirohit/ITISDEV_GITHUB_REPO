import { describe, expect, it } from "vitest";
import { aboutPlayer, askSkillOrder, comparePeer, type PeerRating } from "./peerFeedback";
import { SELF_SKILLS, SKILL_INFO } from "./selfAssessment";

const r = (author: string, skill: PeerRating["skill"], rating: number, updated_at = "2026-11-01"): PeerRating =>
  ({ author_id: author.toLowerCase(), author_name: author, skill, rating, updated_at });

describe("peer feedback", () => {
  it("words the skill questions about the other player", () => {
    expect(aboutPlayer("How reliable and deep were your serves?", "Sam")).toBe("How reliable and deep were Sam's serves?");
    expect(aboutPlayer("Were your returns deep, and did you get forward after them?", "Sam"))
      .toBe("Were Sam's returns deep, and did Sam get forward after them?");
  });

  it("offers goal skills first when asking", () => {
    const order = askSkillOrder(["dinking", "third_shot"]);
    expect(order.slice(0, 2)).toEqual(["dinking", "third_shot"]);
    expect(order).toHaveLength(SELF_SKILLS.length);
  });

  it("compares with an old self-rating, and says what a rating means when there is none", () => {
    const rows = comparePeer({ dinking: 4, serve: 3 }, [r("Kyle", "dinking", 2), r("Kyle", "serve", 4), r("Kyle", "volleys", 3)], "kyle");
    expect(rows.map((x) => [x.skill, x.tone, x.line])).toEqual([
      ["dinking", "lower", "Kyle rated this 2 lower than you"],
      ["serve", "higher", "Kyle rated this 1 higher than you"],
      ["volleys", "none", SKILL_INFO.volleys.anchors[2]],
    ]);
  });
});
