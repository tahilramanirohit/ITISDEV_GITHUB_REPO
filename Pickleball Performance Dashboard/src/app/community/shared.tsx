// Small pieces used by the club, event and queue screens.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, X } from "lucide-react";
import { communityErrorText, type DayCompetition } from "../../lib/api/community";
import type { GameFormat, QueueGame, Track } from "../../lib/community/queue";
import { ACCENT_INK, ACTION, ACTION_EDGE, CREAM, DANGER, INK_2, LINE_STRONG, ON_ACTION, ON_CREAM } from "../theme";
import { pressable } from "../shell/primitives";
import { announceBuddyChange } from "../buddy/useBuddyBadge";

/** "Today, 6:00 PM", "Tomorrow, 6:00 PM" or "Sat, Jan 3, 6:00 PM". */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return `${day}, ${time}`;
}

export const kindText = (x: { track: Track; play_format: GameFormat }) =>
  `${x.track === "practice" ? "Practice" : "Competition"} ${x.play_format}`;
export const formatText = (f: GameFormat) => (f === "singles" ? "Singles" : "Doubles");
/** What a game on court is part of: "December round robin, round 3", "Leveling game, doubles" or "Practice singles". */
export function gameText(g: QueueGame, competitions: readonly Pick<DayCompetition, "id" | "kind" | "name">[] = []): string {
  const c = competitions.find((x) => x.id === g.competition_id);
  return c && c.kind !== "leveling" ? `${c.name}, round ${g.round_no}` : c ? `Leveling game, ${g.play_format}` : kindText(g);
}
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const REFRESH_MS = 6_000;
/** Loads something and keeps it up to date while the screen is open. */
export function useLive<T>(get: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const load = useCallback(async () => {
    const run = ++latest.current;
    try {
      const next = await get();
      // A slower, older answer never replaces a newer one.
      if (run === latest.current) { setData(next); setError(""); }
    } catch (e) {
      if (run === latest.current) setError(communityErrorText(e instanceof Error ? e.message : String(e)));
    }
  }, [get]);
  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { latest.current++; window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [load]);
  return { data, error, load };
}

/** Buzzes the phone and updates the number on the tab when the player's court is ready. */
export function useCourtAlert(called: boolean) {
  useEffect(() => {
    announceBuddyChange();
    if (called) try { navigator.vibrate?.([120, 60, 120]); } catch { /* not supported */ }
  }, [called]);
}

/** Runs one change at a time, then reloads. Keeps the error to show beside the buttons. */
export function useAct(reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const act = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError("");
    try { await fn(); await reload(); return true; }
    catch (e) { setError(communityErrorText(e instanceof Error ? e.message : String(e))); await reload(); return false; }
    finally { setBusy(false); }
  }, [reload]);
  return { busy, error, act, clear: useCallback(() => setError(""), []) };
}

type Said = { text: string; undo?: () => Promise<unknown>; bad?: boolean; n: number };
/**
 * Runs one change at a time and says what happened in a short message at the top. With `undo`, one
 * tap takes it back. Put `toast` somewhere in the page; it also shows what went wrong.
 */
export function useDo(reload: () => Promise<void>) {
  const { busy, error, act, clear } = useAct(reload);
  const [said, setSaid] = useState<Said | null>(null);
  const n = useRef(0);
  const run = useCallback(async (fn: () => Promise<unknown>, text?: string, undo?: () => Promise<unknown>) => {
    setSaid(null); // an older Undo would act on something that has changed since
    const ok = await act(fn);
    if (ok) { announceBuddyChange(); if (text) setSaid({ text, undo, n: ++n.current }); }
    return ok;
  }, [act]);
  const say = useCallback((text: string) => setSaid({ text, n: ++n.current }), []);
  useEffect(() => {
    if (!said) return;
    const t = window.setTimeout(() => setSaid(null), said.undo ? 7000 : 3500);
    return () => window.clearTimeout(t);
  }, [said]);
  const shown: Said | null = error ? { text: error, bad: true, n: -1 } : said;
  const small = `min-h-[44px] shrink-0 rounded-[14px] px-3 font-extrabold ${pressable}`;
  const toast = createPortal(<div aria-live="polite" className="pointer-events-none fixed inset-x-0 z-[80] flex justify-center px-4" style={{ top: "calc(env(safe-area-inset-top, 0px) + 72px)", fontFamily: "var(--font-body)" }}>
    {shown && <div key={shown.n} role={shown.bad ? "alert" : undefined} className="toast-in pointer-events-auto flex min-h-[52px] max-w-md items-center gap-3 rounded-[18px] py-1 pl-4 pr-2 text-[15px] font-semibold" style={{ background: CREAM, color: ON_CREAM, boxShadow: "0 10px 30px rgb(0 0 0/.35)" }}>
      {!shown.bad && <Check size={18} strokeWidth={3} aria-hidden="true" className="shrink-0" />}<span className="py-2 pr-2">{shown.text}</span>
      {shown.undo && <button type="button" disabled={busy} className={`${small} underline underline-offset-4`} onClick={() => void run(shown.undo!)}>Undo</button>}
      {shown.bad && <button type="button" aria-label="Dismiss" className={small} onClick={clear}><X size={18} strokeWidth={3} aria-hidden="true" /></button>}
    </div>}</div>, document.body);
  return { busy, act: run, say, toast };
}
export type Do = ReturnType<typeof useDo>["act"];

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} className="-ml-1 inline-flex min-h-[44px] items-center gap-1 px-1 text-[15px] font-semibold" style={{ color: ACCENT_INK }}>
    <ArrowLeft size={18} aria-hidden="true" /> {children}</a>;
}

/** A quiet text action. */
export function TextButton({ children, onClick, disabled, danger = false, label }: { children: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean; label?: string }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label}
    className={`-ml-2 inline-flex min-h-[44px] items-center px-2 text-[15px] font-bold ${pressable}`} style={{ color: danger ? DANGER : ACCENT_INK }}>{children}</button>;
}

/** A round button with an icon, for a small action beside a row. */
export function IconButton({ children, onClick, disabled, label }: { children: ReactNode; onClick: () => void; disabled?: boolean; label: string }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label} className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${pressable}`} style={{ color: INK_2 }}>{children}</button>;
}

/** A medium outlined button for rows and cards. */
export function SmallButton({ children, onClick, disabled, label }: { children: ReactNode; onClick: () => void; disabled?: boolean; label?: string }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label}
    className={`inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full px-4 text-sm font-bold ${pressable}`} style={{ border: `1px solid ${LINE_STRONG}` }}>{children}</button>;
}

/** The main action when it opens another page. */
export const LinkButton = ({ href, children }: { href: string; children: ReactNode }) => <a href={href}
  className={`flex min-h-[52px] items-center justify-center rounded-full px-6 text-base font-extrabold ${pressable}`} style={{ background: ACTION, color: ON_ACTION, border: `1px solid ${ACTION_EDGE}` }}>{children}</a>;

/** Minus, number, plus: easier to tap than a small number field. */
export function Stepper({ label, value, min, max, onChange, disabled }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void; disabled?: boolean }) {
  const button = (text: string, name: string, to: number) => <button type="button" aria-label={name} disabled={disabled || to < min || to > max} onClick={() => onChange(to)}
    className={`grid h-11 w-11 place-items-center rounded-full text-xl font-bold ${pressable}`} style={{ border: `1px solid ${LINE_STRONG}` }}>{text}</button>;
  return <div className="flex items-center justify-between gap-3" role="group" aria-label={label}>
    <span className="text-base font-bold">{label}</span>
    <span className="flex items-center gap-2">{button("−", `Fewer ${label.toLowerCase()}`, value - 1)}
      <output className="min-w-8 text-center text-xl font-extrabold tabular-nums">{value}</output>
      {button("+", `More ${label.toLowerCase()}`, value + 1)}</span>
  </div>;
}

export const Quiet = ({ children }: { children: ReactNode }) => <p className="text-[15px] leading-relaxed" style={{ color: INK_2 }}>{children}</p>;
