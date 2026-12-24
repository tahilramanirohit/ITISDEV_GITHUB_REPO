import { useEffect, useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  callGame, callOffGame, listClubMembers, moveInQueue, reportScore, setPlayDay, setQueueEntry, setQueuemaster, startGame, swapPlayer,
  type ClubMember, type PlayDay,
} from "../../lib/api/community";
import { LEVEL_LABELS } from "../../lib/api/buddy";
import { freeCourts, names, sameKind, suggestGame, type Lineup, type QueueEntry, type QueueGame } from "../../lib/community/queue";
import { ACTION, INK, INK_2, ON_ACTION } from "../theme";
import { Card, Chip, Notice, PrimaryButton, fieldStyle, labelClass, labelStyle } from "../shell/primitives";
import { FlatTitle, Statement, flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { Quiet, SmallButton, Stepper, TextButton, count, gameText, kindText, useAct } from "./shared";
import { CompetitionRow, CompetitionsSection } from "./CompetitionsSection";
import { ScoreForm } from "./ScoreForm";

type Sheet = { kind: "entry"; id: string } | { kind: "swapNext"; out: string } | { kind: "game"; id: string } | { kind: "swapLive"; id: string; out: string } | null;
type Ids = { a: string[]; b: string[] };

/** The changed line-up while everyone in it is still waiting for the same kind of game; otherwise null. */
export function applyDraft(draft: Ids | null, queue: readonly QueueEntry[]): Lineup | null {
  if (!draft) return null;
  const find = (ids: string[]) => ids.map((id) => queue.find((q) => q.player_id === id && q.status === "waiting"));
  const a = find(draft.a), b = find(draft.b);
  const all = [...a, ...b];
  if (!all.every((q) => q && sameKind(q, all[0]!))) return null;
  return { track: all[0]!.track, play_format: all[0]!.play_format, a: a as QueueEntry[], b: b as QueueEntry[] };
}

/** Puts `into` where `out` is. If both are already in the game, they trade places. */
export function swapIn(ids: Ids, out: string, into: string): Ids {
  const swap = (list: string[]) => list.map((id) => (id === out ? into : id === into ? out : id));
  return { a: swap(ids.a), b: swap(ids.b) };
}

/** For the organizer and the queuemaster: call the next game, change it, and look after the line and the courts. */
export function RunPanel({ sb, day, userId, reload }: { sb: SupabaseClient; day: PlayDay; userId: string; reload: () => Promise<void> }) {
  const { busy, error, act, clear } = useAct(reload);
  const [skip, setSkip] = useState(0);
  const [draft, setDraft] = useState<Ids | null>(null);
  const [court, setCourt] = useState<number | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const queuemaster = day.queuemaster_id === userId;
  const free = freeCourts(day.court_count, day.games);
  const chosen = court !== null && free.includes(court) ? court : free[0];
  const next = applyDraft(draft, day.queue) ?? suggestGame(day.queue, day.games, skip) ?? suggestGame(day.queue, day.games);
  const live = day.games.filter((g) => g.status === "called" || g.status === "playing");
  const leveling = day.competitions?.some((c) => c.kind === "leveling" && c.status === "live");
  const playing = (day.competitions ?? []).filter((c) => c.kind === "round_robin" && c.status === "live");
  const reported = day.games.filter((g) => g.status === "reported");
  const inNext = next ? [...next.a, ...next.b] : [];
  const show = (s: Sheet) => { clear(); setSheet(s); };

  async function call() {
    if (!next || !chosen) return;
    if (await act(() => callGame(sb, day.id, chosen, next.a.map((p) => p.player_id), next.b.map((p) => p.player_id)))) { setDraft(null); setSkip(0); setCourt(null); }
  }
  const change = (out: string, into: string) => { if (next) setDraft(swapIn({ a: next.a.map((p) => p.player_id), b: next.b.map((p) => p.player_id) }, out, into)); };

  if (day.status === "closed") return <div className="space-y-6"><Statement as="h1">This play day is finished</Statement>
    {error && <Notice tone="error">{error}</Notice>}
    <Courts live={live} onEdit={(id) => show({ kind: "game", id })} /><Scores games={reported} onEdit={(id) => show({ kind: "game", id })} />{sheetView()}</div>;
  if (day.status === "planned") return <div className="space-y-6">
    <div className="space-y-2"><Statement as="h1">Ready to open check-in?</Statement><Quiet>Members can join the queue once it's open.</Quiet></div>
    {error && <Notice tone="error">{error}</Notice>}
    <PrimaryButton disabled={busy} className="w-full" onClick={() => void act(() => setPlayDay(sb, day.id, { status: "open" }))}>Open check-in</PrimaryButton>
    <CompetitionsSection sb={sb} day={day} busy={busy} act={act} />
    <DaySettings sb={sb} day={day} busy={busy} act={act} />
  </div>;

  return <div className="space-y-7">
    <div>
      <Statement as="h1">{chosen === undefined ? "All courts are busy" : `Court ${chosen} is free`}</Statement>
      <p className="mt-2 text-base" style={{ color: INK_2 }}>{count(day.queue.length, "player")} in line · {live.length} of {count(day.court_count, "court")} in use{queuemaster ? " · you are the queuemaster, not playing" : ""}</p>
    </div>
    {error && !sheet && <Notice tone="error">{error}</Notice>}

    {playing.length > 0 && <section aria-label="Round robin now"><FlatTitle>Round robin now</FlatTitle>{playing.map((c) => <CompetitionRow key={c.id} competition={c} />)}</section>}

    <Card>
      <h2 className="text-lg font-extrabold" style={{ color: INK }}>{draft && applyDraft(draft, day.queue) ? "Next game, changed by you" : "Suggested next game"}</h2>
      {next ? <>
        <Quiet>{leveling && next.track === "competition" ? `Leveling game, ${next.play_format}` : kindText(next)} · longest wait first, closest levels</Quiet>
        {(["a", "b"] as const).map((s, i) => <div key={s} className={i ? "mt-2" : "mt-3"}>
          <p className="text-sm font-bold" style={{ color: INK_2 }}>Side {i + 1}</p>
          <ul>{next[s].map((p) => <li key={p.id} className="flex min-h-[52px] items-center justify-between gap-3">
            <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{p.name}</b><span className="block text-sm" style={{ color: INK_2 }}>{LEVEL_LABELS[p.level]} · {p.games_waited ? `waited ${count(p.games_waited, "game")}` : "just joined"}</span></span>
            <SmallButton label={`Swap ${p.name}`} onClick={() => show({ kind: "swapNext", out: p.player_id })}>Swap</SmallButton></li>)}</ul>
        </div>)}
        {free.length > 1 && <div className="mt-3"><p className={labelClass} style={labelStyle}>Court</p>
          <div className="flex flex-wrap gap-2">{free.map((n) => <Chip key={n} className="min-w-[52px] justify-center" label={`Court ${n}`} selected={n === chosen} onClick={() => setCourt(n)}>{n}</Chip>)}</div></div>}
        <PrimaryButton disabled={busy || chosen === undefined} className="mt-4 w-full" onClick={() => void call()}>{chosen === undefined ? "Waiting for a free court" : busy ? "Calling…" : `Call to court ${chosen}`}</PrimaryButton>
        <div className="mt-1 flex flex-wrap gap-x-3">
          {suggestGame(day.queue, day.games, skip + 1) && <TextButton onClick={() => { setDraft(null); setSkip(skip + 1); }}>Suggest another</TextButton>}
          {(skip > 0 || draft) && <TextButton onClick={() => { setDraft(null); setSkip(0); }}>Back to first suggestion</TextButton>}
        </div>
      </> : <Quiet>Not enough players waiting for the same kind of game. Singles needs 2 and doubles needs 4.</Quiet>}
    </Card>

    <Scores games={reported} onEdit={(id) => show({ kind: "game", id })} />
    <Courts live={live} onEdit={(id) => show({ kind: "game", id })} />

    <section aria-label="Waiting">
      <FlatTitle note={count(day.queue.length, "player")}>Waiting</FlatTitle>
      {!day.queue.length && <Quiet>Nobody is waiting. Players check in from their own phones.</Quiet>}
      <ol>{day.queue.map((q, i) => <li key={q.id} className={flatRow} style={flatLine}>
        <span className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[15px] font-extrabold tabular-nums" style={inNext.some((p) => p.id === q.id) ? { background: ACTION, color: ON_ACTION } : { background: "var(--pp-surface-2)", color: INK }}>{i + 1}</span>
          <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{q.name}</b>
            <span className="block text-sm" style={{ color: INK_2 }}>{q.status === "held" ? "Resting · " : ""}{LEVEL_LABELS[q.level]} · {kindText(q)}</span></span>
        </span>
        <SmallButton label={`Move or hold ${q.name}`} onClick={() => show({ kind: "entry", id: q.id })}>Edit</SmallButton>
      </li>)}</ol>
    </section>

    <CompetitionsSection sb={sb} day={day} busy={busy} act={act} />
    <DaySettings sb={sb} day={day} busy={busy} act={act} />
    {sheetView()}
  </div>;

  function sheetView() {
    if (!sheet) return null;
    const close = () => setSheet(null);
    const failed = error && <Notice tone="error">{error}</Notice>;
    if (sheet.kind === "entry") {
      const i = day.queue.findIndex((q) => q.id === sheet.id);
      const q = day.queue[i];
      if (!q) return null;
      const move = (place: number) => void act(() => moveInQueue(sb, q.id, place));
      return <BottomSheet label={q.name} onClose={close}>{(shut) => <div className="space-y-3 pb-2">
        <div><h2 className="text-xl font-extrabold" style={{ color: INK }}>{q.name}</h2><p aria-live="polite" className="text-[15px]" style={{ color: INK_2 }}>Number {i + 1} of {day.queue.length} in line{q.status === "held" ? ", resting" : ""}</p></div>
        {failed}
        <div className="grid grid-cols-2 gap-2">
          <SmallButton disabled={busy || i === 0} onClick={() => move(1)}>Move to front</SmallButton>
          <SmallButton disabled={busy || i === day.queue.length - 1} onClick={() => move(day.queue.length)}>Move to end</SmallButton>
          <SmallButton disabled={busy || i === 0} onClick={() => move(i)}>Move up</SmallButton>
          <SmallButton disabled={busy || i === day.queue.length - 1} onClick={() => move(i + 2)}>Move down</SmallButton>
        </div>
        <div className="flex flex-col items-start">
          <TextButton disabled={busy} onClick={() => void act(() => setQueueEntry(sb, q.id, q.status === "held" ? "waiting" : "held"))}>{q.status === "held" ? "Put back in line" : "Hold their place"}</TextButton>
          <TextButton danger disabled={busy} onClick={() => { if (window.confirm(`Take ${q.name} out of the queue?`)) void act(() => setQueueEntry(sb, q.id, "left")).then((ok) => { if (ok) shut(); }); }}>Take out of the queue</TextButton>
        </div>
        <PrimaryButton className="w-full" onClick={shut}>Done</PrimaryButton>
      </div>}</BottomSheet>;
    }
    if (sheet.kind === "swapNext") {
      const out = inNext.find((p) => p.player_id === sheet.out);
      if (!next || !out) return null;
      const otherSide = next.a.includes(out) ? next.b : next.a;
      return <SwapSheet name={out.name} trade={otherSide} bench={day.queue.filter((q) => q.status === "waiting" && sameKind(q, out) && !inNext.includes(q))} failed={failed} busy={busy}
        onClose={close} onPick={async (id) => { change(out.player_id, id); return true; }} />;
    }
    const game = day.games.find((g) => g.id === sheet.id);
    if (!game) return null;
    if (sheet.kind === "swapLive") {
      const out = game.players.find((p) => p.player_id === sheet.out);
      if (!out) return null;
      return <SwapSheet name={out.name} trade={game.players.filter((p) => p.side !== out.side)} bench={day.queue.filter((q) => sameKind(q, game))} failed={failed} busy={busy}
        onClose={close} onPick={(id) => act(() => swapPlayer(sb, game.id, out.player_id, id))} />;
    }
    return <GameSheet sb={sb} game={game} kind={gameText(game, day.competitions)} busy={busy} failed={failed} act={act} onClose={close}
      onSwap={game.round_no ? undefined : (out) => show({ kind: "swapLive", id: game.id, out })} />;
  }
}

/** Whoever runs the day looks after one game: start it, settle its score, swap players or call it off. */
export function GameSheet({ sb, game, kind, busy, failed, act, onSwap, onClose }: {
  sb: SupabaseClient; game: QueueGame; kind: string; busy: boolean; failed: ReactNode; act: (fn: () => Promise<unknown>) => Promise<boolean>;
  /** Left out for round robin games: those are changed in their schedule. */ onSwap?: (playerId: string) => void; onClose: () => void;
}) {
  const onCourt = game.status === "called" || game.status === "playing";
  const [off, ask] = game.round_no ? ["Put back in the schedule", "Put this game back in the schedule? You can change it there and call it again."] : ["Call off this game", "Call off this game? Everyone goes back to their place in line."];
  return <BottomSheet label={`Court ${game.court_no}`} onClose={onClose}>{(shut) => <div className="space-y-4 pb-2">
    <div><h2 className="text-xl font-extrabold" style={{ color: INK }}>Court {game.court_no}</h2><Quiet>{kind} · {game.status === "called" ? "called" : game.status === "playing" ? "playing" : "waiting for the other side to confirm"}</Quiet></div>
    {failed}
    {game.status === "called" && <PrimaryButton disabled={busy} className="w-full" onClick={() => void act(() => startGame(sb, game.id))}>They're on court</PrimaryButton>}
    {(game.status === "playing" || game.status === "reported") && <><Quiet>The score you enter counts right away.</Quiet>
      <ScoreForm game={game} busy={busy} action="Save the score" onSave={(a, b) => void act(() => reportScore(sb, game.id, a, b)).then((ok) => { if (ok) shut(); })} /></>}
    {onCourt && <ul>{game.players.map((p) => <li key={p.player_id} className={flatRow} style={flatLine}>
      <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{p.name}</b><span className="block text-sm" style={{ color: INK_2 }}>Side {p.side === "a" ? 1 : 2}</span></span>
      {onSwap && <SmallButton label={`Swap ${p.name}`} onClick={() => onSwap(p.player_id)}>Swap</SmallButton>}</li>)}</ul>}
    {onCourt && <TextButton danger disabled={busy} onClick={() => { if (window.confirm(ask)) void act(() => callOffGame(sb, game.id)).then((ok) => { if (ok) shut(); }); }}>{off}</TextButton>}
  </div>}</BottomSheet>;
}

function SwapSheet({ name, trade, bench, busy, failed, onPick, onClose }: {
  name: string; trade: { player_id: string; name: string }[]; bench: QueueEntry[]; busy: boolean; failed: ReactNode;
  onPick: (id: string) => Promise<boolean>; onClose: () => void;
}) {
  return <BottomSheet label={`Swap ${name}`} onClose={onClose}>{(shut) => {
    const row = (p: { player_id: string; name: string }, detail: string) => <li key={p.player_id} className={flatRow} style={flatLine}>
      <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{p.name}</b><span className="block text-sm" style={{ color: INK_2 }}>{detail}</span></span>
      <SmallButton disabled={busy} label={`Swap with ${p.name}`} onClick={() => void onPick(p.player_id).then((ok) => { if (ok) shut(); })}>Choose</SmallButton></li>;
    return <div className="space-y-3 pb-2"><h2 className="text-xl font-extrabold" style={{ color: INK }}>Swap {name} with</h2>{failed}
      <ul>{bench.map((q) => row(q, `${q.status === "held" ? "Resting" : "Waiting"} · ${LEVEL_LABELS[q.level]}`))}{trade.map((p) => row(p, "Change sides"))}</ul>
      {!bench.length && <Quiet>Nobody else is waiting for the same kind of game.</Quiet>}</div>;
  }}</BottomSheet>;
}

export function Courts({ live, onEdit }: { live: QueueGame[]; onEdit: (id: string) => void }) {
  if (!live.length) return null;
  return <section aria-label="On court now"><FlatTitle>On court now</FlatTitle><ul>{live.map((g) => <GameRow key={g.id} game={g} detail={g.status === "called" ? "Called" : "Playing"} button="Manage" onEdit={onEdit} />)}</ul></section>;
}

export function Scores({ games, onEdit }: { games: QueueGame[]; onEdit: (id: string) => void }) {
  if (!games.length) return null;
  return <section aria-label="Scores to confirm"><FlatTitle>Scores to confirm</FlatTitle><Quiet>The other side confirms these. Step in only if they disagree.</Quiet>
    <ul className="mt-2">{games.map((g) => <GameRow key={g.id} game={g} detail={`Sent as ${g.score_a}–${g.score_b}`} button="Settle" onEdit={onEdit} />)}</ul></section>;
}

function GameRow({ game, detail, button, onEdit }: { game: QueueGame; detail: string; button: string; onEdit: (id: string) => void }) {
  return <li className={flatRow} style={flatLine}><span className="min-w-0"><b className="block text-base" style={{ color: INK }}>Court {game.court_no} · {detail}</b>
    <span className="block text-[15px]" style={{ color: INK_2 }}>{names(game.players.filter((p) => p.side === "a"))} against {names(game.players.filter((p) => p.side === "b"))}</span></span>
    <SmallButton label={`${button} court ${game.court_no}`} onClick={() => onEdit(game.id)}>{button}</SmallButton></li>;
}

function DaySettings({ sb, day, busy, act }: { sb: SupabaseClient; day: PlayDay; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const [members, setMembers] = useState<ClubMember[]>([]);
  useEffect(() => { if (day.is_organizer) void listClubMembers(sb, day.community_id).then((m) => setMembers(m.filter((x) => x.status === "active"))).catch(() => {}); }, [sb, day.community_id, day.is_organizer]);
  return <section aria-label="Play day settings" className="space-y-4">
    <FlatTitle>Play day settings</FlatTitle>
    <Stepper label="Courts" value={day.court_count} min={1} max={20} disabled={busy} onChange={(n) => void act(() => setPlayDay(sb, day.id, { courts: n }))} />
    {day.is_organizer && <label className="block"><span className={labelClass} style={labelStyle}>Queuemaster</span>
      <select value={day.queuemaster_id ?? ""} disabled={busy} onChange={(e) => void act(() => setQueuemaster(sb, day.id, e.target.value || null))} className="min-h-[52px] w-full min-w-0 rounded-[14px] px-3 text-base" style={fieldStyle}>
        <option value="">None, organizers run the queue</option>
        {day.queuemaster_id && !members.some((m) => m.player_id === day.queuemaster_id) && <option value={day.queuemaster_id}>{day.queuemaster_name}</option>}
        {members.map((m) => <option key={m.player_id} value={m.player_id}>{m.display_name}</option>)}
      </select>
      <span className="mt-1.5 block text-sm" style={{ color: INK_2 }}>Runs the queue that day and doesn't play.</span></label>}
    <TextButton danger disabled={busy} onClick={() => { if (window.confirm("End this play day? The line is cleared. Games on court can still finish.")) void act(() => setPlayDay(sb, day.id, { status: "closed" })); }}>{day.status === "planned" ? "Cancel this play day" : "End the play day"}</TextButton>
  </section>;
}
