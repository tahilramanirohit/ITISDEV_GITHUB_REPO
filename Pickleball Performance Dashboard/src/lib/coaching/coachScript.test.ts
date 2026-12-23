import { describe, expect, it } from "vitest";
import type { CoachingReport } from "../analysis/coaching";
import { feedbackCoachScript, formatSeconds, scriptSeconds, spoken, videoCoachScript, videoReviewScript, type CoachScript } from "./coachScript";
import { estimatedCharPos, flattenScript, splitWords, wordAt } from "./coachSpeech";
import { buildFeedback } from "./feedback";

const allText = (script: CoachScript) => script.sections.flatMap((s) => s.lines.map((l) => l.text)).join(" ");

describe("game feedback coaching script", () => {
  const feedback = buildFeedback({ track: "competition", trouble: ["dinking", "third_shot"], errors: "many",
    ratings: [{ skill: "serve", rating: 4, author_name: "Kyle" }, { skill: "dinking", rating: 2, author_name: "Kyle" }] });

  it("short version covers one strength and the main focus with its drill", () => {
    const script = feedbackCoachScript({ feedback, sessionTitle: "Tuesday doubles", length: "short" });
    expect(script.sections.map((s) => s.eyebrow ?? s.title)).toEqual(["Intro", "What's working", "Main focus", "Wrap-up"]);
    const text = allText(script);
    expect(text).toContain("Tuesday doubles");
    expect(text).toContain("Kyle rated it four out of five");
    expect(text).toContain("Your main focus is your dinking.");
    expect(text).toMatch(/Try the cross-court dink count drill\./);
    expect(text).toContain("Tap hear full plan");
    expect(scriptSeconds(script)).toBeLessThan(60);
  });

  it("full version covers every focus, each line tagged with its source", () => {
    const script = feedbackCoachScript({ feedback, length: "full" });
    expect(script.sections.filter((s) => s.eyebrow?.startsWith("Focus")).map((s) => s.eyebrow)).toEqual(["Focus 1 of 3", "Focus 2 of 3", "Focus 3 of 3"]);
    expect(allText(script)).not.toContain("Tap hear full plan");
    const sources = new Set(script.sections.flatMap((s) => s.lines).flatMap((l) => l.source ? [l.source] : []));
    expect([...sources].sort()).toEqual(["checkin", "players"]);
  });

  it("says units and ratings out loud", () => {
    expect(spoken('Put a towel 1 m inside, net-plus-30 cm, aim for 3/5, "steady"')).toBe("Put a towel 1 metre inside, net plus 30 centimetres, aim for three out of five, steady");
  });
});

describe("video coaching script", () => {
  const video: CoachingReport = {
    available: true,
    introduction: "",
    strengths: [{ title: "Kitchen line", observation: "You reached the line often.", evidence: "" }],
    focus: [{ title: "Leave the transition zone", observation: "You stayed mid-court after returns.", drill: { name: "Return-and-close", how: "Hit deep. Move up." }, evidence: "" }],
    limitation: "",
  };
  it("tags video findings and reminds that they are estimates", () => {
    const script = videoCoachScript({ report: video, length: "short" });
    expect(script.sections.flatMap((s) => s.lines).filter((l) => l.source === "video").map((l) => l.text)).toEqual([
      "Kitchen line. You reached the line often.", "You stayed mid-court after returns."]);
    expect(allText(script)).toContain("estimates from one camera angle");
  });
});

describe("spoken video review", () => {
  it("says what the video showed and points to the game page for drills", () => {
    const text = allText(videoReviewScript({ sessionTitle: "Sunday singles",
      seen: { foundYou: 0.82, playersFound: true, courtFound: true, ballFollowed: false, hitsNamed: 3 } }));
    expect(text).toContain("PicklePro found you in 82 percent of the video.");
    expect(text).toContain("It didn't see the ball.");
    expect(text).toContain("Shot names are experimental");
    expect(text).toContain("can't give practice advice yet");
    expect(text).toContain("Your drills are on the game page.");
  });
});

describe("karaoke timing", () => {
  it("splits lines into sentences and marks the first sentence of each part", () => {
    const flat = flattenScript({ sections: [{ title: "A", lines: [{ text: "One two. Three.", source: null }] }, { title: "B", lines: [{ text: "Four.", source: "players" }] }] });
    expect(flat.map((s) => [s.text, s.first])).toEqual([["One two.", true], ["Three.", false], ["Four.", true]]);
  });

  it("never reveals a word before the voice reaches it", () => {
    const words = splitWords("Keep your dinks low");
    expect(wordAt(words, -1)).toBe(-1);
    expect(wordAt(words, 0)).toBe(0);
    expect(wordAt(words, 5)).toBe(1);
    expect(wordAt(words, 4)).toBe(0);
    // The estimate runs slower than normal speech (about 15 characters per second).
    expect(estimatedCharPos(1000, 1)).toBeLessThan(15);
    expect(estimatedCharPos(0, 1)).toBeLessThan(0);
  });

  it("formats lengths for the button", () => {
    expect(formatSeconds(42)).toBe("42 s");
    expect(formatSeconds(95)).toBe("1:35");
  });
});
