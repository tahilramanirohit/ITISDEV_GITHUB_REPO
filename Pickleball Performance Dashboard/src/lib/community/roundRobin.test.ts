import { describe, expect, it } from "vitest";
import { currentRound, fullRounds, makeSchedule, minRounds, minutesNeeded, standings, swapChoices, upNext, type Entry, type Match } from "./roundRobin";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
const entries = (...names: string[]): Entry[] => names.map((n) => ({ player_id: n, name: n, level: "novice", status: "active" }));
let next = 0;
const match = (round: number, a: string[], b: string[], score?: [number, number], status: Match["status"] = score ? "confirmed" : "scheduled"): Match => ({
  id: `m${next++}`, court_no: status === "scheduled" ? null : 1, track: "competition", play_format: a.length > 1 ? "doubles" : "singles", status, round_no: round,
  score_a: score?.[0] ?? null, score_b: score?.[1] ?? null, reported_side: null,
  players: [...a.map((p) => ({ player_id: p, name: p, side: "a" as const, level: "novice" as const, session_id: null })), ...b.map((p) => ({ player_id: p, name: p, side: "b" as const, level: "novice" as const, session_id: null }))],
});

describe("schedule", () => {
  it("singles: everyone meets everyone once, one game a round", () => {
    for (let n = 3; n <= 24; n++) {
      const games = makeSchedule(ids(n), "singles");
      expect(games).toHaveLength((n * (n - 1)) / 2);
      expect(new Set(games.map((g) => [g.a[0], g.b[0]].sort().join())).size).toBe(games.length);
      for (let r = 1; r <= fullRounds(n); r++) {
        const on = games.filter((g) => g.round === r).flatMap((g) => [...g.a, ...g.b]);
        expect(new Set(on).size).toBe(on.length);
      }
      expect(games.length).toBeLessThanOrEqual(300); // the database's limit
    }
  });
  it("doubles: never the same partner twice, nobody twice in a round, and games shared fairly", () => {
    for (let n = 4; n <= 24; n++) {
      const games = makeSchedule(ids(n), "doubles");
      const partners = games.flatMap((g) => [g.a, g.b].map((s) => [...s].sort().join()));
      expect(new Set(partners).size).toBe(partners.length);
      const count = new Map(ids(n).map((p) => [p, 0]));
      for (let r = 1; r <= fullRounds(n); r++) {
        const on = games.filter((g) => g.round === r).flatMap((g) => [...g.a, ...g.b]);
        expect(new Set(on).size).toBe(on.length);
        on.forEach((p) => count.set(p, count.get(p)! + 1));
      }
      const played = [...count.values()];
      expect(Math.min(...played)).toBeGreaterThan(0);
      expect(Math.max(...played) - Math.min(...played)).toBeLessThanOrEqual(2);
    }
  });
  it("doubles with 8: 7 rounds, and everyone faces everyone", () => {
    const games = makeSchedule(ids(8), "doubles");
    expect(games).toHaveLength(14);
    const faced = new Set(games.flatMap((g) => g.a.flatMap((x) => g.b.map((y) => [x, y].sort().join()))));
    expect(faced.size).toBeGreaterThanOrEqual(24); // of 28
  });
  it("gives everyone a game even when cut to the fewest rounds", () => {
    for (const f of ["singles", "doubles"] as const) for (let n = f === "singles" ? 3 : 4; n <= 24; n++) {
      expect(new Set(makeSchedule(ids(n), f, minRounds(n, f)).flatMap((g) => [...g.a, ...g.b])).size).toBe(n);
    }
  });
  it("can be cut short, and needs enough players", () => {
    expect(Math.max(...makeSchedule(ids(8), "doubles", 3).map((g) => g.round))).toBe(3);
    expect(makeSchedule(ids(3), "doubles")).toEqual([]);
    expect(minutesNeeded(makeSchedule(ids(8), "doubles", 3), 1)).toBe(90);
    expect(minutesNeeded(makeSchedule(ids(8), "doubles", 3), 2)).toBe(45);
  });
});

describe("standings", () => {
  it("ranks by share won, then wins, then points, counting confirmed scores only", () => {
    const rows = standings(entries("a", "b", "c", "d"), [match(1, ["a"], ["b"], [11, 5]), match(2, ["b"], ["c"], [11, 9]), match(3, ["c"], ["a"], [11, 9]), match(4, ["d"], ["a"], [11, 0], "reported")]);
    expect(rows.map((r) => `${r.place}${r.name}${r.won}/${r.played}:${r.diff}`)).toEqual(["1a1/2:4", "2c1/2:0", "3b1/2:-4", "4d0/0:0"]);
  });
  it("does not punish someone who rested more, and shares equal places", () => {
    const rows = standings(entries("a", "b", "c", "d", "e"), [match(1, ["a", "b"], ["c", "d"], [11, 5]), match(2, ["a", "e"], ["b", "c"], [5, 11])]);
    expect(rows[0].name).toBe("b");
    const tie = standings(entries("a", "b", "c", "d"), [match(1, ["a", "b"], ["c", "d"], [11, 5])]);
    expect(tie.map((r) => r.place)).toEqual([1, 1, 3, 3]);
  });
});

describe("running it", () => {
  it("offers games whose players are free first", () => {
    const games = [match(1, ["a"], ["b"]), match(1, ["c"], ["d"]), match(2, ["a"], ["c"])];
    expect(upNext(games, ["b"]).map((x) => [x.game.id, x.ready])).toEqual([[games[1].id, true], [games[2].id, true], [games[0].id, false]]);
  });
  it("knows the round", () => {
    expect(currentRound([match(1, ["a"], ["b"], [11, 2]), match(2, ["a"], ["c"]), match(3, ["b"], ["c"])])).toEqual({ now: 2, of: 3 });
    expect(currentRound([match(1, ["a"], ["b"], [11, 2])])).toEqual({ now: 1, of: 1 });
  });
  it("only offers swaps that keep one game a round each", () => {
    const here = match(1, ["a", "b"], ["c", "d"]);
    const games = [here, match(1, ["e", "f"], ["g", "h"]), match(1, ["i", "j"], ["k", "l"], [11, 3])];
    const who = swapChoices(here, "a", entries(..."abcdefghijklm".split("")), games);
    expect(who.map((w) => `${w.name}:${w.how}`)).toEqual(["c:side", "d:side", "e:trade", "f:trade", "g:trade", "h:trade", "m:rest"]);
  });
});
