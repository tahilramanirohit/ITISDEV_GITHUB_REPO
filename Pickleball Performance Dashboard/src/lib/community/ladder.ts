// Ladder nights (database update 24). Rung 1 is the top. After every round the database moves winners up a rung and
// losers down one; this file only suggests the starting order and who plays whom next.
import { BUDDY_LEVELS } from "../api/buddy";
import type { GameFormat } from "./queue";
import type { Entry, Match, PlannedGame } from "./roundRobin";

export type PairMode = "locked" | "matchmaking";
export const MIN_LADDER: Record<GameFormat, number> = { singles: 4, doubles: 8 };
const last = Number.MAX_SAFE_INTEGER;

/** The club ladder first, then the highest level, then whoever signed up first. */
export function startOrder(entries: readonly Entry[]): string[] {
  return entries.map((e, i) => ({ e, i })).sort((x, y) => (x.e.place ?? last) - (y.e.place ?? last) || BUDDY_LEVELS.indexOf(y.e.level) - BUDDY_LEVELS.indexOf(x.e.level) || x.i - y.i).map((x) => x.e.player_id);
}

/** Partners for the whole night: the strongest with the least experienced, so the pairs are close. Partners end up next to each other. */
export const pairUp = (order: readonly string[]): string[] => Array.from({ length: Math.floor(order.length / 2) }, (_, i) => [order[i], order[order.length - 1 - i]]).flat();

export const trade = (order: readonly string[], x: string, y: string): string[] => order.map((id) => (id === x ? y : id === y ? x : id));

/** The next round, top rung first, and who rests. Everyone rests about equally often. */
export function ladderRound(entries: readonly Entry[], games: readonly Match[], format: GameFormat, mode: PairMode | null, round: number): { games: PlannedGame[]; rest: string[] } {
  const active = entries.filter((e) => e.status === "active").sort((a, b) => (a.position ?? last) - (b.position ?? last));
  const past = games.filter((g) => g.round_no < round && g.status !== "scheduled");
  const played = (id: string) => past.filter((g) => g.players.some((p) => p.player_id === id)).length;
  // A unit moves and rests together: one player, or two partners.
  let units: string[][] = active.map((e) => [e.player_id]);
  if (format === "doubles" && mode === "locked") {
    const teams = new Map<number, string[]>();
    for (const e of active) teams.set(e.team ?? 0, [...(teams.get(e.team ?? 0) ?? []), e.player_id]);
    // Two people whose partners left play together.
    const alone = [...teams.values()].filter((t) => t.length === 1).flat();
    const at = (id: string) => active.findIndex((e) => e.player_id === id);
    units = [...[...teams.values()].filter((t) => t.length === 2), ...Array.from({ length: Math.ceil(alone.length / 2) }, (_, i) => alone.slice(i * 2, i * 2 + 2))].sort((a, b) => at(a[0]) - at(b[0]));
  }
  const per = format === "doubles" && mode !== "locked" ? 4 : 2;
  const whole = units.filter((u) => format === "singles" || mode !== "locked" || u.length === 2);
  const resting = [...whole].map((u, i) => ({ u, i })).sort((x, y) => played(y.u[0]) - played(x.u[0]) || y.i - x.i).slice(0, whole.length % per).map((x) => x.u);
  const on = whole.filter((u) => !resting.includes(u));
  const together = (x: string, y: string) => past.filter((g) => { const p = g.players.find((q) => q.player_id === x), o = g.players.find((q) => q.player_id === y); return p && o && p.side === o.side; }).length;
  const out: PlannedGame[] = [];
  for (let i = 0; i + per <= on.length; i += per) {
    const group = on.slice(i, i + per);
    if (per === 2) { out.push({ round, a: group[0], b: group[1] }); continue; }
    const [a, b, c, d] = group.map((u) => u[0]);
    // First and last together is the most even; anyone who already played together is split up when possible.
    const ways: [string[], string[]][] = [[[a, d], [b, c]], [[a, c], [b, d]], [[a, b], [c, d]]];
    const best = ways.reduce((x, y) => (together(y[0][0], y[0][1]) + together(y[1][0], y[1][1]) < together(x[0][0], x[0][1]) + together(x[1][0], x[1][1]) ? y : x));
    out.push({ round, a: best[0], b: best[1] });
  }
  const busy = new Set(out.flatMap((g) => [...g.a, ...g.b]));
  return { games: out, rest: active.map((e) => e.player_id).filter((id) => !busy.has(id)) };
}
