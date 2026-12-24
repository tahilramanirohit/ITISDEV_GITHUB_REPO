import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { callOffGame, confirmScore, joinQueue, reportScore, setQueueEntry, startGame, type PlayDay } from "../../lib/api/community";
import { LEVEL_LABELS } from "../../lib/api/buddy";
import { gamesAhead, names, ordinal, sideOf, suggestGame, type GameFormat, type QueueGame, type Track } from "../../lib/community/queue";
import { Check, Target, Trophy } from "lucide-react";
import { ACTION, INK, INK_2, LINE, LINE_STRONG, ON_ACTION, SURFACE, SURFACE_2 } from "../theme";
import { Chip, Notice, PrimaryButton, numStyle, pressable } from "../shell/primitives";
import { FlatRow, FlatTitle, Statement, flatLine, flatRow } from "../shell/flat";
import { LinkButton, Quiet, TextButton, count, formatText, gameText, kindText, useAct } from "./shared";
import { CompetitionRow } from "./CompetitionsSection";
import { ScoreForm } from "./ScoreForm";
import { Court, Scoreline } from "./courtUi";

type Props = { sb: SupabaseClient; day: PlayDay; userId: string; reload: () => Promise<void> };
export const skipText = (g: QueueGame) => g.round_no ? "Skip your turn? This game goes back to the schedule and is called again later."
  : "Skip your turn? You go to the end of the line, and the others keep their places.";
const team = (g: QueueGame, side: "a" | "b") => names(g.players.filter((p) => p.side === side));

/** A player's own view: check in, wait, play, then the score. One thing to do at a time. */
export function PlayPanel({ sb, day, userId, reload }: Props) {
  const { busy, error, act } = useAct(reload);
  const mine = day.games.filter((g) => sideOf(g, userId));
  const live = mine.find((g) => g.status === "called" || g.status === "playing");
  const done = mine.filter((g) => g.status === "confirmed");
  const inside = day.competitions?.find((c) => c.kind === "round_robin" && c.status === "live" && c.joined);
  const others = (day.competitions ?? []).filter((c) => c.kind === "round_robin" && c !== inside);
  const entry = day.queue.find((q) => q.player_id === userId);

  return <div className="space-y-7">
    {error && <Notice tone="error">{error}</Notice>}

    <OpenScores sb={sb} games={mine} userId={userId} busy={busy} act={act} />

    {live ? <LiveGame game={live} kind={gameText(live, day.competitions)} userId={userId} busy={busy}
        onStart={() => void act(() => startGame(sb, live.id))}
        onSkip={() => { if (window.confirm(skipText(live))) void act(() => callOffGame(sb, live.id)); }}
        onScore={(a, b) => void act(() => reportScore(sb, live.id, a, b))} />
      : entry ? <Waiting day={day} userId={userId} busy={busy} held={entry.status === "held"} kind={kindText(entry)}
        onChange={(status) => { if (status !== "left" || window.confirm("Leave the queue? You lose your place.")) void act(() => setQueueEntry(sb, entry.id, status)); }} />
      : inside ? <section aria-label="Your round robin" className="space-y-3"><Statement as="h1">You're in {inside.name}</Statement>
        <Quiet>Your games come from its schedule, so you don't need the queue.</Quiet>
        <LinkButton href={`#/competition/${inside.id}`}>See your next game</LinkButton></section>
      : day.status === "open" ? <CheckIn day={day} busy={busy} again={mine.length > 0} onJoin={(t, f) => void act(() => joinQueue(sb, day.id, t, f))} />
      : <div className="space-y-2"><Statement as="h1">{day.status === "closed" ? "This play day is finished" : "Check-in is not open yet"}</Statement>
        {day.status === "planned" && <Quiet>Your organizer opens it on the day. This page updates by itself.</Quiet>}</div>}

    {done.length > 0 && <section aria-label="Your games today">
      <FlatTitle note={count(done.length, "game")}>Your games</FlatTitle>
      {done.map((g) => {
        const side = sideOf(g, userId)!;
        const own = side === "a" ? g.score_a : g.score_b, theirs = side === "a" ? g.score_b : g.score_a;
        const session = g.players.find((p) => p.player_id === userId)?.session_id;
        const title = own == null ? "Practice game" : `${own > theirs! ? "Won" : "Lost"} ${own}–${theirs}`;
        const detail = `Against ${team(g, side === "a" ? "b" : "a")}. Tap to rate each other.`;
        // A player may have deleted the session.
        return session ? <FlatRow key={g.id} title={title} detail={detail} href={`#/sessions/${session}`} />
          : <p key={g.id} className={flatRow} style={flatLine}><b style={{ color: INK }}>{title}</b></p>;
      })}
    </section>}

    {others.length > 0 && <section aria-label="Round robins"><FlatTitle>Round robins</FlatTitle>
      <div className="space-y-3">{others.map((c) => <CompetitionRow key={c.id} competition={c} />)}</div></section>}

    <OnCourt day={day} />
  </div>;
}

type Act = (fn: () => Promise<unknown>) => Promise<boolean>;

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

function CheckIn({ day, busy, again, onJoin }: { day: PlayDay; busy: boolean; again: boolean; onJoin: (track: Track, format: GameFormat) => void }) {
  const [track, setTrack] = useState<Track | null>(null);
  const [format, setFormat] = useState<GameFormat>("doubles");
  const leveling = day.competitions?.some((c) => c.kind === "leveling" && c.status === "live");
  const options: { value: Track; icon: typeof Trophy; title: string; detail: string }[] = [
    { value: "competition", icon: Trophy, title: "Competition game", detail: leveling ? "Counts toward your goals and your level in this club" : "Counts toward your competition goals" },
    { value: "practice", icon: Target, title: "Practice game", detail: "Try things out. Counts toward your practice goals" },
  ];
  return <section aria-label="Check in" className="space-y-5">
    <Statement as="h1">{again ? "Play another game?" : "What are you here for?"}</Statement>
    <div className="space-y-3" role="group" aria-label="Kind of game">
      {options.map((o) => {
        const on = track === o.value;
        return <button key={o.value} type="button" aria-pressed={on} onClick={() => setTrack(o.value)} className={`flex w-full items-center gap-3.5 rounded-[20px] p-4 text-left ${pressable}`}
          style={{ background: SURFACE, color: INK, boxShadow: `inset 0 0 0 ${on ? 3 : 1}px ${on ? ACTION : LINE}`, border: "1px solid transparent" }}>
          <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-full transition-colors duration-150" style={on ? { background: ACTION, color: ON_ACTION } : { background: SURFACE_2, color: INK }}><o.icon size={22} strokeWidth={2.25} /></span>
          <span className="min-w-0 flex-1"><b className="block text-lg font-extrabold leading-tight">{o.title}</b><span className="mt-0.5 block text-[15px] leading-snug" style={{ color: INK_2 }}>{o.detail}</span></span>
          <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full" style={on ? { background: ACTION, color: ON_ACTION } : { border: `2px solid ${LINE_STRONG}` }}>{on && <Check size={15} strokeWidth={3.5} />}</span></button>;
      })}
    </div>
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Format">{(["doubles", "singles"] as const).map((f) => <Chip key={f} className="min-h-[48px]! justify-center" selected={format === f} onClick={() => setFormat(f)}>{formatText(f)}</Chip>)}</div>
    <PrimaryButton disabled={busy || !track} className="w-full" onClick={() => track && onJoin(track, format)}>{busy ? "Joining…" : track ? "Join the queue" : "Pick a kind of game"}</PrimaryButton>
    <Quiet>You play as <b style={{ color: INK }}>{LEVEL_LABELS[day.level]}</b> in this club. Your organizer sets it.</Quiet>
  </section>;
}

function Waiting({ day, userId, held, kind, busy, onChange }: { day: PlayDay; userId: string; held: boolean; kind: string; busy: boolean; onChange: (status: "waiting" | "held" | "left") => void }) {
  const line = day.queue.filter((q) => q.status === "waiting");
  const place = line.findIndex((q) => q.player_id === userId) + 1;
  const ahead = gamesAhead(day.queue, day.games, userId);
  const next = suggestGame(day.queue, day.games);
  return <section aria-label="Your place in the queue" className="space-y-4">
    <div aria-live="polite">
      <Statement as="h1">{held ? "You're resting" : `You're ${ordinal(place)} in line`}</Statement>
      <p className="mt-2 text-base" style={{ color: INK_2 }}>{held ? "You keep your place, but nobody calls you until you're back."
        : ahead === null ? `Waiting for more players who want ${kind.toLowerCase()}.` : ahead === 0 ? "Your game is next." : `${count(ahead, "game")} ahead of you.`}</p>
    </div>
    {!held && next && <div className="space-y-2"><FlatTitle>Likely next</FlatTitle>
      <Court label="Likely next game" size={next.play_format === "doubles" ? 2 : 1} a={next.a} b={next.b} me={userId} />
      <Quiet>{kindText(next)}. The organizer can change it.</Quiet></div>}
    <Quiet>Keep this page open. PicklePro can't send phone notifications yet.</Quiet>
    <div className="flex flex-wrap gap-3">
      <PrimaryButton tone="light" disabled={busy} className="flex-1 whitespace-nowrap" onClick={() => onChange(held ? "waiting" : "held")}>{held ? "I'm ready" : "Rest a bit"}</PrimaryButton>
      <TextButton danger disabled={busy} onClick={() => onChange("left")}>Leave the queue</TextButton>
    </div>
  </section>;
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

function OnCourt({ day }: { day: PlayDay }) {
  const live = day.games.filter((g) => g.status === "called" || g.status === "playing");
  if (!live.length) return null;
  return <section aria-label="On court now"><FlatTitle>On court now</FlatTitle>
    <ul className="space-y-3">{live.map((g) => <li key={g.id} className="rounded-[18px] px-4 py-3" style={{ background: SURFACE, border: `1px solid ${LINE}` }}>
      <p className="mb-2 text-sm" style={{ color: INK_2 }}><b style={{ color: INK }}>Court {g.court_no}</b> · {g.status === "called" ? "Called" : "Playing"}</p>
      <Scoreline a={g.players.filter((p) => p.side === "a")} b={g.players.filter((p) => p.side === "b")} /></li>)}</ul></section>;
}
