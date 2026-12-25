// The queue on a play day: who plays next. Every phone works this out from the same line, so
// waiting players and the organizer see the same suggestion. An organizer or queuemaster calls it.
import type { BuddyLevel } from "../api/buddy";

export type Track = "practice" | "competition";
export type GameFormat = "singles" | "doubles";
export type QueueEntry = {
  id: string; player_id: string; name: string; level: BuddyLevel; track: Track; play_format: GameFormat;
  status: "waiting" | "held"; games_waited: number;
};
export type GamePlayer = { player_id: string; name: string; side: "a" | "b"; level: BuddyLevel; session_id: string | null };
export type QueueGame = {
  id: string; court_no: number; track: Track; play_format: GameFormat;
  status: "called" | "playing" | "reported" | "confirmed";
  score_a: number | null; score_b: number | null; reported_side: "a" | "b" | null; players: GamePlayer[];
  /** The leveling games or round robin it belongs to, and the round. Missing before database update 22. */
  competition_id?: string | null; round_no?: number | null;
};
export type Lineup = { track: Track; play_format: GameFormat; a: QueueEntry[]; b: QueueEntry[] };

const RANK: Record<BuddyLevel, number> = { beginner: 0, novice: 1, intermediate: 2, advanced: 3 };
/** Look only this far down the line for a closer level, so nobody at the front is passed over for long. */
const WINDOW = 8;

export const sameKind = (x: Pick<QueueEntry, "track" | "play_format">, y: Pick<QueueEntry, "track" | "play_format">) =>
  x.track === y.track && x.play_format === y.play_format;

/** How often each pair of players was already on the same side today. */
function partnersToday(games: readonly QueueGame[]): (x: string, y: string) => number {
  const count = new Map<string, number>();
  for (const g of games) for (const side of ["a", "b"] as const) {
    const ids = g.players.filter((p) => p.side === side).map((p) => p.player_id).sort();
    if (ids.length === 2) count.set(ids.join(), (count.get(ids.join()) ?? 0) + 1);
  }
  return (x, y) => count.get([x, y].sort().join()) ?? 0;
}

/** Even sides first, then partners who have not played together today. */
function split(four: QueueEntry[], together: (x: string, y: string) => number): [QueueEntry[], QueueEntry[]] {
  const [p, q, r, s] = four;
  const options: [QueueEntry[], QueueEntry[]][] = [[[p, q], [r, s]], [[p, r], [q, s]], [[p, s], [q, r]]];
  const sum = (side: QueueEntry[]) => RANK[side[0].level] + RANK[side[1].level];
  const cost = ([a, b]: [QueueEntry[], QueueEntry[]]) => Math.abs(sum(a) - sum(b)) * 100
    + together(a[0].player_id, a[1].player_id) + together(b[0].player_id, b[1].player_id);
  return options.reduce((best, o) => (cost(o) < cost(best) ? o : best));
}

/**
 * The next game: whoever has waited longest always plays, with the players closest to their level
 * who want the same kind of game. `skip` passes over that many suggestions.
 */
export function suggestGame(queue: readonly QueueEntry[], games: readonly QueueGame[], skip = 0): Lineup | null {
  const line = queue.filter((e) => e.status === "waiting");
  let left = skip;
  for (const first of line) {
    const others = line.filter((e) => e !== first && sameKind(e, first)).slice(0, WINDOW);
    const need = first.play_format === "singles" ? 1 : 3;
    if (others.length < need) continue;
    if (left-- > 0) continue;
    const order = new Map(others.map((e, i) => [e.id, i]));
    const gap = (e: QueueEntry) => Math.abs(RANK[e.level] - RANK[first.level]);
    const picked = [...others].sort((x, y) => gap(x) - gap(y) || order.get(x.id)! - order.get(y.id)!).slice(0, need);
    const [a, b] = need === 1 ? [[first], picked] : split([first, ...picked], partnersToday(games));
    return { track: first.track, play_format: first.play_format, a, b };
  }
  return null;
}

/**
 * A queuemaster wants this format, whatever the players asked for. `keep` stays in the game as far as
 * it fits: going to singles keeps the longest wait and the closest level, going to doubles adds two
 * from the line. People who asked for this format come first. Practice and competition never mix.
 */
export function gameAs(format: GameFormat, queue: readonly QueueEntry[], games: readonly QueueGame[], keep: readonly string[] = []): Lineup | null {
  const line = queue.filter((e) => e.status === "waiting"), order = new Map(line.map((e, i) => [e.id, i]));
  const kept = line.filter((e) => keep.includes(e.player_id)), need = format === "singles" ? 1 : 3;
  for (const first of kept.length ? kept.slice(0, 1) : line) {
    const gap = (e: QueueEntry) => Math.abs(RANK[e.level] - RANK[first.level]);
    const rank = (e: QueueEntry) => (keep.includes(e.player_id) ? 0 : e.play_format === format ? 1 : 2);
    const picked = line.filter((e) => e !== first && e.track === first.track)
      .sort((x, y) => rank(x) - rank(y) || gap(x) - gap(y) || order.get(x.id)! - order.get(y.id)!).slice(0, need);
    if (picked.length < need) continue;
    const [a, b] = need === 1 ? [[first], picked] : split([first, ...picked], partnersToday(games));
    return { track: first.track, play_format: format, a, b };
  }
  return null;
}

/** The two who join when a called singles game becomes doubles, one for each side. Null when the line is too short. */
export function twoMore(queue: readonly QueueEntry[], track: Track): [QueueEntry, QueueEntry] | null {
  const line = queue.filter((e) => e.status === "waiting" && e.track === track);
  const [x, y] = [...line.filter((e) => e.play_format === "doubles"), ...line.filter((e) => e.play_format !== "doubles")];
  return x && y ? [x, y] : null;
}

/** How many games are called before this player's. Null while there are not enough players for theirs. */
export function gamesAhead(queue: readonly QueueEntry[], games: readonly QueueGame[], playerId: string): number | null {
  let line = queue.filter((e) => e.status === "waiting");
  for (let n = 0; n <= queue.length; n++) {
    const next = suggestGame(line, games);
    if (!next) return null;
    const ids = [...next.a, ...next.b].map((e) => e.player_id);
    if (ids.includes(playerId)) return n;
    line = line.filter((e) => !ids.includes(e.player_id));
  }
  return null;
}

export function freeCourts(courts: number, games: readonly QueueGame[]): number[] {
  const used = new Set(games.filter((g) => g.status === "called" || g.status === "playing").map((g) => g.court_no));
  return Array.from({ length: courts }, (_, i) => i + 1).filter((n) => !used.has(n));
}

export const sideOf = (g: QueueGame, playerId: string) => g.players.find((p) => p.player_id === playerId)?.side ?? null;
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
export const names = (players: readonly { name: string }[], join = " + ") => players.map((p) => firstName(p.name)).join(join);

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(n: number): string {
  const end = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${end}`;
}
