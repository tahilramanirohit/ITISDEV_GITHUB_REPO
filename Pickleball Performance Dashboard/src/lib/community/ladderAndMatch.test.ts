import { describe, expect, it } from "vitest";
import { fewestRounds, matchSchedule, matchScore } from "./clubMatch";
import { ladderRound, pairUp, startOrder, trade } from "./ladder";
import type { Entry, Match, PlannedGame } from "./roundRobin";

const entry = (id: string, extra: Partial<Entry> = {}): Entry => ({ player_id: id, name: id, level: "novice", status: "active", ...extra });
const list = (ids: string, extra: (i: number) => Partial<Entry> = () => ({})) => [...ids].map((id, i) => entry(id, { position: i + 1, ...extra(i) }));
const played = (gs: PlannedGame[], a = 11, b = 5) => gs.map((g, i) => ({ id: `${g.round}-${i}`, round_no: g.round, status: "confirmed", score_a: a, score_b: b,
  players: [...g.a.map((p) => ({ player_id: p, side: "a" })), ...g.b.map((p) => ({ player_id: p, side: "b" }))] })) as unknown as Match[];
const show = (gs: PlannedGame[]) => gs.map((g) => `${g.a.join("")}-${g.b.join("")}`);

describe("ladder", () => {
  it("starts from the club ladder, then the level, then who signed up first", () => {
    expect(startOrder([entry("a"), entry("b", { level: "advanced" }), entry("c", { place: 2 }), entry("d", { place: 1 }), entry("e")]).join("")).toBe("dcbae");
  });
  it("puts four players on each rung and splits up people who already partnered", () => {
    const es = list("abcdefgh");
    const one = ladderRound(es, [], "doubles", "matchmaking", 1);
    expect(show(one.games)).toEqual(["ad-bc", "eh-fg"]);
    expect(show(ladderRound(es, played(one.games), "doubles", "matchmaking", 2).games)).toEqual(["ac-bd", "eg-fh"]);
  });
  it("shares out the rest when the numbers don't fit", () => {
    const es = list("abcdefghi");
    let games: Match[] = [];
    const rested: string[] = [];
    for (let r = 1; r <= 9; r++) { const n = ladderRound(es, games, "doubles", "matchmaking", r); expect(n.rest).toHaveLength(1); rested.push(...n.rest); games = [...games, ...played(n.games)]; }
    expect([...rested].sort().join("")).toBe("abcdefghi");
  });
  it("keeps locked partners together, and pairs two people whose partners left", () => {
    expect(pairUp([..."abcdef"]).join("")).toBe("afbecd");
    const team = (i: number) => ({ team: Math.floor(i / 2) + 1 });
    expect(show(ladderRound(list("abcdefgh", team), [], "doubles", "locked", 1).games)).toEqual(["ab-cd", "ef-gh"]);
    const left = list("abcdefgh", team).map((e) => ("ac".includes(e.player_id) ? { ...e, status: "withdrawn" as const } : e));
    const n = ladderRound(left, [], "doubles", "locked", 1);
    expect(show(n.games)).toEqual(["bd-ef"]);
    expect(n.rest.join("")).toBe("gh");
  });
  it("plays singles two by two and lets two players trade places", () => {
    expect(show(ladderRound(list("abcde"), [], "singles", null, 1).games)).toEqual(["a-b", "c-d"]);
    expect(trade([..."abcd"], "a", "c").join("")).toBe("cbad");
  });
});

describe("club against club", () => {
  const club = (ids: string, levels = "") => [...ids].map((id, i) => ({ player_id: id, level: ({ b: "beginner", n: "novice", i: "intermediate", a: "advanced" } as const)[(levels[i] ?? "n") as "n"] }));
  it("puts similar levels against each other", () => {
    expect(show(matchSchedule(club("abc", "bai"), club("xyz", "abi"), "singles", 1)).sort()).toEqual(["a-y", "b-x", "c-z"]);
  });
  it("gives everyone a game, evenly, with one side from each club", () => {
    const a = club("abcdef"), b = club("vwxyz"), rounds = fewestRounds(6, 5, "doubles");
    expect(rounds).toBe(2);
    const games = matchSchedule(a, b, "doubles", 4);
    expect(games.every((g) => g.a.every((p) => "abcdef".includes(p)) && g.b.every((p) => "vwxyz".includes(p)))).toBe(true);
    const n = (id: string) => games.filter((g) => [...g.a, ...g.b].includes(id)).length;
    for (const side of ["abcdef", "vwxyz"]) { const c = [...side].map(n); expect(Math.max(...c) - Math.min(...c)).toBeLessThanOrEqual(1); }
    expect(new Set(matchSchedule(a, b, "doubles", rounds).flatMap((g) => [...g.a, ...g.b])).size).toBe(11);
  });
  it("changes partners between rounds", () => {
    const pairs = matchSchedule(club("abcd"), club("wxyz"), "doubles", 3).flatMap((g) => [[...g.a].sort().join(""), [...g.b].sort().join("")]);
    expect(new Set(pairs).size).toBe(12);
  });
  it("counts games won per club", () => {
    expect(matchScore(played([{ round: 1, a: ["a"], b: ["x"] }, { round: 1, a: ["b"], b: ["y"] }]))).toEqual({ a: 2, b: 0, pointsA: 22, pointsB: 10 });
  });
});
