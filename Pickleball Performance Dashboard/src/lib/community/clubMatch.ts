// Club against club (database update 24): every game has one side from each club, with players of similar level.
import { BUDDY_LEVELS } from "../api/buddy";
import type { GameFormat } from "./queue";
import type { Entry, Match, PlannedGame } from "./roundRobin";

type Player = Pick<Entry, "player_id" | "level">;
const size = (f: GameFormat) => (f === "doubles" ? 2 : 1);
const rank = (p: Player) => BUDDY_LEVELS.indexOf(p.level);
export const gamesPerRound = (a: number, b: number, f: GameFormat) => Math.min(Math.floor(a / size(f)), Math.floor(b / size(f)));
/** The fewest rounds that give everyone a game. */
export const fewestRounds = (a: number, b: number, f: GameFormat) => { const seats = gamesPerRound(a, b, f) * size(f); return seats ? Math.ceil(Math.max(a, b) / seats) : 1; };
export const MAX_ROUNDS = 10;

export function matchSchedule(a: readonly Player[], b: readonly Player[], format: GameFormat, rounds: number): PlannedGame[] {
  const k = size(format), perRound = gamesPerRound(a.length, b.length, format);
  const played = new Map<string, number>(), met = new Map<string, number>();
  const key = (x: string, y: string) => [x, y].sort().join();
  const times = (x: string, y: string) => met.get(key(x, y)) ?? 0;
  const least = <T,>(list: readonly T[], cost: (x: T) => number) => list.reduce((best, x) => (cost(x) < cost(best) ? x : best));
  /** Whoever played least, then teams of people who have not partnered yet. */
  const teams = (club: readonly Player[]): Player[][] => {
    const on = club.map((p, i) => ({ p, i })).sort((x, y) => (played.get(x.p.player_id) ?? 0) - (played.get(y.p.player_id) ?? 0) || x.i - y.i).slice(0, perRound * k).map((x) => x.p).sort((x, y) => rank(y) - rank(x));
    if (k === 1) return on.map((p) => [p]);
    const out: Player[][] = [];
    while (on.length) { const p = on.shift()!, q = least(on, (x) => times(p.player_id, x.player_id) * 3 + Math.abs(rank(p) - rank(x))); on.splice(on.indexOf(q), 1); out.push([p, q]); }
    return out;
  };
  const strength = (t: Player[]) => t.reduce((n, p) => n + rank(p), 0);
  return Array.from({ length: perRound ? rounds : 0 }, (_, r) => {
    const ours = teams(a).sort((x, y) => strength(y) - strength(x)), theirs = teams(b);
    return ours.map((t): PlannedGame => {
      const o = least(theirs, (x) => Math.abs(strength(t) - strength(x)) * 2 + t.reduce((n, p) => n + x.reduce((m, q) => m + times(p.player_id, q.player_id), 0), 0));
      theirs.splice(theirs.indexOf(o), 1);
      const all = [...t, ...o].map((p) => p.player_id);
      all.forEach((x, i) => { played.set(x, (played.get(x) ?? 0) + 1); all.slice(i + 1).forEach((y) => met.set(key(x, y), times(x, y) + 1)); });
      return { round: r + 1, a: t.map((p) => p.player_id), b: o.map((p) => p.player_id) };
    });
  }).flat();
}

/** Games won and points scored by each club, from confirmed scores. */
export function matchScore(games: readonly Match[]) {
  const done = games.filter((g) => g.status === "confirmed" && g.score_a !== null && g.score_b !== null);
  return { a: done.filter((g) => g.score_a! > g.score_b!).length, b: done.filter((g) => g.score_b! > g.score_a!).length,
    pointsA: done.reduce((n, g) => n + g.score_a!, 0), pointsB: done.reduce((n, g) => n + g.score_b!, 0) };
}
