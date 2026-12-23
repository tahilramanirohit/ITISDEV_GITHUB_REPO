import { useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Minus, Play, Plus } from "lucide-react";
import { respondCorrection, withdrawCorrection, type CorrectionDraft } from "../../lib/api/corrections";
import { CORRECTABLE_SHOTS, describeCorrection, formatTenths, type Correction } from "../../lib/analysis/corrections";
import type { AnalysisResultV1, ShotEvent } from "../../lib/analysis/contract";
import { SHOT_INFO, courtPlayers, formatClock } from "../../lib/analysis/shotLabels";
import { ACCENT_INK, ACTION, INK, INK_2, INK_3, LINE, LINE_STRONG, ON_ACTION, SURFACE, SURFACE_2 } from "../theme";
import { Chip, Notice, cardStyle, numStyle, pressable } from "../shell/primitives";
import { BottomSheet } from "../shell/BottomSheet";
import { FlatRow, FlatTitle } from "../shell/flat";
import type { VideoControls } from "./ResultView";

const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const first = (name: string) => name.split(" ")[0] || "A player";
type Send = (draft: CorrectionDraft) => Promise<void>;

/** "Video said Drive → Drop", readable without the arrow. */
function Change({ c, owner }: { c: Correction; owner: string }) {
  const d = describeCorrection(c, owner);
  if (c.kind === "player_track" && c.original_value.track_id == null) return <span className="block text-[15px]" style={{ color: INK_2 }}>Suggested: <b style={{ color: INK }}>{d.to}</b></span>;
  return <span className="block text-[15px]" style={{ color: INK_2 }}>Video said {d.from} <span aria-hidden="true">→</span><span className="sr-only">, now</span> <b style={{ color: INK }}>{d.to}</b></span>;
}

function WatchButton({ time, onWatch }: { time: number | null; onWatch?: (t: number) => void }) {
  if (time == null || !onWatch) return null;
  return <button type="button" onClick={() => onWatch(Math.max(0, time - 1))} aria-label={`Watch at ${formatClock(time)}`}
    className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-bold ${pressable}`}
    style={{ border: `1px solid ${LINE_STRONG}`, color: INK }}><Play size={14} aria-hidden="true" />Watch</button>;
}

/** The owner's side: suggestions waiting for an answer, and the ones already used. */
export function CorrectionReview({ sb, corrections, onChanged, onWatch }: {
  sb: SupabaseClient; corrections: Correction[]; onChanged: () => Promise<unknown> | void; onWatch?: (time: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const waiting = corrections.filter((c) => c.status === "proposed");
  // Picking yourself is changed with "This is me", so only other players' fixes are listed here.
  const used = corrections.filter((c) => c.status === "accepted" && !c.mine);
  if (!waiting.length && !used.length) return null;
  async function answer(c: Correction, accept: boolean) {
    setBusy(true); setError("");
    try { await respondCorrection(sb, c.id, accept); await onChanged(); }
    catch (e) { setError(errorOf(e)); }
    finally { setBusy(false); }
  }
  return <section aria-label="Video corrections" className="space-y-3">
    {error && <Notice tone="error">{error}</Notice>}
    {waiting.length > 0 && <div className="rounded-[18px] p-4" style={cardStyle}>
      <h2 className="text-lg font-extrabold" style={{ color: INK }}>{waiting.length === 1 ? "1 correction to check" : `${waiting.length} corrections to check`}</h2>
      <p className="mt-0.5 text-sm" style={{ color: INK_2 }}>From people who played. Nothing changes until you accept.</p>
      <ul className="mt-2">
        {waiting.map((c) => { const d = describeCorrection(c, "You"); const who = first(c.author_name);
          return <li key={c.id} className="border-t py-3" style={{ borderColor: LINE }}>
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0"><b className="block text-base" style={{ color: INK }}>{d.title}</b><Change c={c} owner="You" />
                <span className="block text-sm" style={{ color: INK_3 }}>From {who}</span></p>
              <WatchButton time={d.time} onWatch={onWatch} />
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button type="button" disabled={busy} onClick={() => void answer(c, false)} aria-label={`Keep the video's result: ${d.title}`}
                className={`min-h-[48px] rounded-full px-3 text-[15px] font-bold ${pressable}`} style={{ border: `1px solid ${LINE_STRONG}`, color: INK }}>Keep video's</button>
              <button type="button" disabled={busy} onClick={() => void answer(c, true)} aria-label={`Use ${who}'s correction: ${d.title}`}
                className={`min-h-[48px] truncate rounded-full px-3 text-[15px] font-extrabold ${pressable}`} style={{ background: ACTION, color: ON_ACTION }}>Use {who}'s</button>
            </div>
          </li>; })}
      </ul>
    </div>}
    {used.length > 0 && <details className="rounded-[18px] px-4" style={cardStyle}>
      <summary className="flex min-h-[52px] cursor-pointer items-center text-[15px] font-bold" style={{ color: INK }}>{used.length === 1 ? "1 correction used" : `${used.length} corrections used`}</summary>
      <ul>{used.map((c) => { const d = describeCorrection(c, "You");
        return <li key={c.id} className="flex items-center justify-between gap-3 border-t py-2.5" style={{ borderColor: LINE }}>
          <p className="min-w-0"><b className="block text-[15px]" style={{ color: INK }}>{d.title}</b><Change c={c} owner="You" /></p>
          <button type="button" disabled={busy} onClick={() => void answer(c, false)} aria-label={`Undo: ${d.title}`}
            className={`min-h-[44px] shrink-0 rounded-full px-3 text-sm font-bold ${pressable}`} style={{ color: ACCENT_INK }}>Undo</button>
        </li>; })}</ul>
    </details>}
  </section>;
}

/** "What was this shot?": pick the right name, or say it was not a shot. */
export function ShotFixSheet({ shot, owner, onSend, onClose }: { shot: ShotEvent; owner: string; onSend: Send; onClose: () => void }) {
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send(close: () => void) {
    if (!pick) return;
    setBusy(true); setError("");
    try {
      await onSend({ kind: "shot_label", target: { time_seconds: shot.time_seconds, track_id: shot.hitter_track_id ?? null },
        corrected: pick === "none" ? { not_a_shot: true } : { shot_type: pick } });
      close();
    } catch (e) { setError(errorOf(e)); setBusy(false); }
  }
  return <BottomSheet label="Fix this shot" onClose={onClose} canClose={!busy}>{(close) => <>
    <h2 className="text-2xl font-extrabold" style={{ color: INK }}>What was this shot?</h2>
    <p className="mt-1 text-base" style={{ color: INK_2 }}>The video says {SHOT_INFO[shot.shot_type].name} at {formatClock(shot.time_seconds)}.</p>
    <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Shot type">
      {CORRECTABLE_SHOTS.filter((t) => t !== shot.shot_type).map((t) => <Chip key={t} selected={pick === t} onClick={() => setPick(t)}>{SHOT_INFO[t].name}</Chip>)}
      <Chip selected={pick === "none"} onClick={() => setPick("none")}>Not a shot</Chip>
    </div>
    {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
    <SendButton busy={busy} disabled={!pick} owner={owner} onClick={() => void send(close)} />
  </>}</BottomSheet>;
}

function SendButton({ busy, disabled, owner, onClick }: { busy: boolean; disabled: boolean; owner: string; onClick: () => void }) {
  return <>
    <button type="button" disabled={busy || disabled} onClick={onClick} className={`mt-5 min-h-[52px] w-full rounded-full text-base font-extrabold ${pressable}`}
      style={{ background: ACTION, color: ON_ACTION }}>{busy ? "Sending…" : `Suggest to ${owner}`}</button>
    <p className="mt-2 text-center text-sm" style={{ color: INK_2 }}>It counts once {owner} accepts it.</p>
  </>;
}

function PlayerFixSheet({ result, owner, current, onSend, onClose }: {
  result: AnalysisResultV1; owner: string; current: number | null; onSend: Send; onClose: () => void;
}) {
  const [pick, setPick] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send(close: () => void) {
    if (pick == null) return;
    setBusy(true); setError("");
    try { await onSend({ kind: "player_track", target: {}, corrected: { track_id: pick } }); close(); }
    catch (e) { setError(errorOf(e)); setBusy(false); }
  }
  return <BottomSheet label={`Which player is ${owner}?`} onClose={onClose} canClose={!busy}>{(close) => <>
    <h2 className="text-2xl font-extrabold" style={{ color: INK }}>Which player is {owner}?</h2>
    <div className="mt-4 grid grid-cols-2 gap-2.5" role="group" aria-label="Players found in the video">
      {courtPlayers(result).map((p) => <button key={p.player_id} type="button" aria-pressed={pick === p.player_id} disabled={p.player_id === current}
        onClick={() => setPick(p.player_id)} className={`rounded-[16px] p-2 text-center ${pressable}`}
        style={{ background: SURFACE_2, color: INK, boxShadow: `inset 0 0 0 ${pick === p.player_id ? 3 : 1}px ${pick === p.player_id ? ACTION : LINE}` }}>
        {p.thumbnail && <img src={p.thumbnail} alt="" className="h-20 w-full rounded-[10px] object-contain" />}
        <b className="mt-1.5 block text-[15px]">Player {p.player_id}</b>
        {p.player_id === current && <span className="block text-sm">Picked now</span>}
      </button>)}
    </div>
    {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
    <SendButton busy={busy} disabled={pick == null} owner={owner} onClick={() => void send(close)} />
  </>}</BottomSheet>;
}

type Rally = { rally_index: number; start_s: number; end_s: number };

function RallyFixSheet({ rallies, owner, videoTime, onSend, onClose }: {
  rallies: Rally[]; owner: string; /** Where the video is paused now. */ videoTime: number | null; onSend: Send; onClose: () => void;
}) {
  const at = videoTime == null ? -1 : rallies.findIndex((r, i) => videoTime >= r.start_s && videoTime < (rallies[i + 1]?.start_s ?? Infinity));
  const [index, setIndex] = useState(Math.max(0, at));
  const [end, setEnd] = useState(rallies[Math.max(0, at)].end_s);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rally = rallies[index];
  const limit = rallies[index + 1]?.start_s ?? 36000;
  const clamp = (t: number) => Math.round(Math.min(limit, Math.max(rally.start_s + 0.1, t)) * 100) / 100;
  const inRally = videoTime != null && videoTime > rally.start_s && videoTime <= limit;
  async function send(close: () => void) {
    setBusy(true); setError("");
    try { await onSend({ kind: "rally_boundary", target: { rally_index: rally.rally_index }, corrected: { end_s: end } }); close(); }
    catch (e) { setError(errorOf(e)); setBusy(false); }
  }
  const step = (by: number, label: string, icon: ReactNode) => <button type="button" aria-label={label} onClick={() => setEnd(clamp(end + by))}
    className={`grid h-14 w-14 place-items-center rounded-full ${pressable}`} style={{ background: SURFACE, border: `1px solid ${LINE_STRONG}`, color: INK }}>{icon}</button>;
  return <BottomSheet label="Fix a rally" onClose={onClose} canClose={!busy}>{(close) => <>
    <h2 className="text-2xl font-extrabold" style={{ color: INK }}>When did the rally end?</h2>
    <div className="-mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Rally">
      {rallies.map((r, i) => <Chip key={r.rally_index} selected={i === index} className="shrink-0" onClick={() => { setIndex(i); setEnd(r.end_s); }}>Rally {r.rally_index + 1}</Chip>)}
    </div>
    <div className="mt-4 flex items-center justify-between gap-3 rounded-[20px] p-4" style={{ background: SURFACE_2 }}>
      {step(-0.5, "Half a second earlier", <Minus size={20} aria-hidden="true" />)}
      <p className="text-center" aria-live="polite"><span className="block text-[44px] leading-none" style={{ ...numStyle, color: INK }}>{formatTenths(end)}</span>
        <span className="mt-1 block text-sm" style={{ color: INK_2 }}>Video said {formatTenths(rally.end_s)}</span></p>
      {step(0.5, "Half a second later", <Plus size={20} aria-hidden="true" />)}
    </div>
    {inRally && <button type="button" onClick={() => setEnd(clamp(videoTime!))} className={`mt-2 min-h-[44px] w-full rounded-full text-[15px] font-bold ${pressable}`}
      style={{ color: ACCENT_INK }}>Use where the video is paused ({formatTenths(videoTime!)})</button>}
    {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
    <SendButton busy={busy} disabled={end === rally.end_s} owner={owner} onClick={() => void send(close)} />
  </>}</BottomSheet>;
}

/** For someone who played: fix who the owner is or where a rally ended, and see what they already suggested. */
export function SuggestFixes({ sb, result, corrections, owner, ownerTrack, controls, onSend, onChanged }: {
  sb: SupabaseClient; /** The video result with accepted corrections on it. */ result: AnalysisResultV1; corrections: Correction[]; owner: string;
  ownerTrack: number | null; controls: VideoControls; onSend: Send; onChanged: () => Promise<unknown> | void;
}) {
  const [open, setOpen] = useState<"player" | "rally" | null>(null);
  const [error, setError] = useState("");
  const rallies = result.metrics.rally_segmentation.value?.rallies ?? [];
  const mine = corrections.filter((c) => c.mine);
  const hasShots = !!result.metrics.shot_classification.value?.shots.length;
  const status = { proposed: `Waiting for ${owner}`, accepted: "Accepted", dismissed: "Kept the video's" };
  async function withdraw(id: string) {
    setError("");
    try { await withdrawCorrection(sb, id); await onChanged(); } catch (e) { setError(errorOf(e)); }
  }
  return <section aria-label="Fix the video">
    <FlatTitle>Did the video get it wrong?</FlatTitle>
    {hasShots && <p className="pb-3 text-[15px]" style={{ color: INK_2 }}>To fix a shot, tap it in the Shots list above.</p>}
    {courtPlayers(result).length > 1 && <FlatRow title={`Which player is ${owner}?`} detail={ownerTrack == null ? "Not picked yet" : `Picked now: Player ${ownerTrack}`} onClick={() => setOpen("player")} />}
    {rallies.length > 0 && <FlatRow title="When a rally ended" detail={`${rallies.length} ${rallies.length === 1 ? "rally" : "rallies"} found`} onClick={() => { controls.video?.pause(); setOpen("rally"); }} />}
    {error && <Notice tone="error">{error}</Notice>}
    {mine.length > 0 && <>
      <h3 className="pb-2 pt-5 text-base font-extrabold" style={{ color: INK }}>What you suggested</h3>
      <ul aria-label="Your suggestions">{mine.map((c) => { const d = describeCorrection(c, owner);
        return <li key={c.id} className="flex items-center justify-between gap-3 border-t py-2.5" style={{ borderColor: LINE }}>
          <p className="min-w-0"><b className="block text-[15px]" style={{ color: INK }}>{d.title}</b><Change c={c} owner={owner} />
            <span className="block text-sm" style={{ color: INK_3 }}>{status[c.status]}</span></p>
          {c.status === "proposed" && <button type="button" onClick={() => void withdraw(c.id)} aria-label={`Take back: ${d.title}`}
            className={`min-h-[44px] shrink-0 rounded-full px-3 text-sm font-bold ${pressable}`} style={{ color: ACCENT_INK }}>Take back</button>}
        </li>; })}</ul>
    </>}
    {open === "player" && <PlayerFixSheet result={result} owner={owner} current={ownerTrack} onSend={onSend} onClose={() => setOpen(null)} />}
    {open === "rally" && <RallyFixSheet rallies={rallies} owner={owner} videoTime={controls.video?.currentTime || null} onSend={onSend} onClose={() => setOpen(null)} />}
  </section>;
}
