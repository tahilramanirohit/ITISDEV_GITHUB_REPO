// Ladder nights: picking partners and the starting order, the next round, and tonight's order.
import { useMemo, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { finishCompetition, startLadder, startLadderRound, type Competition, type LadderPlace } from "../../lib/api/community";
import { LEVEL_LABELS } from "../../lib/api/buddy";
import { names, ordinal, type GameFormat } from "../../lib/community/queue";
import { MIN_LADDER, ladderRound, pairUp, startOrder, trade, type PairMode } from "../../lib/community/ladder";
import { onCourt, standings } from "../../lib/community/roundRobin";
import { ACTION, INK, INK_2, ON_ACTION, SURFACE_2 } from "../theme";
import { Chip, PrimaryButton, labelClass, labelStyle, numStyle, pressable } from "../shell/primitives";
import { FlatTitle, flatLine } from "../shell/flat";
import { Quiet, TextButton, formatText } from "./shared";
import { Head } from "./clubUi";
import { Face, Panel, Scoreline } from "./courtUi";

type Act = (fn: () => Promise<unknown>) => Promise<boolean>;
const rung = (n: number) => <span className="block text-sm font-bold" style={{ color: INK_2 }}>Rung {n}{n === 1 ? ", the top" : ""}</span>;

/** Before the first round: how partners are made, and who starts where. Tapping two players trades their places. */
export function LadderStart({ sb, c, busy, act }: { sb: SupabaseClient; c: Competition; busy: boolean; act: Act }) {
  const doubles = c.play_format === "doubles", ids = c.entries.map((e) => e.player_id), key = ids.join(), odd = ids.length % 2 === 1;
  const [mode, setMode] = useState<PairMode>("matchmaking");
  const [moved, setMoved] = useState<{ key: string; order: string[] } | null>(null), [held, setHeld] = useState("");
  const locked = doubles && mode === "locked", now = `${key}/${locked}`;
  const suggested = useMemo(() => { const o = startOrder(c.entries); return locked && o.length % 2 === 0 ? pairUp(o) : o; }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  const order = moved?.key === now ? moved.order : suggested, by = new Map(c.entries.map((e) => [e.player_id, e]));
  const tap = (id: string) => { if (held && held !== id) { setMoved({ key: now, order: trade(order, held, id) }); setHeld(""); } else setHeld(held === id ? "" : id); };
  const player = (id: string, n?: number) => { const e = by.get(id)!, on = held === id; return <button key={id} type="button" aria-pressed={on} aria-label={`Move ${e.name}`} onClick={() => tap(id)} className={`flex min-h-[56px] w-full min-w-0 items-center gap-3 rounded-[14px] px-2 text-left ${pressable}`} style={on ? { background: ACTION, color: ON_ACTION } : { color: INK }}>
    {n && <span className="w-6 shrink-0 text-center text-[20px] leading-none" style={numStyle}>{n}</span>}<Face name={e.name} id={id} size={36} />
    <span className="min-w-0 flex-1"><b className="block truncate text-[15px]">{e.name}</b><span className="block truncate text-sm" style={{ color: on ? ON_ACTION : INK_2 }}>{e.place ? `${ordinal(e.place)} on the club ladder` : LEVEL_LABELS[e.level]}</span></span><ArrowLeftRight size={16} aria-hidden="true" className="shrink-0" /></button>; };
  return <Panel label="Starting order" className="space-y-4">
    {doubles && <div><p className={labelClass} style={labelStyle}>Partners</p>
      <div role="group" aria-label="Partners" className="grid gap-2">{([["matchmaking", "New partner every round"], ["locked", "Same partner all night"]] as const).map(([v, l]) => <Chip key={v} className="justify-center" selected={mode === v} onClick={() => { setMode(v); setHeld(""); }}>{l}</Chip>)}</div>
      <div className="mt-2"><Quiet>{locked ? "Pairs move up and down together." : "PicklePro matches partners on each rung. Everyone moves on their own."}</Quiet></div></div>}
    <div><h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>{locked ? "Pairs, top first" : "Starting order"}</h2>
      <Quiet>{held ? `Tap who trades places with ${by.get(held)?.name ?? "them"}.` : `From the club ladder, then level. Tap two players to trade${locked ? " partners" : " places"}.`}</Quiet></div>
    {locked && odd ? <Quiet>With the same partner all night you need an even number of players. Add or take out one, or pick a new partner every round.</Quiet>
      : locked ? <ol className="space-y-2">{Array.from({ length: order.length / 2 }, (_, i) => <li key={i} className="rounded-[18px] p-1.5" style={{ background: SURFACE_2 }}><span className="sr-only">Pair {i + 1}</span>{player(order[i * 2])}{player(order[i * 2 + 1])}</li>)}</ol>
      : <ol>{order.map((id, i) => <li key={id} className="border-t py-0.5 first:border-t-0" style={flatLine}>{player(id, i + 1)}</li>)}</ol>}
    <PrimaryButton disabled={busy || c.day_status !== "open" || (locked && odd)} className="w-full" onClick={() => void act(() => startLadder(sb, c.id, doubles ? mode : null, order))}>{busy ? "Starting…" : "Start the ladder"}</PrimaryButton>
    <Quiet>{c.day_status !== "open" ? "Open check-in for the event first." : "Sign-up closes when you start."}</Quiet></Panel>;
}

/** Between rounds, whoever runs the night checks who plays whom and starts the next one. */
export function LadderNext({ sb, c, busy, act }: { sb: SupabaseClient; c: Competition; busy: boolean; act: Act }) {
  const done = c.round_done ?? 0, next = done + 1;
  const { games, rest } = ladderRound(c.entries, c.games, c.play_format, c.pair_mode ?? null, next);
  const of = (ids: string[]) => ids.map((id) => c.entries.find((e) => e.player_id === id)!);
  const finish = () => { if (window.confirm(`Finish ${c.name}? The club ladder changes to tonight's order.`)) void act(() => finishCompetition(sb, c.id)); };
  return <Panel label={`Round ${next}`} className="space-y-4">
    <div><h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>{games.length ? `Round ${next}` : "Not enough players for another round"}</h2>
      {games.length > 0 && <Quiet>{done ? "Winners went up a rung, losers went down." : "Rung 1 is the top. Winners go up a rung, losers go down."}</Quiet>}</div>
    {games.length > 0 && <><ol className="space-y-4">{games.map((g, i) => <li key={g.a.join()} className="space-y-1.5">{rung(i + 1)}<Scoreline a={of(g.a)} b={of(g.b)} /></li>)}</ol>
      {rest.length > 0 && <Quiet>Resting: {names(of(rest))}</Quiet>}
      <PrimaryButton disabled={busy} className="w-full" onClick={() => void act(() => startLadderRound(sb, c.id, next, games))}>{busy ? "Starting…" : `Start round ${next}`}</PrimaryButton>
      <Quiet>You can still swap players before each game.</Quiet></>}
    {games.length > 0 ? done > 0 && <TextButton disabled={busy} onClick={finish}>Finish the ladder</TextButton> : <PrimaryButton disabled={busy} className="w-full" onClick={finish}>Finish the ladder</PrimaryButton>}</Panel>;
}

/** Tonight's order, top first. */
export function LadderOrder({ c, userId }: { c: Competition; userId: string }) {
  const rows = standings(c.entries, c.games), score = new Map(rows.map((r) => [r.player_id, r])), open = c.status === "live" && c.games.some((g) => g.round_no > (c.round_done ?? 0));
  const order = c.entries.filter((e) => e.status === "active").sort((a, b) => (a.position ?? 99) - (b.position ?? 99)), left = c.entries.filter((e) => e.status !== "active");
  const doing = (id: string) => { const g = open ? c.games.find((x) => x.round_no > (c.round_done ?? 0) && x.players.some((p) => p.player_id === id)) : undefined;
    return !open ? "" : !g ? "Resting this round" : onCourt(g) && g.court_no ? `Rung ${g.match_no ?? ""}, court ${g.court_no}`.replace("Rung ,", "On") : g.match_no ? `Rung ${g.match_no}` : ""; };
  return <section aria-label="Tonight's order"><FlatTitle>{c.status === "finished" ? "Final order" : "Tonight's order"}</FlatTitle>
    <ol>{order.map((e, i) => { const me = e.player_id === userId, s = score.get(e.player_id), mate = c.pair_mode === "locked" ? order.find((x) => x.team === e.team && x !== e) : undefined, note = [mate && `With ${mate.name}`, doing(e.player_id)].filter(Boolean).join(" · ");
      return <li key={e.player_id} className="flex min-h-[60px] items-center gap-3 border-t py-2" style={flatLine}>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[20px] leading-none" style={{ ...numStyle, ...(i === 0 && c.round_done ? { background: ACTION, color: ON_ACTION } : { color: INK }) }}>{i + 1}</span><Face name={e.name} id={e.player_id} size={36} me={me} />
        <span className="min-w-0 flex-1"><b className="line-clamp-2 break-words text-[15px] leading-tight" style={{ color: INK }}>{e.name}{me ? " (you)" : ""}</b>{note && <span className="block text-sm" style={{ color: INK_2 }}>{note}</span>}</span>
        <span className="shrink-0 text-[24px] leading-none" style={{ ...numStyle, color: INK }}><span className="sr-only">{s?.won ?? 0} won, {(s?.played ?? 0) - (s?.won ?? 0)} lost</span><span aria-hidden="true">{s?.won ?? 0}–{(s?.played ?? 0) - (s?.won ?? 0)}</span></span></li>; })}</ol>
    <p className="mt-2 text-sm" style={{ color: INK_2 }}>{c.status === "finished" ? "The club ladder follows this order." : "The order changes when every score of the round is confirmed."}{left.length > 0 && ` Left early: ${names(left)}.`}</p></section>;
}

/** A club's ladder, on the club page. */
export function ClubLadder({ rows, userId }: { rows: readonly LadderPlace[]; userId: string }) {
  const kinds = (["doubles", "singles"] as const).filter((f) => rows.some((r) => r.play_format === f));
  const [pick, setPick] = useState<GameFormat | null>(null), [all, setAll] = useState(false);
  const on = pick ?? kinds[0], list = rows.filter((r) => r.play_format === on), shown = all ? list : list.filter((r, i) => i < 5 || r.player_id === userId);
  if (!on) return null;
  return <section aria-label="Club ladder"><Head note={kinds.length === 1 ? formatText(on) : undefined}>Club ladder</Head>
    {kinds.length > 1 && <div role="group" aria-label="Singles or doubles" className="mb-2 grid grid-cols-2 gap-2">{kinds.map((f) => <Chip key={f} className="justify-center" selected={on === f} onClick={() => setPick(f)}>{formatText(f)}</Chip>)}</div>}
    <ol>{shown.map((r) => { const me = r.player_id === userId; return <li key={r.player_id} className="flex min-h-[56px] items-center gap-3 border-t py-2 first:border-t-0" style={flatLine}><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[20px] leading-none" style={{ ...numStyle, ...(r.place === 1 ? { background: ACTION, color: ON_ACTION } : { color: INK }) }}>{r.place}</span><Face name={r.name} id={r.player_id} size={36} me={me} /><b className="min-w-0 truncate text-base" style={{ color: INK }}>{r.name}{me ? " (you)" : ""}</b></li>; })}</ol>
    {list.length > shown.length || all ? list.length > 5 && <TextButton onClick={() => setAll(!all)}>{all ? "Show the top 5" : `Show all ${list.length}`}</TextButton> : null}
    <p className="mt-2 text-sm" style={{ color: INK_2 }}>Places change at ladder nights.</p></section>;
}
export const ladderMin = (f: GameFormat) => MIN_LADDER[f];
