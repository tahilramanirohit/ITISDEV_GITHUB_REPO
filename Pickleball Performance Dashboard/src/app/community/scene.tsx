// The drawn courts behind clubs and events, and the big sports lettering on them.
import { useContext, useEffect, useId, useState, type CSSProperties, type ReactNode } from "react";
import { clubPhotoUrl } from "../../lib/api/profilePhoto";
import { PlayerPhotos } from "../players/parts";
import { ACTION, ON_ACTION, NUM_FONT } from "../theme";

/* ── Court scenes: the club decides the court, the start time decides the sky ── */
type Sky = "dawn" | "day" | "dusk" | "night";
export const skyAt = (hour: number): Sky => (hour < 5 || hour >= 19 ? "night" : hour < 7 ? "dawn" : hour < 16 ? "day" : "dusk");
const SKY: Record<Sky, { top: string; mid: string; low: string; far: string; near: string; shade: number }> = {
  dawn: { top: "#5b5f9e", mid: "#f08a6b", low: "#ffd27a", far: "#b9606b", near: "#6e3f5c", shade: 0.1 },
  day: { top: "#2f8fc4", mid: "#7cc4dd", low: "#dff1e6", far: "#8fb9b8", near: "#4d8a7d", shade: 0 },
  dusk: { top: "#17324f", mid: "#a4506a", low: "#ffb255", far: "#5c3a5e", near: "#1f2b40", shade: 0.18 },
  night: { top: "#0a1424", mid: "#15294a", low: "#2c4a78", far: "#1b2f50", near: "#0c1729", shade: 0.3 },
};
type Place = { label: string; sky: Sky; court: string; kitchen: string; ground: string; trees?: boolean };
export const PLACES: Record<string, Place> = {
  kitchen: { label: "Blue court at dusk", sky: "dusk", court: "#2563a8", kitchen: "#1b4c86", ground: "#2c7a48" },
  sunrise: { label: "Teal court at sunrise", sky: "dawn", court: "#17837d", kitchen: "#0f6560", ground: "#d99b56", trees: true },
  paddles: { label: "Clay court by day", sky: "day", court: "#c2532f", kitchen: "#9d3e20", ground: "#3f7a4a", trees: true },
  night: { label: "Purple court at night", sky: "night", court: "#5a45b8", kitchen: "#44329a", ground: "#1d3b4f" },
};
const H = 111, FAR = 1 / 79.1, NEAR = 1 / 319.1;
/** A spot on the court, u from -1 to 1 across and v from 0 (far) to 1 (near), as seen from behind the baseline. */
const at = (u: number, v: number) => { const d = 1 / (FAR + (NEAR - FAR) * v); return [200 + u * 0.784 * d, H + d]; };
const poly = (...p: [number, number][]) => p.map(([u, v]) => at(u, v).map((n) => n.toFixed(1)).join()).join(" ");
const TOWERS = [[0, 52, 34], [30, 78, 26], [58, 44, 30], [92, 96, 22], [118, 62, 34], [156, 40, 26], [184, 84, 20], [208, 58, 34], [246, 108, 24], [274, 70, 28], [306, 48, 36], [346, 88, 24], [374, 60, 30]];

export function Ball({ size = 56, className = "", style }: { size?: number; className?: string; style?: CSSProperties }) {
  return <svg aria-hidden="true" viewBox="0 0 60 60" width={size} height={size} className={className} style={style}>
    <circle cx="30" cy="30" r="29" fill="#f6e04b" /><path d="M30 59A29 29 0 0 0 57 20 34 34 0 0 1 8 49 29 29 0 0 0 30 59Z" fill="#dcbb1f" /><path d="M12 18A22 22 0 0 1 26 7" fill="none" stroke="#fffbd6" strokeWidth="4" strokeLinecap="round" />
    {[[30, 28, 4.6], [17, 23, 3.9], [31, 14, 3.5], [43, 21, 3.9], [44, 36, 3.9], [30, 44, 3.7], [16, 38, 3.5]].map(([x, y, r]) => <circle key={`${x}${y}`} cx={x} cy={y} r={r * 0.82} fill="#a98a12" />)}</svg>;
}
export function Scene({ place, hour }: { place: string; hour?: number }) {
  const id = useId().replace(/\W/g, ""), p = PLACES[place] ?? PLACES.night, sky = hour === undefined ? p.sky : skyAt(hour), s = SKY[sky], dark = sky === "night" || sky === "dusk";
  const [nl, ny] = at(-1.12, 0.5), [nr] = at(1.12, 0.5);
  return <svg aria-hidden="true" viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 block h-full w-full">
    <defs>
      <linearGradient id={`s${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={s.top} /><stop offset=".62" stopColor={s.mid} /><stop offset="1" stopColor={s.low} /></linearGradient>
      <radialGradient id={`g${id}`}><stop offset="0" stopColor="#fff3c4" stopOpacity=".9" /><stop offset="1" stopColor="#fff3c4" stopOpacity="0" /></radialGradient>
      <linearGradient id={`b${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff6d0" stopOpacity=".42" /><stop offset="1" stopColor="#fff6d0" stopOpacity="0" /></linearGradient>
    </defs>
    <rect width="400" height="190" fill={`url(#s${id})`} />
    {sky === "night" ? <>{[[30, 26], [84, 58], [128, 18], [188, 44], [236, 20], [292, 52], [344, 24], [372, 70], [58, 92], [262, 82]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="1.4" fill="#fff" opacity=".8" />)}<circle cx="312" cy="66" r="20" fill="#f6efd9" /><circle cx="304" cy="60" r="18" fill={s.top} opacity=".94" /></>
      : <><circle cx={sky === "day" ? 300 : 210} cy={sky === "day" ? 58 : 150} r={sky === "day" ? 60 : 110} fill={`url(#g${id})`} /><circle cx={sky === "day" ? 300 : 210} cy={sky === "day" ? 58 : 150} r={sky === "day" ? 24 : 40} fill={sky === "day" ? "#fff3c4" : "#ffdf8a"} /></>}
    {sky === "day" && <g fill="#fff" opacity=".75"><path d="M52 74a14 14 0 0 1 26-6 11 11 0 0 1 20 6 8 8 0 0 1 0 14H54a7 7 0 0 1-2-14Z" /><path d="M196 44a10 10 0 0 1 19-4 8 8 0 0 1 14 4 6 6 0 0 1 0 10h-31a5 5 0 0 1-2-10Z" /></g>}
    <g fill={s.far} opacity=".75">{TOWERS.map(([x, h, w]) => <rect key={x} x={x - 14} y={176 - h * 0.92} width={w + 6} height={h} />)}</g>
    <g fill={s.near}>{TOWERS.map(([x, h, w], i) => <rect key={x} x={x} y={180 - h * 0.62} width={w} height={h * 0.62 + 4} rx={i % 3 ? 0 : 2} />)}</g>
    {dark && <g fill="#ffd98a">{TOWERS.flatMap(([x, h, w], i) => Array.from({ length: Math.floor((h * 0.62) / 10) }, (_, r) => [x + 5 + ((r * 7 + i * 5) % (w - 10)), 186 - h * 0.62 + r * 9] as const)).map(([x, y], i) => <rect key={i} x={x} y={y} width="3" height="3.6" opacity={i % 3 ? 0.85 : 0.35} />)}</g>}
    <rect y="176" width="400" height="224" fill={p.ground} /><rect y="176" width="400" height="224" fill="#071018" opacity={s.shade} />
    {p.trees && [[26, 1], [66, 0.7], [352, 0.8], [386, 1.1]].map(([x, k]) => <g key={x} transform={`translate(${x} 184) scale(${k})`} fill={sky === "day" ? "#24583b" : "#3a2640"}><path d="M-2 0Q2-32 0-62h4Q5-32 3 0Z" /><path d="M2-62Q-14-78-34-66-18-68 2-58 M2-62Q18-80 38-66 22-68 2-58 M2-62Q-8-88-24-88-10-78 2-60 M2-62Q12-88 28-86 14-78 2-60 M2-62Q-20-62-30-46-14-56 2-58 M2-62Q24-62 34-46 18-56 2-58" /></g>)}
    <polygon points={poly([-1, 0], [1, 0], [1, 1], [-1, 1])} fill={p.court} /><polygon points={poly([-1, 0.341], [1, 0.341], [1, 0.659], [-1, 0.659])} fill={p.kitchen} />
    <g fill="none" stroke="#fff" strokeLinejoin="round"><polygon points={poly([-1, 0], [1, 0], [1, 1], [-1, 1])} strokeWidth="3" /><polyline points={poly([-1, 0.341], [1, 0.341])} strokeWidth="1.8" /><polyline points={poly([-1, 0.659], [1, 0.659])} strokeWidth="3" /><polyline points={poly([0, 0], [0, 0.341])} strokeWidth="1.6" /><polyline points={poly([0, 0.659], [0, 1])} strokeWidth="4" /></g>
    <polygon points={`${nl},${ny} ${nr},${ny} ${nr},${ny - 24} ${nl},${ny - 24}`} fill="#0d1a13" opacity=".5" />
    <path d={Array.from({ length: 27 }, (_, i) => { const x = nl + ((nr - nl) * (i + 0.5)) / 27; return `M${x.toFixed(1)} ${ny - 24}V${ny}`; }).join("") + `M${nl} ${ny - 16}H${nr}M${nl} ${ny - 8}H${nr}`} stroke="#fff" strokeWidth=".7" opacity=".4" />
    <path d={`M${nl} ${ny - 24}H${nr}`} stroke="#fff" strokeWidth="4" /><path d={`M${nl} ${ny - 27}V${ny + 3}M${nr} ${ny - 27}V${ny + 3}`} stroke="#0d1a13" strokeWidth="4.5" strokeLinecap="round" />
    {dark && <g opacity={sky === "night" ? 0.75 : 0.38}>{[[22, 1], [378, -1]].map(([x, d]) => <path key={x} d={`M${x} 46L${x + d * 90} 330H${x + d * 260}Z`} fill={`url(#b${id})`} />)}</g>}
    {dark && [[22, 1], [378, -1]].map(([x]) => <g key={x}><path d={`M${x} 50V250`} stroke="#0b1510" strokeWidth="5" /><rect x={x - 18} y="34" width="36" height="17" rx="4" fill="#0b1510" />{[-11, 0, 11].map((o) => <circle key={o} cx={x + o} cy="42.5" r="4.4" fill="#fffbe6" />)}</g>)}
  </svg>;
}
/** A club's picture: its photo, or the court scene it picked. `local` is a photo that is not uploaded yet. */
export function Art({ cover, photo, hour, local }: { cover: string; photo?: string | null; hour?: number; local?: string }) {
  const { sb } = useContext(PlayerPhotos);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setUrl(null);
    if (sb && photo) clubPhotoUrl(sb, photo).then((u) => { if (active) setUrl(u); }).catch(() => {});
    return () => { active = false; };
  }, [sb, photo]);
  const src = local ?? url;
  return <>{!src && <Scene place={cover} hour={hour} />}{src && <img src={src} alt="" onError={() => setUrl(null)} className="absolute inset-0 h-full w-full object-cover" />}</>;
}

export const onYellow = { background: ACTION, color: ON_ACTION } as const;
/** Big scoreboard lettering for names of things, places in line and scores. */
export const Big = ({ children, size = 56, as: Tag = "span", className = "", style }: { children: ReactNode; size?: number; as?: "span" | "h1" | "h2" | "b" | "p"; className?: string; style?: CSSProperties }) =>
  <Tag className={`block text-balance font-extrabold ${className}`} style={{ fontFamily: NUM_FONT, fontSize: size, lineHeight: 0.92, letterSpacing: 0, ...style }}>{children}</Tag>;
