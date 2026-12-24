// Small pieces used by the club and play day screens.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { communityErrorText, type DayCompetition } from "../../lib/api/community";
import type { GameFormat, QueueGame, Track } from "../../lib/community/queue";
import { ACCENT_INK, ACTION, ACTION_EDGE, DANGER, INK_2, LINE_STRONG, ON_ACTION } from "../theme";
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
  return c?.kind === "round_robin" ? `${c.name}, round ${g.round_no}` : c ? `Leveling game, ${g.play_format}` : kindText(g);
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
