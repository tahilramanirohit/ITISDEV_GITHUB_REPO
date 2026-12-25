// Pieces of one game shared by the queue and the round robin pages: the player's own game, open scores,
// calling, looking after a game, and swapping players.
import { useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowLeftRight, ChevronRight } from "lucide-react";
import { callOffGame, confirmScore, reportScore, startGame } from "../../lib/api/community";
import { names, sameKind, sideOf, type GameFormat, type Lineup, type QueueEntry, type QueueGame } from "../../lib/community/queue";
import { ACCENT_INK, ACTION, INK, INK_2, INK_3, LINE, ON_ACTION, SURFACE } from "../theme";
import { Chip, PrimaryButton, numStyle, pressable } from "../shell/primitives";
import { FlatTitle, flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { Quiet, TextButton } from "./shared";
import { ScoreForm } from "./ScoreForm";
import { Court, Face, Scoreline } from "./courtUi";

export type Act = (fn: () => Promise<unknown>) => Promise<boolean>;
export const skipText = (g: QueueGame) => g.round_no ? "Skip your turn? This game goes back to the schedule and is called again later."
  : "Skip your turn? You go to the end of the line, and the others keep their places.";
const team = (g: QueueGame, side: "a" | "b") => names(g.players.filter((p) => p.side === side));

/** `format` is set when the queuemaster chose singles or doubles themself. */
export type Ids = { a: string[]; b: string[]; format?: GameFormat };

/** The changed line-up while everyone in it is still waiting for the same kind of game; otherwise null. */
export function applyDraft(draft: Ids | null, queue: readonly QueueEntry[]): Lineup | null {
  if (!draft) return null;
  const find = (ids: string[]) => ids.map((id) => queue.find((q) => q.player_id === id && q.status === "waiting"));
  const a = find(draft.a), b = find(draft.b);
  const all = [...a, ...b];
  if (!all.every((q) => q && (draft.format ? q.track === all[0]!.track : sameKind(q, all[0]!)))) return null;
  return { track: all[0]!.track, play_format: draft.format ?? all[0]!.play_format, a: a as QueueEntry[], b: b as QueueEntry[] };
}

/** Puts `into` where `out` is. If both are already in the game, they trade places. */
export function swapIn(ids: Ids, out: string, into: string): Ids {
  const swap = (list: string[]) => list.map((id) => (id === out ? into : id === into ? out : id));
  return { ...ids, a: swap(ids.a), b: swap(ids.b) };
}

/** The player's games that still need one side to confirm the score. */
export function OpenScores({ sb, games, userId, busy, act }: { sb: SupabaseClient; games: readonly QueueGame[]; userId: string; busy: boolean; act: Act }) {
  const [changing, setChanging] = useState<string | null>(null);
  return <>
    {games.filter((g) => g.status === "reported" && sideOf(g, userId)).map((g) => {
      const side = sideOf(g, userId)!, other = side === "a" ? "b" : "a";
      const waiting = g.reported_side === side;
      const own = side === "a" ? g.score_a : g.score_b, theirs = side === "a" ? g.score_b : g.score_a;
      return <section key={g.id} aria-label={waiting ? "Score sent" : "Confirm the score"} className="space-y-3 rounded-[20px] p-5" style={{ background: SURFACE, border: `1px solid ${LINE}` }}>
        <h2 className="text-xl font-extrabold leading-tight" style={{ color: INK }}>{waiting ? "Score sent" : "Is this score right?"}</h2>
        <p className="flex items-center justify-between gap-3" style={{ color: INK }}><span className="min-w-0 text-base font-bold">{team(g, side)}<span className="block text-[15px] font-normal" style={{ color: INK_2 }}>against {team(g, other)}</span></span>
          <span className="shrink-0 whitespace-nowrap text-[52px] leading-none" style={numStyle}>{own}–{theirs}</span></p>
        {changing === g.id ? <><ScoreForm game={g} mine={side} busy={busy} action="Send this score" onSave={(a, b) => void act(() => reportScore(sb, g.id, a, b)).then((ok) => { if (ok) setChanging(null); })} />
          <TextButton onClick={() => setChanging(null)}>Cancel</TextButton></>
          : waiting ? <><Quiet>Waiting for {names(g.players.filter((p) => p.side === other), " or ")} to confirm. Then the game goes to everyone's Sessions.</Quiet>
            <TextButton onClick={() => setChanging(g.id)}>Fix the score</TextButton></>
          : <><PrimaryButton disabled={busy} className="w-full" onClick={() => void act(() => confirmScore(sb, g.id))}>{busy ? "Saving…" : "Yes, confirm"}</PrimaryButton>
            <TextButton onClick={() => setChanging(g.id)}>No, change it</TextButton></>}
      </section>;
    })}
  </>;
}

/** The player's court, then the score. */
export function LiveGame({ game, kind, userId, busy, onStart, onSkip, onScore }: { game: QueueGame; kind: string; userId: string; busy: boolean; onStart: () => void; onSkip: () => void; onScore: (a: number | null, b: number | null) => void }) {
  const side = sideOf(game, userId)!;
  const other = side === "a" ? "b" : "a";
  const called = game.status === "called";
  return <section aria-label="Your game" className="space-y-5">
    <div className="rounded-[26px] p-4" role={called ? "status" : undefined} style={called ? { background: ACTION, color: ON_ACTION } : { background: SURFACE, color: INK, border: `1px solid ${LINE}` }}>
      <div className="flex items-end justify-between gap-3 px-1 pb-3"><div className="min-w-0"><h1 className="text-2xl font-extrabold leading-tight tracking-[-0.02em]">{called ? "Your court is ready" : "You're on court"}</h1>
        <p className="mt-1 text-[15px] leading-snug">{kind}</p></div>
        <p className="shrink-0 text-center"><span className="block text-sm font-bold">Court</span><span className="block text-[68px] leading-[0.82]" style={numStyle}>{game.court_no}</span></p></div>
      <Court label={`You and ${names(game.players.filter((p) => p.side === side && p.player_id !== userId)) || "nobody else"} against ${team(game, other)}`} size={game.play_format === "doubles" ? 2 : 1} me={userId}
        a={game.players.filter((p) => p.side === side)} b={game.players.filter((p) => p.side === other)} />
      {called && <PrimaryButton disabled={busy} className="mt-4 w-full" style={{ background: ON_ACTION, color: ACTION, borderColor: ON_ACTION }} onClick={onStart}>We're on court</PrimaryButton>}
    </div>
    {called ? <div className="text-center"><TextButton disabled={busy} onClick={onSkip}>Skip my turn</TextButton></div>
      : <div className="space-y-3"><FlatTitle>Final score</FlatTitle><ScoreForm key={game.id} game={game} mine={side} busy={busy} action="Send to the other side to confirm" onSave={onScore} /></div>}
  </section>;
}

/** Pick a free court and send the game there. */
export function CallBar({ free, court, busy, onCourt, onCall }: { free: number[]; court: number | undefined; busy: boolean; onCourt: (n: number) => void; onCall: () => void }) {
  return <div className="mt-3 space-y-3">
    {free.length > 1 && <div role="group" aria-label="Court" className="flex items-center gap-2 overflow-x-auto" style={{ scrollbarWidth: "none" }}><span className="mr-1 text-[15px] font-bold" style={{ color: INK }}>Court</span>
      {free.map((n) => <Chip key={n} className="min-w-[48px] justify-center" label={`Court ${n}`} selected={n === court} onClick={() => onCourt(n)}>{n}</Chip>)}</div>}
    <PrimaryButton disabled={busy || court === undefined} className="w-full" onClick={onCall}>{court === undefined ? "Waiting for a free court" : busy ? "Calling…" : `Call to court ${court}`}</PrimaryButton>
  </div>;
}

/** Whoever runs the day looks after one game: start it, settle its score, swap players or call it off. */
export function GameSheet({ sb, game, kind, busy, failed, act, userId, children, onSwap, onClose }: {
  sb: SupabaseClient; game: QueueGame; kind: string; busy: boolean; failed?: ReactNode; act: Act; /** Whoever is looking: their own score needs the other side. */ userId: string;
  /** More to change about a game on court. */ children?: ReactNode;
  /** Left out for round robin games: those are changed in their schedule. */ onSwap?: (playerId: string) => void; onClose: () => void;
}) {
  const onCourt = game.status === "called" || game.status === "playing";
  const [off, ask] = game.round_no ? ["Put back in the schedule", "Put this game back in the schedule? You can change it there and call it again."] : ["Call off this game", "Call off this game? Everyone goes back to their place in line."];
  return <BottomSheet label={`Court ${game.court_no}`} onClose={onClose}>{(shut) => <div className="space-y-4 pb-2">
    <div><h2 className="text-xl font-extrabold" style={{ color: INK }}>Court {game.court_no}</h2><Quiet>{kind} · {game.status === "called" ? "called" : game.status === "playing" ? "playing" : "waiting for the other side to confirm"}</Quiet></div>
    {failed}
    {game.status === "called" && <PrimaryButton disabled={busy} className="w-full" onClick={() => void act(() => startGame(sb, game.id))}>They're on court</PrimaryButton>}
    {(game.status === "playing" || game.status === "reported") && <><Quiet>{sideOf(game, userId) ? "You're in this game, so the other side still has to confirm the score." : "The score you enter counts right away."}</Quiet>
      <ScoreForm game={game} busy={busy} action="Save the score" onSave={(a, b) => void act(() => reportScore(sb, game.id, a, b)).then((ok) => { if (ok) shut(); })} /></>}
    {onCourt && children}
    {onCourt && <div><p className="mb-2 text-[15px] font-bold" style={{ color: INK }}>{onSwap ? "Tap a player to swap them" : "Players"}</p><div className="lights rounded-[24px] px-7 py-4"><Court label={onSwap ? "Tap a player to swap" : "Players"} me={userId} size={game.play_format === "doubles" ? 2 : 1} a={game.players.filter((p) => p.side === "a")} b={game.players.filter((p) => p.side === "b")} onPick={onSwap} /></div></div>}
    {onCourt && <TextButton danger disabled={busy} onClick={() => { if (window.confirm(ask)) void act(() => callOffGame(sb, game.id)).then((ok) => { if (ok) shut(); }); }}>{off}</TextButton>}
  </div>}</BottomSheet>;
}

/** One person to choose in a sheet. The whole row is the button. */
export function PickRow({ id, name, detail, label, busy, onClick }: { id?: string; name: string; detail: string; label: string; busy: boolean; onClick: () => void }) {
  return <li><button type="button" disabled={busy} aria-label={label} onClick={onClick} className={`${flatRow} ${pressable}`} style={flatLine}>
    <span className="flex min-w-0 items-center gap-3"><Face name={name} id={id} /><span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{name}</b><span className="block text-sm" style={{ color: INK_2 }}>{detail}</span></span></span>
    <ArrowLeftRight size={18} aria-hidden="true" className="shrink-0" style={{ color: INK_3 }} /></button></li>;
}

export function Courts({ live, onEdit }: { live: QueueGame[]; onEdit: (id: string) => void }) {
  if (!live.length) return null;
  return <section aria-label="On court now"><FlatTitle>On court now</FlatTitle><ul className="space-y-3">{live.map((g) => <GameRow key={g.id} game={g} detail={g.status === "called" ? "Called" : "Playing"} button="Manage" onEdit={onEdit} />)}</ul></section>;
}

export function Scores({ games, onEdit }: { games: QueueGame[]; onEdit: (id: string) => void }) {
  if (!games.length) return null;
  return <section aria-label="Scores to confirm"><FlatTitle>Scores to confirm</FlatTitle><Quiet>The other side confirms these. Step in only if they disagree.</Quiet>
    <ul className="mt-2 space-y-3">{games.map((g) => <GameRow key={g.id} game={g} detail="To confirm" button="Settle" onEdit={onEdit} />)}</ul></section>;
}

function GameRow({ game, detail, button, onEdit }: { game: QueueGame; detail: string; button: string; onEdit: (id: string) => void }) {
  const side = (x: "a" | "b") => game.players.filter((p) => p.side === x);
  const score = game.score_a !== null && game.score_b !== null ? [game.score_a, game.score_b] as [number, number] : null;
  return <li><button type="button" aria-label={`${button} court ${game.court_no}`} onClick={() => onEdit(game.id)} className={`w-full rounded-[18px] px-4 py-3 text-left ${pressable}`} style={{ background: "var(--pp-surface)", border: `1px solid ${LINE}` }}>
    <span className="mb-2 flex items-center justify-between text-sm" style={{ color: INK_2 }}><span><b style={{ color: INK }}>Court {game.court_no}</b> · {detail}</span><b className="flex items-center gap-0.5" style={{ color: ACCENT_INK }}>{button}<ChevronRight size={16} aria-hidden="true" /></b></span>
    <Scoreline a={side("a")} b={side("b")} score={score} /></button></li>;
}

