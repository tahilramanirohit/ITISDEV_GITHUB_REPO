import { describe, expect, it } from "vitest";
import { freeCourts, gameAs, gamesAhead, ordinal, suggestGame, twoMore, type QueueEntry, type QueueGame } from "./queue";

const entry = (id: string, extra: Partial<QueueEntry> = {}): QueueEntry => ({
  id: `e-${id}`, player_id: id, name: id, level: "intermediate", track: "competition", play_format: "doubles", status: "waiting", games_waited: 0, ...extra });
const game = (a: string[], b: string[], extra: Partial<QueueGame> = {}): QueueGame => ({
  id: a.join(), court_no: 1, track: "competition", play_format: "doubles", status: "confirmed", score_a: 11, score_b: 5, reported_side: "a",
  players: [...a.map((p) => ({ player_id: p, name: p, side: "a" as const, level: "intermediate" as const, session_id: null })),
    ...b.map((p) => ({ player_id: p, name: p, side: "b" as const, level: "intermediate" as const, session_id: null }))], ...extra });
const ids = (list: QueueEntry[]) => list.map((e) => e.player_id).sort().join("");

describe("suggestGame", () => {
  it("always plays whoever waited longest, with the closest levels behind them", () => {
    const queue = [entry("a"), entry("b", { level: "beginner" }), entry("c"), entry("d", { level: "advanced" }), entry("e"), entry("f")];
    const next = suggestGame(queue, [])!;
    expect(ids([...next.a, ...next.b])).toBe("acef");
  });
  it("never mixes practice with competition, or singles with doubles, and leaves out resting players", () => {
    const queue = [entry("a"), entry("b", { track: "practice" }), entry("c", { play_format: "singles" }), entry("d", { play_format: "singles" }), entry("e", { status: "held" }), entry("f"), entry("g")];
    const next = suggestGame(queue, [])!;
    expect([next.play_format, ids(next.a), ids(next.b)]).toEqual(["singles", "c", "d"]);
    expect(suggestGame(queue.slice(0, 2), [])).toBeNull();
  });
  it("makes even sides, and changes partners who already played together today", () => {
    const uneven = suggestGame([entry("a", { level: "advanced" }), entry("b", { level: "advanced" }), entry("c", { level: "novice" }), entry("d", { level: "novice" })], [])!;
    expect(ids(uneven.a)).not.toBe("ab");
    const again = suggestGame(["a", "b", "c", "d"].map((p) => entry(p)), [game(["a", "b"], ["c", "d"]), game(["a", "c"], ["b", "d"])])!;
    expect(ids(again.a)).toBe("ad");
  });
  it("offers another game when asked to skip one", () => {
    const queue = ["a", "b", "c", "d"].map((p) => entry(p, { play_format: "singles" }));
    expect(suggestGame(queue, [], 1)!.a[0].player_id).toBe("b");
    expect(suggestGame(queue, [], 9)).toBeNull();
  });
});

describe("waiting", () => {
  it("counts games ahead, not minutes, and says so when there are too few players", () => {
    const queue = ["a", "b", "c", "d", "e"].map((p) => entry(p, { play_format: "singles" }));
    expect([gamesAhead(queue, [], "a"), gamesAhead(queue, [], "d"), gamesAhead(queue, [], "e")]).toEqual([0, 1, null]);
  });
  it("knows which courts are free", () => {
    expect(freeCourts(3, [game(["a"], ["b"], { court_no: 2, status: "playing" }), game(["c"], ["d"], { court_no: 1, status: "reported" })])).toEqual([1, 3]);
  });
  it("writes places as people say them", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(ordinal).join(" ")).toBe("1st 2nd 3rd 4th 11th 12th 13th 21st 22nd 103rd 111th");
  });
});

describe("changing singles and doubles", () => {
  it("adds two from the line for doubles, those who asked for doubles first, and never mixes tracks", () => {
    const queue = [entry("a", { play_format: "singles" }), entry("b", { play_format: "singles" }), entry("p", { track: "practice" }), entry("c", { play_format: "singles" }), entry("d"), entry("e")];
    const next = gameAs("doubles", queue, [], ["a", "b"])!;
    expect(ids([...next.a, ...next.b])).toBe("abde");
    expect(next.play_format).toBe("doubles");
    expect(gameAs("doubles", queue.slice(0, 4), [], ["a", "b"])).toBeNull();
  });
  it("keeps whoever waited longest for singles", () => {
    const next = gameAs("singles", [entry("a"), entry("b", { level: "beginner" }), entry("c"), entry("d"), entry("e")], [], ["a", "b", "c", "d"])!;
    expect([ids(next.a), ids(next.b)]).toEqual(["a", "c"]);
  });
  it("finds two more for a game on court, leaving out resting players", () => {
    const queue = [entry("a", { play_format: "singles" }), entry("b", { status: "held" }), entry("c")];
    expect(twoMore(queue, "competition")!.map((e) => e.player_id)).toEqual(["c", "a"]);
    expect(twoMore(queue, "practice")).toBeNull();
  });
});
