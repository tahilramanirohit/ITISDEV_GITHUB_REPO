// Round robin inside a club (database update 22): the schedule, whose game is next, and the standings.
// Standings come from confirmed scores only, so there is no separate table to keep in sync.
import type { BuddyLevel } from "../api/buddy";
import type { GameFormat, GamePlayer, QueueGame } from "./queue";

export type Entry = { player_id: string; name: string; level: BuddyLevel; status: "active" | "withdrawn";
  /** Club match: a = the host club, b = the invited one. */ side?: "a" | "b" | null;
  /** Ladder: tonight's place, who partners all night, and the place on the club ladder. */ position?: number | null; team?: number | null; place?: number | null;
};
export type Match = Omit<QueueGame, "status" | "court_no"> & { status: QueueGame["status"] | "scheduled"; court_no: number | null; round_no: number; /** On a ladder: the rung, 1 = top. */ match_no?: number };
export type PlannedGame = { round: number; a: string[]; b: string[] };
export type Standing = { player_id: string; name: string; withdrawn: boolean; place: number; played: number; won: number; diff: number };

export const MIN_PLAYERS: Record<GameFormat, number> = { singles: 3, doubles: 4 };
/** Rounds until everyone has met everyone (singles) or partnered everyone (doubles). */
export const fullRounds = (players: number) => players % 2 ? players : players - 1;

/** Every pair once: one player stays put and the others rotate. An odd player rests. */
function pairRounds(ids: readonly string[]): [string, string][][] {
  const ring: (string | null)[] = ids.length % 2 ? [...ids, null] : [...ids];
  const half = ring.length / 2;
  return Array.from({ length: ring.length - 1 }, () => {
    const pairs = Array.from({ length: half }, (_, i) => [ring[i], ring[ring.length - 1 - i]]).filter((p): p is [string, string] => p[0] !== null && p[1] !== null);
    ring.splice(1, 0, ring.pop()!);
    return pairs;
  });
}

/** With an odd number of pairs one pair rests each round. Picks them so everyone ends up with about the same number of games. */
function restingPairs(rounds: [string, string][][]): (([string, string]) | null)[] {
  const games = new Map<string, number>();
  const add = (p: readonly string[], n: number) => p.forEach((x) => games.set(x, (games.get(x) ?? 0) + n));
  const load = (p: readonly string[]) => p.reduce((n, x) => n + (games.get(x) ?? 0), 0);
  const most = (pairs: [string, string][]) => pairs.reduce((best, p) => (load(p) > load(best) ? p : best));
  rounds.forEach((pairs) => pairs.forEach((p) => add(p, 1)));
  const rest = rounds.map((pairs) => { if (pairs.length % 2 === 0) return null; const p = most(pairs); add(p, -1); return p; });
  // Look again at each choice with the others known, until nothing improves.
  for (let pass = 0, changed = true; changed && pass < 50; pass++) {
    changed = false;
    rest.forEach((p, i) => {
      if (!p) return;
      add(p, 1);
      const better = most(rounds[i]);
      if (load(better) > load(p)) { rest[i] = better; changed = true; }
      add(rest[i]!, -1);
    });
  }
  return rest;
}

/** The fewest rounds that give everyone a game. */
export const minRounds = (players: number, format: GameFormat) => (players % (format === "singles" ? 2 : 4) ? 2 : 1);

/**
 * The schedule. Singles: everyone plays everyone. Doubles: a new partner every round, with opponents
 * who met least so far.
 */
export function makeSchedule(ids: readonly string[], format: GameFormat, rounds = fullRounds(ids.length)): PlannedGame[] {
  if (ids.length < MIN_PLAYERS[format]) return [];
  const all = pairRounds(ids).slice(0, rounds);
  if (format === "singles") return all.flatMap((pairs, r) => pairs.map(([a, b]) => ({ round: r + 1, a: [a], b: [b] })));
  const rest = restingPairs(all);
  const met = new Map<string, number>();
  const times = (x: string, y: string) => met.get([x, y].sort().join()) ?? 0;
  const against = (p: readonly string[], q: readonly string[]) => p.reduce((n, x) => n + q.reduce((m, y) => m + times(x, y) ** 2, 0), 0);
  return all.flatMap((pairs, r) => {
    let left = pairs.filter((p) => p !== rest[r]);
    const games: PlannedGame[] = [];
    while (left.length) {
      const a = left.shift()!;
      const b = left.reduce((best, p) => (against(a, p) < against(a, best) ? p : best));
      left = left.filter((p) => p !== b);
      for (const x of a) for (const y of b) { const k = [x, y].sort().join(); met.set(k, (met.get(k) ?? 0) + 1); }
      games.push({ round: r + 1, a: [...a], b: [...b] });
    }
    return games;
  });
}

/** A rough length, at about 15 minutes a game. */
export function minutesNeeded(games: readonly PlannedGame[], courts: number): number {
  const perRound = new Map<number, number>();
  for (const g of games) perRound.set(g.round, (perRound.get(g.round) ?? 0) + 1);
  return [...perRound.values()].reduce((n, k) => n + Math.ceil(k / Math.max(courts, 1)) * 15, 0);
}

/** Games still to play, the ones that can start now first. */
export function upNext(games: readonly Match[], busy: readonly string[]): { game: Match; ready: boolean }[] {
  const on = new Set(busy);
  const left = games.filter((g) => g.status === "scheduled").map((game) => ({ game, ready: !game.players.some((p) => on.has(p.player_id)) }));
  return [...left.filter((x) => x.ready), ...left.filter((x) => !x.ready)];
}

/** The round being played: the first one with a game that still has no result. */
export function currentRound(games: readonly Match[]): { now: number; of: number } {
  const of = Math.max(0, ...games.map((g) => g.round_no));
  const open = games.filter((g) => g.status !== "confirmed" && g.status !== "reported").map((g) => g.round_no);
  return { now: open.length ? Math.min(...open) : of, of };
}

/**
 * Best share of games won first (people may have played a different number), then wins, then point difference.
 * Equal on all three share a place. Players without a game yet come last.
 */
export function standings(entries: readonly Entry[], games: readonly Match[]): Standing[] {
  const rows = new Map(entries.map((e) => [e.player_id, { player_id: e.player_id, name: e.name, withdrawn: e.status === "withdrawn", place: 0, played: 0, won: 0, diff: 0 }]));
  for (const g of games) {
    if (g.status !== "confirmed" || g.score_a == null || g.score_b == null) continue;
    for (const p of g.players) {
      const row = rows.get(p.player_id);
      if (!row) continue;
      const diff = p.side === "a" ? g.score_a - g.score_b : g.score_b - g.score_a;
      row.played++; row.diff += diff; if (diff > 0) row.won++;
    }
  }
  const share = (r: Standing) => (r.played ? r.won / r.played : -1);
  const order = (x: Standing, y: Standing) => share(y) - share(x) || y.won - x.won || y.diff - x.diff;
  const list = [...rows.values()].sort((x, y) => order(x, y) || x.name.localeCompare(y.name));
  list.forEach((r, i) => { r.place = i && order(list[i - 1], r) === 0 ? list[i - 1].place : i + 1; });
  return list;
}

type SwapChoice = { player_id: string; name: string; how: "side" | "rest" | "trade" };
/** Who can take a player's place: someone resting this round, or someone whose game in it was not called yet. */
export function swapChoices(match: Match, out: string, entries: readonly Entry[], games: readonly Match[]): SwapChoice[] {
  const round = games.filter((g) => g.round_no === match.round_no);
  const side = match.players.find((p) => p.player_id === out)?.side;
  const club = entries.find((e) => e.player_id === out)?.side;
  return entries.filter((e) => e.status === "active" && e.player_id !== out && (!club || e.side === club)).flatMap((e): SwapChoice[] => {
    const there = round.find((g) => g.players.some((p) => p.player_id === e.player_id));
    if (!there) return [{ player_id: e.player_id, name: e.name, how: "rest" }];
    if (there.status !== "scheduled") return [];
    if (there.id !== match.id) return [{ player_id: e.player_id, name: e.name, how: "trade" }];
    return there.players.find((p) => p.player_id === e.player_id)!.side === side ? [] : [{ player_id: e.player_id, name: e.name, how: "side" }];
  });
}

/** A called or finished match has a court, so the queue's screens can show it. */
export const onCourt = (g: Match): g is Match & QueueGame => g.status !== "scheduled" && g.court_no !== null;
export const playerIn = (g: { players: readonly GamePlayer[] }, id: string) => g.players.some((p) => p.player_id === id);
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
