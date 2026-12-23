import { describe, expect, it } from "vitest";
import type { SessionPoint } from "./progressStats";
import { insightHeadline, isHeavyRecovery, readinessInsights, type JournalEntry } from "./readinessInsights";

const point = (id: string, matchResult: SessionPoint["matchResult"]): SessionPoint => ({
  sessionId: id, date: "2026-10-01", title: id, kind: "match", track: "competition", checkedIn: true, overall: null, ratings: {},
  matchResult, gamesPlayed: null, gamesWon: null, errors: null,
});
const entry = (extra: Partial<JournalEntry>): JournalEntry => ({
  sleepHours: null, readiness: null, warmupDone: null, preGame: true, soreness: null, exertion: null, ...extra,
});

describe("before and after your games", () => {
  it("compares sleep groups only when both have 3 or more sessions", () => {
    const points = ["a", "b", "c", "d", "e", "f"].map((id, i) => point(id, i < 2 || i === 3 ? "win" : "loss"));
    const journal = new Map(points.map((p, i) => [p.sessionId, entry({ sleepHours: i < 3 ? 8 : 6 })]));
    const { lines } = readinessInsights(points, journal);
    expect(lines.map((l) => [l.label, l.count, l.value, l.better])).toEqual([
      ["Slept 7 h or more", 3, "67", true],
      ["Slept under 7 h", 3, "33", false],
    ]);

    journal.delete("f");
    expect(readinessInsights(points, journal).lines).toEqual([]);
  });

  it("ignores sessions without a result", () => {
    const points = ["a", "b", "c", "d", "e", "f"].map((id) => point(id, null));
    const journal = new Map(points.map((p) => [p.sessionId, entry({ warmupDone: true })]));
    expect(readinessInsights(points, journal).lines).toEqual([]);
  });

  it("notes heavy recovery from the last two logged sessions", () => {
    const points = [point("a", "win"), point("b", "win"), point("c", "win")];
    const journal = new Map([["a", entry({ soreness: 1 })], ["b", entry({ soreness: 4 })], ["c", entry({ exertion: 5 })]]);
    expect(readinessInsights(points, journal).recoveryNote).toMatch(/last 2 sessions/);
    journal.set("b", entry({ soreness: 2 }));
    expect(readinessInsights(points, journal).recoveryNote).toMatch(/last session/);
    journal.set("c", entry({ exertion: 3 }));
    expect(readinessInsights(points, journal).recoveryNote).toBeNull();
  });

  it("calls soreness or effort of 4+ out of 5 heavy", () => {
    expect(isHeavyRecovery({ soreness: 4, exertion: null })).toBe(true);
    expect(isHeavyRecovery({ soreness: 3, exertion: 4 })).toBe(true);
    expect(isHeavyRecovery({ soreness: 3, exertion: 3 })).toBe(false);
    expect(isHeavyRecovery(null)).toBe(false);
  });
});

describe("insight headline", () => {
  const pair = (id: string, yes: string, no: string) => [
    { id: `${id}-yes`, label: "", count: 5, value: yes, better: Number(yes) > Number(no) },
    { id: `${id}-no`, label: "", count: 5, value: no, better: Number(no) > Number(yes) },
  ];
  it("says there is no clear pattern while every gap is under 20 points", () => {
    expect(insightHeadline([...pair("sleep", "60", "50"), ...pair("warmup", "55", "50")])).toBe("No clear pattern yet");
  });
  it("names the biggest gap once it is clear", () => {
    expect(insightHeadline([...pair("sleep", "60", "50"), ...pair("warmup", "80", "50")])).toBe("You win more often when you warm up");
    expect(insightHeadline(pair("ready", "40", "70"))).toBe("You win less often when you feel ready");
  });
  it("has nothing to say without pairs", () => {
    expect(insightHeadline([])).toBeNull();
  });
});
