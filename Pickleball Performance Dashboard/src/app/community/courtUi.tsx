// The pictures shared by the club screens: the court with its players, a scoreline, and level steps.
import type { ReactNode } from "react";
import { ArrowLeftRight, Check } from "lucide-react";
import { BUDDY_LEVELS, LEVEL_LABELS, type BuddyLevel } from "../../lib/api/buddy";
import { names } from "../../lib/community/queue";
import { ACTION, CHECK, CREAM, INK, INK_2, LINE, LINE_STRONG, ON_ACTION, ON_CREAM, SURFACE_2 } from "../theme";
import { numStyle, pressable } from "../shell/primitives";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
const first = (name: string) => name.split(/\s+/)[0];

/** Initials in a circle. `me` marks the player who is looking. */
export function Face({ name, size = 40, me = false, onCourt = false }: { name: string; size?: number; me?: boolean; onCourt?: boolean }) {
  const [background, color] = me ? [ACTION, ON_ACTION] : onCourt ? [CREAM, ON_CREAM] : [SURFACE_2, INK];
  return <span aria-hidden="true" className="grid shrink-0 place-items-center rounded-full font-extrabold" style={{ width: size, height: size, fontSize: Math.round(size * 0.36), background, color, border: me || onCourt ? undefined : `1px solid ${LINE_STRONG}` }}>{initials(name)}</span>;
}

type Spot = { player_id: string; name: string; detail?: string };
/**
 * The game as a court seen from above, one side on each half. With `onPick`, each player is a button
 * to swap them. Empty places show as open spots.
 */
export function Court({ a, b, size, me, onPick, label }: { a: readonly Spot[]; b: readonly Spot[]; size: 1 | 2; me?: string; onPick?: (id: string) => void; label: string }) {
  const half = (list: readonly Spot[], side: string) => <ul className={`relative grid min-w-0 ${side} ${size === 2 ? "grid-rows-2" : ""}`}>
    {Array.from({ length: size }, (_, i) => {
      const p = list[i];
      if (!p) return <li key={`open-${i}`} className="grid place-items-center content-center gap-1">
        <span aria-hidden="true" className="h-11 w-11 rounded-full" style={{ border: "2px dashed rgba(255,255,255,.65)" }} /><span className="text-sm font-semibold text-white">Open</span></li>;
      const inner = <>
        <span className="relative"><Face name={p.name} size={44} me={p.player_id === me} onCourt />
          {onPick && <span aria-hidden="true" className="absolute -bottom-1 -right-1.5 grid h-5 w-5 place-items-center rounded-full" style={{ background: ON_CREAM, color: "#fff" }}><ArrowLeftRight size={12} strokeWidth={2.5} /></span>}</span>
        <span className="block w-full min-w-0 text-center text-[15px] font-bold leading-tight text-white"><span className="block truncate">{p.player_id === me ? "You" : first(p.name)}</span>
          {p.detail && <span className="mt-0.5 block truncate text-[13px] font-medium">{p.detail}</span>}</span></>;
      const box = "court-in grid h-full w-full min-w-0 place-items-center content-center gap-1.5 px-1 py-2";
      return <li key={p.player_id} className="min-w-0">{onPick ? <button type="button" aria-label={`Swap ${p.name}`} onClick={() => onPick(p.player_id)} className={`${box} ${pressable}`}>{inner}</button> : <div className={box}>{inner}</div>}</li>;
    })}</ul>;
  return <div role="group" aria-label={label} className="rounded-[18px] p-2" style={{ background: "var(--pp-court-green)" }}>
    <div className={`relative grid grid-cols-2 overflow-hidden rounded-[10px] ${size === 2 ? "h-[208px]" : "h-[120px]"}`} style={{ background: "var(--pp-court-blue)", boxShadow: "inset 0 0 0 2px rgba(255,255,255,.8)" }}>
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" fill="none" stroke="#fff">
        <rect x="40" width="20" height="100" fill="#000" opacity=".12" stroke="none" />
        <path d="M40 0V100M60 0V100" strokeOpacity=".45" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        <path d="M0 50H40M60 50H100" strokeOpacity=".25" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        <path d="M50 0V100" strokeWidth="3" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
      </svg>
      {half(a, "pr-[20%]")}{half(b, "pl-[20%]")}
    </div>
  </div>;
}

/** Two sides with the score, or "vs", between them. The winner is bold. */
export function Scoreline({ a, b, score, note }: { a: readonly { name: string }[]; b: readonly { name: string }[]; score?: [number, number] | null; note?: ReactNode }) {
  const lost = (own: number, other: number) => !!score && own < other;
  const team = (list: readonly { name: string }[], loser: boolean, right: boolean) => <span className={`min-w-0 text-[15px] leading-snug ${right ? "text-right" : ""} ${loser ? "font-medium" : "font-bold"}`} style={{ color: loser ? INK_2 : INK }}>{names(list)}</span>;
  return <span className="block w-full min-w-0">
    <span className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
      {team(a, !!score && lost(score[0], score[1]), true)}
      {score ? <span className="min-w-[68px] whitespace-nowrap text-center text-[26px] leading-none" style={{ ...numStyle, color: INK }}>{score[0]}–{score[1]}</span>
        : <span className="min-w-[68px] text-center text-sm font-semibold" style={{ color: INK_2 }}>vs</span>}
      {team(b, !!score && lost(score[1], score[0]), false)}
    </span>
    {note && <span className="mt-1 block text-center text-sm" style={{ color: INK_2 }}>{note}</span>}
  </span>;
}

/** The four club levels as steps. `to` shows where the organizer could move the player. */
export function LevelSteps({ level, to }: { level: BuddyLevel; to?: BuddyLevel | null }) {
  const at = BUDDY_LEVELS.indexOf(level), next = to ? BUDDY_LEVELS.indexOf(to) : -1;
  return <div role="img" aria-label={`Level ${LEVEL_LABELS[level]}${to ? `, could move to ${LEVEL_LABELS[to]}` : ""}`} className="grid grid-cols-4 gap-1.5">
    {BUDDY_LEVELS.map((l, i) => <span key={l} className="min-w-0">
      <span className="block h-2 rounded-full" style={i === next ? { border: `2px solid ${ACTION}` } : { background: i <= at ? ACTION : SURFACE_2 }} />
      {/* Only the levels that matter are named, so nothing runs together on a small phone. */}
      {(i === at || i === next) && <span className={`mt-1.5 flex whitespace-nowrap text-sm leading-tight ${i === (to ? next : at) ? "font-bold" : ""} ${i === 3 ? "justify-end" : ""}`} style={{ color: i === (to ? next : at) ? INK : INK_2 }}>{LEVEL_LABELS[l]}</span>}</span>)}
  </div>;
}

/** The last leveling games as marks: a check for each win, a line for each loss, empty for games still to come. */
export function Wins({ games, won }: { games: number; won: number }) {
  return <span role="img" aria-label={`${won} won of ${games} counted, out of 5`} className="flex gap-1.5">
    {Array.from({ length: 5 }, (_, i) => <span key={i} className="grid h-7 w-7 place-items-center rounded-full"
      style={i < won ? { background: "var(--pp-green-fill)", color: "var(--pp-on-green)" } : i < games ? { background: SURFACE_2, color: INK_2 } : { border: `2px dashed ${LINE_STRONG}` }}>
      {i < won ? <Check size={16} strokeWidth={3} /> : i < games ? <span className="h-0.5 w-2.5 rounded-full" style={{ background: "currentColor" }} /> : null}</span>)}
  </span>;
}

/** How far along something is. */
export function Progress({ value, of, label }: { value: number; of: number; label: string }) {
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={of} aria-valuenow={value} className="h-2 overflow-hidden rounded-full" style={{ background: SURFACE_2 }}>
    <div className="h-full origin-left rounded-full transition-transform duration-300 ease-out" style={{ background: CHECK, transform: `scaleX(${of ? value / of : 0})` }} /></div>;
}

/** A card without the green top edge, for one thing at a time. */
export const Panel = ({ children, label, className = "" }: { children: ReactNode; label?: string; className?: string }) =>
  <section aria-label={label} className={`rounded-[24px] p-4 ${className}`} style={{ background: "var(--pp-surface)", border: `1px solid ${LINE}` }}>{children}</section>;
