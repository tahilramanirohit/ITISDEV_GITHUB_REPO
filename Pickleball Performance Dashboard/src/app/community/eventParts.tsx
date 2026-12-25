// Pieces shared by the event page and its queue: checking in, picking people, the ticket, results and swapping.
import { useState, type CSSProperties, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Check, ChevronRight } from "lucide-react";
import { joinQueue, type PlayDay } from "../../lib/api/community";
import { LEVEL_LABELS, type BuddyLevel } from "../../lib/api/buddy";
import { firstName, sideOf, type GameFormat, type QueueGame, type Track } from "../../lib/community/queue";
import { ACTION, INK, INK_2, LINE, LINE_STRONG, ON_ACTION, PAGE_BG, SURFACE } from "../theme";
import { Chip, PrimaryButton, fieldStyle, labelClass, labelStyle, pressable } from "../shell/primitives";
import { flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { Quiet, count, formatText, type Do } from "./shared";
import { Head, Person, field, people as grid } from "./clubUi";
import { Big, onYellow } from "./scene";
import { Face, Faces } from "./courtUi";

const TRACKS = [["practice", "Practice"], ["competition", "Competition"]] as const;
/** What kind of game someone wants. Players pick at check-in, queuemasters can change it. */
export function KindPicker({ track, format, busy = false, onChange }: { track: Track | null; format: GameFormat; busy?: boolean; onChange: (t: Track | null, f: GameFormat) => void }) {
  const pair = "grid grid-cols-2 gap-2", chip = "min-h-[48px]! justify-center text-[15px]!";
  return <div className="space-y-2"><div role="group" aria-label="Kind of game" className={pair}>{TRACKS.map(([v, l]) => <Chip key={v} className={chip} disabled={busy} selected={track === v} onClick={() => onChange(v, format)}>{l}</Chip>)}</div>
    <div role="group" aria-label="Singles or doubles" className={pair}>{(["singles", "doubles"] as const).map((f) => <Chip key={f} className={chip} disabled={busy} selected={format === f} onClick={() => onChange(track, f)}>{formatText(f)}</Chip>)}</div></div>;
}

/** Checks a player in and puts them in line. They choose practice or competition themself, so neither is picked for them. */
export function CheckIn({ sb, day, act, busy, verb = "Check in", after }: { sb: SupabaseClient; day: PlayDay; act: Do; busy: boolean; verb?: string; after?: () => void }) {
  const [track, setTrack] = useState<Track | null>(null), [format, setFormat] = useState<GameFormat>("doubles");
  const leveling = day.competitions.some((c) => c.kind === "leveling" && c.status === "live");
  return <div className="space-y-4"><KindPicker track={track} format={format} onChange={(t, f) => { setTrack(t); setFormat(f); }} />
    {track && <Quiet>{track === "practice" ? "Counts toward your practice goals." : leveling ? "Counts toward your competition goals and your level in this club." : "Counts toward your competition goals."}</Quiet>}
    <PrimaryButton className="min-h-[54px] w-full" disabled={busy || !track} onClick={() => track && void act(() => joinQueue(sb, day.id, track, format), "You're in line").then((ok) => { if (ok) after?.(); })}>{busy ? "Saving…" : track ? verb : "Pick a kind of game"}</PrimaryButton></div>;
}

export type Pickable = { player_id: string; name: string; level: BuddyLevel };
/** Pick one or more people from a list. */
export function PeopleSheet({ title, verb, people, me, onPick, onClose, top }: { title: string; verb: string; people: readonly Pickable[]; me: string; onPick: (p: Pickable[]) => void; onClose: () => void; top?: ReactNode }) {
  const [on, setOn] = useState<readonly string[]>([]), [q, setQ] = useState("");
  const shown = people.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  return <BottomSheet label={title} onClose={onClose}>{(close) => <div className="space-y-4 pb-2"><h2 className="text-xl font-extrabold" style={{ color: INK }}>{title}</h2>{top}
    {people.length > 0 ? <><label className="block"><span className={labelClass} style={labelStyle}>Search members</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} className={field} style={{ ...fieldStyle, background: PAGE_BG }} /></label>
      <ul>{shown.map((p) => { const sel = on.includes(p.player_id); return <li key={p.player_id}><button type="button" role="checkbox" aria-checked={sel} aria-label={p.name} onClick={() => setOn(sel ? on.filter((x) => x !== p.player_id) : [...on, p.player_id])} className={`${flatRow} ${pressable}`} style={flatLine}>
        <span className="flex min-w-0 items-center gap-3"><Face name={p.name} id={p.player_id} /><span className="min-w-0"><b className="block truncate" style={{ color: INK }}>{p.name}{p.player_id === me ? " (you)" : ""}</b><span className="block text-[15px]" style={{ color: INK_2 }}>{LEVEL_LABELS[p.level]}</span></span></span>
        <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full" style={sel ? { background: ACTION, color: ON_ACTION } : { border: `2px solid ${LINE_STRONG}` }}>{sel && <Check size={17} strokeWidth={3.5} />}</span></button></li>; })}</ul>{!shown.length && <Quiet>No member has that name.</Quiet>}
      <PrimaryButton className="w-full" disabled={!on.length} onClick={() => { onPick(people.filter((p) => on.includes(p.player_id))); close(); }}>{on.length ? `${verb} ${count(on.length, "person", "people")}` : "Pick at least one person"}</PrimaryButton></>
      : <><Quiet>Everyone in the club is already on the list.</Quiet><PrimaryButton className="w-full" onClick={close}>Done</PrimaryButton></>}</div>}</BottomSheet>;
}

/** A ticket: where you stand on top, what you can do under the tear. */
export const Ticket = ({ stub, children }: { stub: ReactNode; children?: ReactNode }) => <section aria-label="You" className="paper"><div className={`ticket space-y-2 rounded-t-[26px] px-5 pb-5 pt-5 ${children ? "" : "rounded-b-[26px]"}`} style={{ "--cut": children ? "100%" : "-50px" } as CSSProperties}>{stub}</div>
  {children && <div className="ticket rounded-b-[26px] px-5 pb-5 pt-5" style={{ "--cut": "0%" } as CSSProperties}><span aria-hidden="true" className="-mt-5 mb-5 block border-t-2 border-dashed" style={{ borderColor: "#b9ad87" }} />{children}</div>}</section>;

/** Singles or doubles, side by side. */
export const FormatSwitch = ({ value, can, busy = false, onChange }: { value: GameFormat; can: (f: GameFormat) => boolean; busy?: boolean; onChange: (f: GameFormat) => void }) => <div role="group" aria-label="Singles or doubles" className="flex shrink-0 rounded-full p-1" style={{ background: SURFACE, border: `1px solid ${LINE_STRONG}` }}>
  {(["singles", "doubles"] as const).map((f) => <button key={f} type="button" aria-pressed={value === f} disabled={busy || (value !== f && !can(f))} onClick={() => value !== f && onChange(f)} className={`min-h-[44px] rounded-full px-4 text-[15px] font-extrabold disabled:opacity-45 ${pressable}`} style={value === f ? { ...onYellow, opacity: 1 } : { color: INK }}>{formatText(f)}</button>)}</div>;

/** A place in line. Yellow means in the next game. */
export const Place = ({ n, up }: { n: number; up: boolean }) => <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full pb-px" style={up ? onYellow : { color: INK }}><Big size={27} style={{ lineHeight: 1 }}>{n}</Big></span>;

/** Both sides' faces with the score between them. */
export function Result({ g, ring = "var(--pp-surface)" }: { g: QueueGame; ring?: string }) {
  const none = g.score_a === null || g.score_b === null, aWon = !none && g.score_a! > g.score_b!;
  const team = (s: "a" | "b", win: boolean) => { const ps = g.players.filter((p) => p.side === s); return <span className="grid min-w-0 justify-items-center gap-2 text-center"><Faces people={ps} size={48} ring={ring} /><span className="text-[15px] leading-tight" style={{ fontWeight: win ? 800 : 500 }}>{ps.map((p) => firstName(p.name)).join(" and ")}{win && <span className="sr-only">, won</span>}</span></span>; };
  return <span className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">{team("a", !none && aWon)}<Big size={none ? 30 : 62} className="whitespace-nowrap">{none ? "Done" : `${g.score_a}–${g.score_b}`}</Big>{team("b", !none && !aWon)}</span>;
}

/** Finished games. The player's own ones open the saved session, where everyone rates each other. */
export function Finished({ title, games, userId }: { title: string; games: readonly QueueGame[]; userId: string }) {
  if (!games.length) return null;
  const box = "block rounded-[24px] px-4 pb-4 pt-1", look = { background: SURFACE, border: `1px solid ${LINE}`, color: INK };
  return <section aria-label={title}><Head note={String(games.length)}>{title}</Head><ul className="space-y-3">{games.map((g) => { const session = sideOf(g, userId) && g.players.find((p) => p.player_id === userId)?.session_id;
    // A player may have deleted the session.
    return <li key={g.id}>{session ? <a href={`#/sessions/${session}`} className={`${box} ${pressable}`} style={look}><Result g={g} /><span className="mt-3 flex items-center justify-center gap-1 text-[15px] font-bold" style={{ color: "var(--pp-accent-ink)" }}>Rate each other<ChevronRight size={18} aria-hidden="true" /></span></a> : <div className={box} style={look}><Result g={g} /></div>}</li>; })}</ul></section>;
}

type Seat = { player_id: string; name: string; level: BuddyLevel };
/** Who comes in for someone: a person from the line, or a trade with the other side. */
export function SwapSheet({ out, bench, trade, empty, me, busy, onPick, onClose }: { out: Seat; bench: readonly Seat[]; trade: readonly Seat[]; empty: string; me: string; busy: boolean; onPick: (id: string) => Promise<boolean> | boolean; onClose: () => void }) {
  return <BottomSheet label={`Swap ${out.name}`} onClose={onClose}>{(shut) => { const row = (list: readonly Seat[]) => <ul className={grid}>{list.map((p) => <Person key={p.player_id} id={p.player_id} name={p.name} me={p.player_id === me} note={LEVEL_LABELS[p.level]} disabled={busy} label={`Swap with ${p.name}`} onClick={() => { void Promise.resolve(onPick(p.player_id)).then((ok) => { if (ok) shut(); }); }} />)}</ul>;
    return <div className="space-y-5 pb-4"><div className="flex items-center gap-4"><Face name={out.name} id={out.player_id} size={64} me={out.player_id === me} /><Big as="h2" size={36} style={{ color: INK }}>Swap {firstName(out.name)} with</Big></div>{bench.length > 0 ? row(bench) : <Quiet>{empty}</Quiet>}
      <div className="space-y-4 border-t pt-5" style={flatLine}><h3 className="text-[17px] font-extrabold" style={{ color: INK }}>Or trade sides with</h3>{row(trade)}</div></div>; }}</BottomSheet>;
}
