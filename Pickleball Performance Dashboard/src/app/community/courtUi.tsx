// The pictures shared by the club screens: the court with its players, a scoreline, and level steps.
import { useContext, useEffect, useState, type ReactNode } from "react";
import { ArrowLeftRight, Check } from "lucide-react";
import { BUDDY_LEVELS, LEVEL_LABELS, type BuddyLevel } from "../../lib/api/buddy";
import { profilePhotoUrl } from "../../lib/api/profilePhoto";
import { names } from "../../lib/community/queue";
import { PlayerPhotos } from "../players/parts";
import { ACTION, CHECK, CREAM, INK, INK_2, LINE, LINE_STRONG, NUM_FONT, ON_CREAM, PAGE_BG, SURFACE_2 } from "../theme";
import { numStyle, pressable } from "../shell/primitives";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

/* Colors behind initials, so a group without photos is still easy to tell apart. */
const TONES = ["#f4b942", "#79c2a8", "#8ab4e8", "#f09a82", "#9ccf7c", "#c3a9ea", "#f2c879", "#7fc3d6", "#f0a0a8", "#d9c36a"];
const tone = (key: string) => TONES[[...key].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TONES.length];

/** A player's photo, or their initials. `me` gets the yellow ring; `ok` a check for people who are here. */
export function Face({ name, id, size = 40, me = false, ok = false, ring }: { name: string; id?: string; size?: number; me?: boolean; ok?: boolean; ring?: string }) {
  const { sb, paths } = useContext(PlayerPhotos);
  const path = id ? paths.get(id) : undefined;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setUrl(null);
    if (sb && path) profilePhotoUrl(sb, path).then((u) => { if (active) setUrl(u); }).catch(() => {});
    return () => { active = false; };
  }, [sb, path]);
  const edge = me ? ACTION : ring;
  return <span aria-hidden="true" className="relative block shrink-0" style={{ width: size, height: size }}>
    <span className="grid h-full w-full place-items-center overflow-hidden rounded-full font-extrabold" style={{ background: tone(id ?? name), color: "#16271e", fontSize: Math.round(size * 0.38), boxShadow: edge ? `0 0 0 ${size > 60 ? 4 : 3}px ${edge}` : undefined }}>
      {url ? <img src={url} alt="" onError={() => setUrl(null)} className="h-full w-full object-cover" /> : initials(name)}</span>
    {ok && <span className="absolute -bottom-0.5 -right-0.5 grid h-6 w-6 place-items-center rounded-full" style={{ background: "var(--pp-green-fill)", color: "var(--pp-on-green)", boxShadow: `0 0 0 3px ${PAGE_BG}` }}><Check size={14} strokeWidth={3.5} /></span>}</span>;
}
/** Overlapping faces, with how many more there are. */
export function Faces({ people, size = 34, max = 5, ring = "#101c15", total = people.length }: { people: readonly { player_id: string; name: string }[]; size?: number; max?: number; ring?: string; total?: number }) {
  const shown = people.slice(0, max), rest = total - shown.length, lap = -size * 0.28;
  return <span aria-hidden="true" className="flex shrink-0 items-center">{shown.map((p, i) => <span key={p.player_id} style={{ marginLeft: i ? lap : 0 }}><Face name={p.name} id={p.player_id} size={size} ring={ring} /></span>)}
    {rest > 0 && shown.length > 0 && <span className="relative grid place-items-center rounded-full px-1 text-[13px] font-extrabold" style={{ marginLeft: lap, height: size, minWidth: size, background: CREAM, color: ON_CREAM, boxShadow: `0 0 0 3px ${ring}` }}>+{rest}</span>}</span>;
}
/** An unfilled spot. */
export const OpenSpot = ({ size = 60, color = LINE_STRONG }: { size?: number; color?: string }) => <span aria-hidden="true" className="block rounded-full" style={{ width: size, height: size, border: `2px dashed ${color}` }} />;

/* ── The game, seen from the stands ── */
/**
 * The side with `me` is always the near one. With `onPick`, each player is a button to swap them.
 * Empty places show as open spots.
 */
type Spot = { player_id: string; name: string; detail?: string };
const px = (u: number, v: number) => { const d = 1 / (1 / 451 + (1 / 725 - 1 / 451) * v); return [180 + u * 0.2483 * d, d - 407]; };
const pp = (...p: [number, number][]) => p.map(([u, v]) => px(u, v).map((n) => n.toFixed(1)).join()).join(" ");
export function Court({ a, b, size, me, onPick, label }: { a: readonly Spot[]; b: readonly Spot[]; size: 1 | 2; me?: string; onPick?: (id: string) => void; label: string }) {
  // The side with the person looking is always the near one.
  const [far, near] = a.some((p) => p.player_id === me) ? [b, a] : [a, b];
  const side = (list: readonly Spot[], close: boolean) => <ul className="absolute inset-x-0 grid" style={{ top: close ? "56%" : "0%", gridTemplateColumns: `repeat(${size}, minmax(0,1fr))`, padding: size === 1 ? (close ? "0 7% 0 50%" : "0 50% 0 17%") : close ? "0 7%" : "0 17%" }}>
    {Array.from({ length: size }, (_, i) => { const p = list[i];
      if (!p) return <li key={`open-${i}`} className="grid min-w-0 justify-items-center"><OpenSpot size={close ? 64 : 46} color="rgb(255 255 255/.75)" /><span className="mt-1.5 text-white" style={{ font: `800 ${close ? 24 : 20}px/1 ${NUM_FONT}` }}>Open</span></li>;
      const mine = p.player_id === me, inner = <><span className="relative"><span aria-hidden="true" className="absolute inset-x-1 -bottom-1.5 h-3 rounded-[50%]" style={{ background: "rgb(0 0 0/.35)" }} /><Face name={p.name} id={p.player_id} size={close ? 64 : 46} me={mine} ring="#fff" />
        {onPick && <span aria-hidden="true" className="absolute -bottom-1 -right-2 grid h-6 w-6 place-items-center rounded-full" style={{ background: "#fff", color: "#16271e" }}><ArrowLeftRight size={13} strokeWidth={3} /></span>}</span>
      <span className="mt-1.5 block w-full truncate text-center leading-none text-white" style={{ font: `800 ${close ? 24 : 20}px/1 ${NUM_FONT}` }}>{mine ? "You" : p.name.split(" ")[0]}</span>{p.detail && <span className="mt-0.5 block text-center text-[13px] font-semibold leading-none text-white">{p.detail}</span>}</>;
      const box = "stand grid w-full min-w-0 justify-items-center"; const style = { transitionDelay: `${(close ? 2 : 0) * 45 + i * 45}ms` };
      return <li key={p.player_id} className="min-w-0">{onPick ? <button type="button" aria-label={`Swap ${p.name}`} onClick={() => onPick(p.player_id)} className={pressable + " block w-full"}><span className={box} style={style}>{inner}</span></button> : <div className={box} style={style}>{inner}</div>}</li>; })}</ul>;
  const [l, y] = px(-1.06, 0.5), [r] = px(1.06, 0.5);
  return <div role="group" aria-label={label} className="relative -mx-1 aspect-[360/326]">
    <svg aria-hidden="true" viewBox="0 0 360 326" className="absolute inset-0 h-full w-full overflow-visible">
      <polygon points={pp([-1.13, -0.08], [1.13, -0.08], [1.1, 1.04], [-1.1, 1.04])} fill="#2c7a48" /><polygon points={pp([-1, 0], [1, 0], [1, 1], [-1, 1])} fill="#2563a8" /><polygon points={pp([-1, 0.341], [1, 0.341], [1, 0.659], [-1, 0.659])} fill="#1b4c86" />
      <g fill="none" stroke="#fff" strokeLinejoin="round"><polygon points={pp([-1, 0], [1, 0], [1, 1], [-1, 1])} strokeWidth="3" /><polyline points={pp([-1, 0.341], [1, 0.341])} strokeWidth="2" /><polyline points={pp([-1, 0.659], [1, 0.659])} strokeWidth="2.500" /><g opacity=".55"><polyline points={pp([0, 0], [0, 0.341])} strokeWidth="2" /><polyline points={pp([0, 0.659], [0, 1])} strokeWidth="2.500" /></g></g>
      <rect x={l} y={y - 22} width={r - l} height="22" fill="#0d1a13" opacity=".55" /><path d={Array.from({ length: 30 }, (_, i) => `M${(l + ((r - l) * (i + 0.5)) / 30).toFixed(1)} ${y - 22}v22`).join("") + `M${l} ${y - 14.500}H${r}M${l} ${y - 7}H${r}`} stroke="#fff" opacity=".35" />
      <path d={`M${l} ${y - 22}H${r}`} stroke="#fff" strokeWidth="4" /><path d={`M${l} ${y - 26}V${y + 3}M${r} ${y - 26}V${y + 3}`} stroke="#0a130e" strokeWidth="5" strokeLinecap="round" />
    </svg>{side(far, false)}{side(near, true)}</div>;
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
