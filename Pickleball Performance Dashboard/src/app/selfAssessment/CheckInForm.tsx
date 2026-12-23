import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ChevronDown, Frown, Meh, Minus, Plus, Smile } from "lucide-react";
import { friendlyDbError, saveCheckIn, type SelfAssessment } from "../../lib/api/selfAssessment";
import { updateMatchResult } from "../../lib/api/sessions";
import { saveRecovery, type Capture } from "../../lib/api/capture";
import { sessionKind, type MatchResult, type SessionRow } from "../../lib/api/types";
import { SELF_SKILLS, skillInfo, type ErrorLevel, type SelfSkill } from "../../lib/coaching/selfAssessment";
import { parseGameScore } from "../../lib/coaching/scoreParse";
import { ACCENT_INK, ACCENT_SOFT, ACTION, ACTION_SOFT, BORDER, INK, WHITE, WHITE_DIM, WHITE_SUB } from "../theme";
import { Chip, Notice, PrimaryButton, fieldStyle, labelClass, labelStyle, numStyle, pressable } from "../shell/primitives";

export const MAX_TROUBLE = 3;

function AutoTag() {
  return <span className="pp-tag inline-flex rounded-full px-2 py-1 text-xs font-extrabold" style={{ background: ACCENT_SOFT, color: ACCENT_INK }}>AUTO</span>;
}

function Stepper({ label, value, onChange, max, auto = false, min = 1 }: { label: string; value: number | null; onChange: (v: number | null) => void; max: number; auto?: boolean; min?: number }) {
  const button = `flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-30 ${pressable}`;
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-base font-semibold" style={{ color: INK }}>{label} {auto && <AutoTag />}</span>
      <span className="flex items-center gap-3">
        <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value == null} onClick={() => onChange(value != null && value > min ? value - 1 : null)}
          className={button} style={{ border: `1px solid ${BORDER}` }}><Minus size={16} /></button>
        <span style={numStyle} className="w-6 text-center text-2xl font-bold" aria-live="polite">{value ?? "–"}</span>
        <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={(value ?? 0) >= max} onClick={() => onChange((value ?? 0) + 1)}
          className={button} style={{ border: `1px solid ${BORDER}` }}><Plus size={16} /></button>
      </span>
    </div>
  );
}

/** 1 to 5 as one row of buttons, with what each end means. Tapping the chosen one clears it. */
function Scale({ label, low, high, value, onChange }: { label: string; low: string; high: string; value: number | null; onChange: (v: number | null) => void }) {
  return <div>
    <p className={labelClass} style={labelStyle}>{label}</p>
    <div role="group" aria-label={label} className="grid grid-cols-5 gap-2">
      {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-pressed={value === n} aria-label={`${n}${n === 1 ? `, ${low}` : n === 5 ? `, ${high}` : ""}`}
        onClick={() => onChange(value === n ? null : n)} className={`min-h-[48px] rounded-[14px] text-xl ${pressable}`}
        style={{ ...numStyle, color: INK, background: value === n ? ACTION_SOFT : WHITE, border: `1.5px solid ${value === n ? ACTION : BORDER}` }}>{n}</button>)}
    </div>
    <p className="mt-1 flex justify-between text-sm" style={{ color: WHITE_SUB }}><span>{low}</span><span>{high}</span></p>
  </div>;
}

/**
 * The quick check-in after a game: errors, trouble spots, effort and soreness. It asks what
 * happened and never asks for a skill score. Everything is optional.
 */
export function CheckInForm({ sb, session, saved, capture, onSaved, onCancel }: {
  sb: SupabaseClient; session: SessionRow; saved: SelfAssessment | null; capture: Capture | null;
  onSaved: (row: SelfAssessment, warning: string | null) => void; onCancel: () => void;
}) {
  const solo = sessionKind(session) === "solo";
  const [errors, setErrors] = useState<ErrorLevel | null>(saved?.unforced_errors ?? null);
  const [trouble, setTrouble] = useState<SelfSkill[]>(saved?.trouble_skills ?? []);
  const [note, setNote] = useState(saved?.biggest_struggle ?? "");
  const [effort, setEffort] = useState<number | null>(capture?.recovery?.exertion ?? null);
  const [soreness, setSoreness] = useState<number | null>(capture?.recovery?.soreness ?? null);
  const [score, setScore] = useState(session.match_score ?? "");
  // Filled in from the score until the player changes them.
  const [picked, setPicked] = useState<{ result?: MatchResult | null; played?: number | null; won?: number | null }>({
    ...(session.match_result ? { result: session.match_result } : {}),
    ...(saved?.games_played != null ? { played: saved.games_played, won: saved.games_won } : {}),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parsed = parseGameScore(score);
  const result = picked.result !== undefined ? picked.result : parsed?.match_result ?? null;
  const played = picked.played !== undefined ? picked.played : parsed?.games_played ?? null;
  const wonRaw = picked.won !== undefined ? picked.won : parsed?.games_won ?? null;
  const won = played == null ? null : Math.min(wonRaw ?? 0, played);

  async function save() {
    if (!errors && !trouble.length && !note.trim() && effort == null && soreness == null) return setError("Answer at least one question, or skip it for now.");
    setBusy(true);
    setError("");
    try {
      const { row, troubleSaved } = await saveCheckIn(sb, session.id, {
        unforced_errors: errors, trouble_skills: trouble, biggest_struggle: note.trim() || null,
        games_played: solo ? null : played, games_won: solo ? null : won,
      });
      const nextScore = score.trim() || null;
      if (!solo && (result !== (session.match_result ?? null) || nextScore !== (session.match_score ?? null))) {
        await updateMatchResult(sb, session.id, { match_result: result, match_score: nextScore });
      }
      const before = capture?.recovery;
      if (capture && (effort !== (before?.exertion ?? null) || soreness !== (before?.soreness ?? null))) {
        await saveRecovery(sb, capture.participantId, { exertion: effort, soreness, cooldown_done: before?.cooldown_done ?? null });
      }
      onSaved(row, troubleSaved ? null : "Saved, except your trouble spots. They need database update 18.");
    } catch (e) {
      setError(friendlyDbError(e instanceof Error ? e.message : String(e)));
      setBusy(false);
    }
  }

  return (
    <section aria-label="Quick check-in" className="space-y-6 lg:max-w-xl">
      <div>
        <h2 className="text-[26px] font-extrabold leading-tight tracking-[-0.02em]" style={{ color: INK }}>How did it go?</h2>
        <p className="mt-1 text-[15px]" style={{ color: WHITE_DIM }}>A few taps. Skip anything you like.</p>
      </div>

      <div>
        <p className={labelClass} style={labelStyle}>Unforced errors</p>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Unforced errors">
          {(["few", "some", "many"] as ErrorLevel[]).map((level) => {
            const on = errors === level;
            const Icon = level === "few" ? Smile : level === "some" ? Meh : Frown;
            return <button key={level} type="button" aria-pressed={on} onClick={() => setErrors(on ? null : level)}
              className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-[16px] text-sm font-bold ${pressable}`}
              style={{ background: on ? ACTION_SOFT : WHITE, border: `1.5px solid ${on ? ACTION : BORDER}`, color: INK }}>
              <Icon size={22} aria-hidden="true" style={{ color: WHITE_DIM }} />{level[0].toUpperCase() + level.slice(1)}</button>;
          })}
        </div>
      </div>

      <div>
        <p className={`${labelClass} flex justify-between gap-2`} style={labelStyle}>What gave you trouble?
          <span style={{ color: WHITE_SUB }}>{trouble.length ? `${trouble.length} of ${MAX_TROUBLE}` : `up to ${MAX_TROUBLE}`}</span></p>
        <div role="group" aria-label="What gave you trouble?" className="flex flex-wrap gap-2">
          {SELF_SKILLS.map((skill) => <Chip key={skill} selected={trouble.includes(skill)}
            onClick={() => setTrouble((t) => t.includes(skill) ? t.filter((s) => s !== skill) : t.length < MAX_TROUBLE ? [...t, skill] : t)}>
            {skillInfo(skill, session.play_format).label}</Chip>)}
        </div>
        <label className="sr-only" htmlFor="struggle">Anything else that gave you trouble</label>
        <textarea id="struggle" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Anything else? e.g. my dinks kept popping up" className="mt-3 w-full rounded-[14px] px-4 py-3 text-base" style={fieldStyle} />
      </div>

      <Scale label="Effort" low="Easy" high="All out" value={effort} onChange={setEffort} />
      <Scale label="Soreness now" low="None" high="Very sore" value={soreness} onChange={setSoreness} />

      {!solo && <details className="group border-y" style={{ borderColor: BORDER }} open={!session.match_result && !session.match_score}>
        <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 text-base font-bold [&::-webkit-details-marker]:hidden" style={{ color: INK }}>
          Score and games
          <ChevronDown size={20} aria-hidden="true" className="shrink-0 transition-transform duration-200 ease-out group-open:rotate-180 motion-reduce:transition-none" /></summary>
        <div className="space-y-4 pb-4">
          <div><label className={labelClass} style={labelStyle} htmlFor="match-score">Score by game</label>
            <input id="match-score" maxLength={40} value={score} placeholder="11-7, 9-11, 11-5" onChange={(e) => setScore(e.target.value)}
              className="w-full rounded-[14px] px-4 py-3 text-base" style={fieldStyle} /></div>
          <div><p className={`${labelClass} flex items-center justify-between`} style={labelStyle}>Result {picked.result === undefined && parsed?.match_result && <AutoTag />}</p>
            <div className="flex gap-2" role="group" aria-label="Result">{(["win", "loss"] as MatchResult[]).map((r) => <Chip key={r} selected={result === r}
              onClick={() => setPicked((p) => ({ ...p, result: result === r ? null : r }))}>{r === "win" ? "Won" : "Lost"}</Chip>)}</div></div>
          <Stepper label="Games played" value={played} max={50} auto={picked.played === undefined && !!parsed} onChange={(v) => setPicked((p) => ({ ...p, played: v }))} />
          {played != null && <Stepper label="Games won" value={won} max={played} min={0} auto={picked.won === undefined && !!parsed} onChange={(v) => setPicked((p) => ({ ...p, won: v ?? 0 }))} />}
        </div>
      </details>}

      {error && <Notice tone="error">{error}</Notice>}
      <div className="space-y-1">
        <PrimaryButton type="button" className="w-full" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save check-in"}</PrimaryButton>
        <button type="button" onClick={onCancel} className={`min-h-[48px] w-full text-base font-bold ${pressable}`} style={{ color: ACCENT_INK }}>{saved ? "Cancel" : "Skip for now"}</button>
      </div>
    </section>
  );
}
