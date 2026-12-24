// Small pieces used by the club and play day screens.
import { useCallback, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { communityErrorText } from "../../lib/api/community";
import type { GameFormat, Track } from "../../lib/community/queue";
import { ACCENT_INK, DANGER, INK_2, LINE_STRONG } from "../theme";
import { pressable } from "../shell/primitives";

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
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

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

/** A medium outlined button for rows and cards. */
export function SmallButton({ children, onClick, disabled, label }: { children: ReactNode; onClick: () => void; disabled?: boolean; label?: string }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label}
    className={`inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full px-4 text-sm font-bold ${pressable}`} style={{ border: `1px solid ${LINE_STRONG}` }}>{children}</button>;
}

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
