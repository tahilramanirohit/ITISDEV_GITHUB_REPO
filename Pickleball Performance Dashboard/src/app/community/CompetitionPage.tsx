import { useCallback, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  callMatch, callOffGame, finishCompetition, getCompetition, joinCompetition, leaveCompetition, reportScore, startCompetition, startGame, swapMatchPlayer,
  type Competition,
} from "../../lib/api/community";
import { LEVEL_LABELS } from "../../lib/api/buddy";
import { names } from "../../lib/community/queue";
import {
  MIN_PLAYERS, currentRound, fullRounds, makeSchedule, minRounds, minutesNeeded, onCourt, playerIn, signed, standings, swapChoices, upNext, type Match, type Standing,
} from "../../lib/community/roundRobin";
import { Check, Trophy, X } from "lucide-react";
import { ACCENT_INK, ACTION, INK, INK_2, LINE, ON_ACTION, SURFACE_2 } from "../theme";
import { Notice, PrimaryButton, labelClass, labelStyle, numStyle, pressable } from "../shell/primitives";
import { FlatTitle, Statement, flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { BackLink, IconButton, LinkButton, Quiet, SmallButton, Stepper, TextButton, count, dayLabel, formatText, useAct, useCourtAlert, useLive } from "./shared";
import { CallBar, Courts, GameSheet, LiveGame, OpenScores, PickRow, Scores, skipText } from "./gameParts";
import { Photos } from "./clubUi";
import { Court, Face, Panel, Progress, Scoreline } from "./courtUi";
import { LadderNext, LadderOrder, LadderStart, ladderMin } from "./LadderParts";
import { ClubMatchSetup, MatchBoard } from "./ClubMatchParts";
import { ordinal } from "../../lib/community/queue";

type Act = (fn: () => Promise<unknown>) => Promise<boolean>;
type Props = { sb: SupabaseClient; c: Competition; userId: string; busy: boolean; error: string; act: Act };
const NOUN = { round_robin: "round robin", ladder: "ladder", club_match: "match" } as const;
const side = (g: Match, s: "a" | "b") => names(g.players.filter((p) => p.side === s));
const versus = (g: Match) => `${side(g, "a")} against ${side(g, "b")}`;
const shortTime = (min: number) => min < 60 ? `${min}m` : `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ""}`;

/** One round robin, ladder or club match: sign-up, then games and standings, for its players and for whoever runs the event. */
export default function CompetitionPage({ sb, userId }: { sb: SupabaseClient; userId: string }) {
  const { competitionId = "" } = useParams();
  const get = useCallback(() => getCompetition(sb, competitionId), [sb, competitionId]);
  const { data: c, error: stale, load } = useLive<Competition>(get);
  const { busy, error, act } = useAct(load);
  useCourtAlert(!!c?.games.some((g) => g.status === "called" && playerIn(g, userId)));

  if (!c) return <><BackLink href="#/players">Community</BackLink>
    {stale ? <Notice tone="warn">{stale}</Notice> : <p className="text-sm" style={{ color: INK_2 }}>Loading…</p>}</>;
  const props = { sb, c, userId, busy, error, act };
  return <Photos sb={sb} ids={[...c.entries, ...(c.bench ?? [])].map((e) => e.player_id)}><div className="space-y-7">
    <div>
      <BackLink href={`#/play/${c.day_id}`}>Event</BackLink>
      <p className="text-[15px]" style={{ color: INK_2 }}>{c.club} · {formatText(c.play_format)} · {dayLabel(c.starts_at)}</p>
    </div>
    {stale && <Notice tone="warn">Could not refresh. Showing the last update. {stale}</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {c.status !== "signup" ? <Playing {...props} /> : c.kind === "club_match" ? <MatchSignUp {...props} /> : <SignUp {...props} />}
  </div></Photos>;
}

/** A club match has no sign-up: each club's admins pick the players. */
function MatchSignUp({ sb, c, userId, busy, error, act }: Props) {
  const navigate = useNavigate(), wants = c.rival_answer === "waiting" && !c.can_run;
  return <><div className="space-y-2"><Statement as="h1">{c.name}</Statement><Quiet>A friendly match. Every game has one side from each club, and the club with more wins takes it.</Quiet></div>
    <ClubMatchSetup sb={sb} c={c} userId={userId} busy={busy} act={act} failed={error && <Notice tone="error">{error}</Notice>} />
    {!wants && c.rival_answer === "accepted" && <LinkButton href={`#/play/${c.day_id}`}>See the event</LinkButton>}
    {c.can_run && <TextButton danger disabled={busy} onClick={() => { if (window.confirm(`Cancel ${c.name}?`)) void act(async () => { await finishCompetition(sb, c.id); navigate(`/play/${c.day_id}`); }); }}>Cancel this match</TextButton>}</>;
}

function SignUp({ sb, c, userId, busy, act }: Props) {
  const navigate = useNavigate();
  const ids = c.entries.map((e) => e.player_id);
  const ladder = c.kind === "ladder", noun = NOUN[c.kind];
  const full = fullRounds(ids.length), fewest = minRounds(ids.length, c.play_format), missing = (ladder ? ladderMin(c.play_format) : MIN_PLAYERS[c.play_format]) - ids.length;
  const [picked, setPicked] = useState<number | null>(null);
  const rounds = Math.min(full, Math.max(fewest, picked ?? (c.play_format === "singles" ? full : Math.min(full, 7))));
  const key = ids.join();
  const games = useMemo(() => makeSchedule(key ? key.split(",") : [], c.play_format, rounds), [key, c.play_format, rounds]);
  const inIt = ids.includes(userId);
  const name = (id: string) => c.entries.find((e) => e.player_id === id)!;
  const half = c.play_format === "doubles" ? 2 : 1;
  const spots = c.entries.map((e) => ({ player_id: e.player_id, name: e.name }));
  const enough = missing <= 0;
  return <>
    <div className="space-y-2">
      <Statement as="h1">{c.name}</Statement>
      <Quiet>{ladder ? "Win and you go up a rung. Lose and you go down. Tonight's order updates the club ladder." : c.play_format === "doubles" ? "Sign up on your own. You get a new partner every round, and wins count for you." : "Everyone plays everyone once."}</Quiet>
    </div>

    {!enough && <div className="space-y-3"><Court label="Spots to fill before it can start" size={half} a={spots.slice(0, half)} b={spots.slice(half, half * 2)} me={userId} />
      <p className="text-center text-base font-bold" style={{ color: INK }}>{count(missing, "more player")} to start</p></div>}

    {(inIt ? <Panel className="flex items-center gap-3"><span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-full" style={{ background: "var(--pp-green-fill)", color: "var(--pp-on-green)" }}><Check size={22} strokeWidth={3} /></span>
        <div className="min-w-0 flex-1"><b className="block text-base" style={{ color: INK }}>You're signed up</b><span className="block text-[15px]" style={{ color: INK_2 }}>It starts on the day.</span></div>
        <SmallButton disabled={busy} onClick={() => void act(() => leaveCompetition(sb, c.id, userId))}>Leave</SmallButton></Panel>
      : <PrimaryButton disabled={busy} className="w-full" onClick={() => void act(() => joinCompetition(sb, c.id))}>{busy ? "Saving…" : "Sign up"}</PrimaryButton>)}

    {c.can_run && enough && ladder && <LadderStart sb={sb} c={c} busy={busy} act={act} />}
    {c.can_run && enough && !ladder && <Panel label="Suggested schedule" className="space-y-4">
      <div><h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>Suggested schedule</h2>
        <Quiet>{rounds < full ? "With fewer rounds, not everyone meets." : c.play_format === "singles" ? "Everyone plays everyone." : "A new partner every round."}</Quiet></div>
      <dl className="grid grid-cols-3 gap-2 text-center">{[[ids.length, "players"], [games.length, games.length === 1 ? "game" : "games"], [shortTime(minutesNeeded(games, c.court_count)), "about"]].map(([v, l]) => <div key={l} className="flex flex-col-reverse rounded-[14px] px-1 py-3" style={{ background: SURFACE_2 }}>
        <dt className="text-sm" style={{ color: INK_2 }}>{l}</dt><dd className="text-[28px] leading-none" style={{ ...numStyle, color: INK }}>{v}</dd></div>)}</dl>
      <Stepper label="Rounds" value={rounds} min={fewest} max={full} onChange={setPicked} />
      <div className="border-t pt-4" style={flatLine}><p className="mb-2 text-[15px] font-bold" style={{ color: INK }}>First round</p>
        <ul className="space-y-3">{games.filter((g) => g.round === 1).map((g) => <li key={g.a.join()}><Scoreline a={g.a.map(name)} b={g.b.map(name)} /></li>)}</ul></div>
      <PrimaryButton disabled={busy || c.day_status !== "open"} className="w-full" onClick={() => void act(() => startCompetition(sb, c.id, games))}>{busy ? "Starting…" : "Start the round robin"}</PrimaryButton>
      <Quiet>{c.day_status !== "open" ? "Open check-in for the event first." : `Sign-up closes when you start.${c.play_format === "doubles" ? " You can still swap players before each game." : ""}`}</Quiet>
    </Panel>}

    {ids.length > 0 && <section aria-label="Players"><FlatTitle note={String(ids.length)}>Signed up</FlatTitle>
      <ul>{c.entries.map((e) => <li key={e.player_id} className={flatRow} style={flatLine}>
        <span className="flex min-w-0 items-center gap-3"><Face name={e.name} id={e.player_id} me={e.player_id === userId} /><span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{e.name}{e.player_id === userId ? " (you)" : ""}</b><span className="block text-[15px]" style={{ color: INK_2 }}>{LEVEL_LABELS[e.level]}{e.place ? `, ${ordinal(e.place)} on the club ladder` : ""}</span></span></span>
        {c.can_run && e.player_id !== userId && <IconButton disabled={busy} label={`Take ${e.name} out`} onClick={() => { if (window.confirm(`Take ${e.name} out of ${c.name}?`)) void act(() => leaveCompetition(sb, c.id, e.player_id)); }}><X size={20} aria-hidden="true" /></IconButton>}
      </li>)}</ul></section>}

    {c.can_run && <TextButton danger disabled={busy} onClick={() => { if (window.confirm(`Cancel ${c.name}? The sign-ups are deleted.`)) void act(async () => { await finishCompetition(sb, c.id); navigate(`/play/${c.day_id}`); }); }}>Cancel this {noun}</TextButton>}
  </>;
}

function Playing({ sb, c, userId, busy, error, act }: Props) {
  const [sheet, setSheet] = useState<string | null>(null);
  const [swap, setSwap] = useState<{ game: string; out: string } | null>(null);
  const [all, setAll] = useState(false);
  const played = c.games.filter(onCourt);
  const live = played.filter((g) => g.status === "called" || g.status === "playing");
  const mine = live.find((g) => playerIn(g, userId));
  const reported = played.filter((g) => g.status === "reported");
  const done = c.games.filter((g) => g.status === "confirmed").length;
  const { now, of } = currentRound(c.games);
  const ladder = c.kind === "ladder", match = c.kind === "club_match", noun = NOUN[c.kind];
  // A ladder makes one round at a time: between rounds there is nothing to call.
  const between = ladder && !c.games.some((g) => g.round_no > (c.round_done ?? 0)), shownRound = between ? (c.round_done ?? 0) + 1 : now;
  const roundGames = ladder ? c.games.filter((g) => g.round_no === now) : c.games, roundDone = roundGames.filter((g) => g.status === "confirmed").length;
  const canSwap = (g: Match) => g.play_format === "doubles" || c.kind !== "round_robin";
  const rows = standings(c.entries, c.games);
  const next = upNext(c.games, c.busy);
  const me = c.entries.find((e) => e.player_id === userId);
  const myNext = c.games.find((g) => g.status === "scheduled" && playerIn(g, userId));
  const leaders = rows.filter((r) => r.place === 1 && r.played > 0);
  const game = played.find((g) => g.id === sheet);
  const swapGame = c.games.find((g) => g.id === swap?.game && g.status === "scheduled");
  const swapOut = swapGame?.players.find((p) => p.player_id === swap?.out);
  const failed = error && <Notice tone="error">{error}</Notice>;
  const rounds = Array.from({ length: of }, (_, i) => i + 1).filter((r) => all || c.status === "finished" || r === now);
  const kind = (g: Match) => `${c.name}, round ${g.round_no}`;

  return <>
    {mine ? <LiveGame game={mine} kind={kind(mine)} userId={userId} busy={busy} onStart={() => void act(() => startGame(sb, mine.id))}
      onSkip={() => { if (window.confirm(skipText(mine))) void act(() => callOffGame(sb, mine.id)); }} onScore={(a, b) => void act(() => reportScore(sb, mine.id, a, b))} />
            : match ? <MatchBoard c={c} />
      : c.status === "finished" && ladder ? <Winner c={c} userId={userId} leaders={rows.filter((r) => r.played > 0 && tops(c).includes(r.player_id))} />
      : c.status === "finished" ? <Winner c={c} leaders={leaders} userId={userId} />
      : <div><Statement as="h1">{c.name}</Statement>
        <div className="mt-4 space-y-2"><p className="flex justify-between gap-3 text-[15px]" style={{ color: INK_2 }}><b style={{ color: INK }}>{ladder ? `Round ${shownRound}` : `Round ${now} of ${of}`}</b><span>{between ? "Between rounds" : `${roundDone} of ${roundGames.length} games done`}</span></p>
          {!between && <Progress value={roundDone} of={roundGames.length} label="Games done" />}</div></div>}
    {match && c.status === "live" && <div className="space-y-2"><p className="flex justify-between gap-3 text-[15px]" style={{ color: INK_2 }}><b style={{ color: INK }}>Round {now} of {of}</b><span>{done} of {c.games.length} games done</span></p><Progress value={done} of={c.games.length} label="Games done" /></div>}
    <OpenScores sb={sb} games={played} userId={userId} busy={busy} act={act} />

    {c.status === "live" && me?.status === "active" && !mine && <Panel label="Your next game" className="space-y-3">
      <h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>{myNext ? "Your next game" : ladder ? "Wait for the next round" : "You're done playing"}</h2>
      {myNext ? <><p className="text-[15px]" style={{ color: INK_2 }}><b style={{ color: INK }}>Round {myNext.round_no}</b> · {ahead(c, myNext)}</p>
        <Court label={versus(myNext)} size={myNext.play_format === "doubles" ? 2 : 1} me={userId} a={myNext.players.filter((p) => p.side === mySide(myNext, userId))} b={myNext.players.filter((p) => p.side !== mySide(myNext, userId))} />
        <p className="text-sm" style={{ color: INK_2 }}>Keep this page open. PicklePro can't send phone notifications yet.</p></>
        : <Quiet>{ladder ? `You're ${ordinal(Number(c.entries.filter((e) => e.status === "active" && (e.position ?? 0) <= (me.position ?? 0)).length))} tonight. ${between ? "The next round starts soon." : "It starts when every game of this round is done."}` : "You have no games left. Thanks for playing."}</Quiet>}</Panel>}

    {c.can_run && c.status === "live" && <>
      {between ? <LadderNext sb={sb} c={c} busy={busy} act={act} /> : <NextMatch c={c} noun={noun} canSwap={canSwap} next={next} busy={busy} waiting={live.length + reported.length} onFinish={() => void act(() => finishCompetition(sb, c.id))} onCall={(id, court) => act(() => callMatch(sb, id, court))} onSwap={(id, out) => setSwap({ game: id, out })} />}
      <Scores games={reported} onEdit={setSheet} /><Courts live={live} onEdit={setSheet} /></>}
    {c.can_run && c.status === "finished" && <><Scores games={reported} onEdit={setSheet} /><Courts live={live} onEdit={setSheet} /></>}

    {ladder ? <LadderOrder c={c} userId={userId} /> : <section aria-label="Standings"><FlatTitle>{match ? "Players" : "Standings"}</FlatTitle>
      {!done ? <div className="flex items-center gap-3"><span className="flex shrink-0 -space-x-1.5">{c.entries.slice(0, 4).map((e) => <span key={e.player_id} className="rounded-full" style={{ boxShadow: "0 0 0 2px var(--pp-bg)" }}><Face name={e.name} id={e.player_id} size={36} me={e.player_id === userId} /></span>)}</span>
          <Quiet>{count(c.entries.length, "player")}. Places show after the first confirmed score.</Quiet></div> : <>
        <div aria-hidden="true" className={`${standingGrid} pb-1 text-sm font-semibold`} style={{ color: INK_2 }}><span /><span /><span className="text-center">W–L</span><span className="text-right">Points</span></div>
        <ol>{rows.map((r) => { const me = r.player_id === userId; return <li key={r.player_id} className={`${standingGrid} min-h-[60px] border-t py-2`} style={flatLine}>
          <span className="grid h-8 w-8 place-items-center rounded-full text-[20px] leading-none" style={{ ...numStyle, ...(r.place === 1 && r.played ? { background: ACTION, color: ON_ACTION } : { color: r.played ? INK : INK_2 }) }}>{r.played ? r.place : "–"}</span>
          <span className="flex min-w-0 items-center gap-2.5"><Face name={r.name} id={r.player_id} size={36} me={me} /><span className="min-w-0"><b className="line-clamp-2 break-words text-[15px] leading-tight" style={{ color: INK }}>{r.name}{me ? " (you)" : ""}</b>{r.withdrawn && <span className="block text-sm" style={{ color: INK_2 }}>Left early</span>}</span></span>
          <span className="text-center text-[24px] leading-none" style={{ ...numStyle, color: INK }}><span className="sr-only">{r.won} won, {r.played - r.won} lost</span><span aria-hidden="true">{r.won}–{r.played - r.won}</span></span>
          <span className="text-right text-[15px] font-semibold tabular-nums" style={{ color: r.diff > 0 ? ACCENT_INK : INK_2 }}>{signed(r.diff)}</span></li>; })}</ol>
        <p className="mt-2 text-sm" style={{ color: INK_2 }}>Best share of games won, then point difference. Only confirmed scores count.</p></>}</section>}

    {c.games.length > 0 && <section aria-label="Schedule"><FlatTitle note={rounds.length === 1 ? ladder ? `Round ${rounds[0]}` : `Round ${rounds[0]} of ${of}` : undefined}>{c.status === "finished" ? "Results" : "Schedule"}</FlatTitle>
      <ul className="overflow-hidden rounded-[20px]" style={{ background: "var(--pp-surface)", border: `1px solid ${LINE}` }}>{c.games.filter((g) => rounds.includes(g.round_no)).map((g) => <MatchRow key={g.id} game={g} userId={userId} round={rounds.length > 1}
        onChange={c.can_run && c.status === "live" && g.status === "scheduled" && canSwap(g) ? () => setSwap({ game: g.id, out: "" }) : undefined} />)}</ul>
      {c.status === "live" && of > 1 && <TextButton onClick={() => setAll(!all)}>{all ? "Show only this round" : `Show all ${of} rounds`}</TextButton>}</section>}

    {c.status === "live" && me?.status === "active" && !mine && <TextButton danger disabled={busy} onClick={() => { if (window.confirm(`Leave the ${noun}? Your games left are cancelled. Finished games stay.`)) void act(() => leaveCompetition(sb, c.id, userId)); }}>Leave the {noun}</TextButton>}
    {c.can_run && c.status === "live" && <RunSettings sb={sb} c={c} userId={userId} busy={busy} act={act} left={c.games.length - done - reported.length} />}
    {c.status === "finished" && <LinkButton href={`#/play/${c.day_id}`}>Back to the event</LinkButton>}

    {game && <GameSheet sb={sb} game={game} kind={kind(game)} busy={busy} failed={failed} act={act} userId={userId} onClose={() => setSheet(null)} />}
    {swapGame && <BottomSheet label="Change players" onClose={() => setSwap(null)}>{(shut) => <div className="space-y-3 pb-2">
      <h2 className="text-xl font-extrabold" style={{ color: INK }}>{swapOut ? `Swap ${swapOut.name} with` : "Who do you want to swap?"}</h2>
      {failed}
      {swapOut ? <ul>{swapChoices(swapGame, swapOut.player_id, c.entries, c.games).map((p) => <PickRow key={p.player_id} id={p.player_id} name={p.name} busy={busy} label={`Swap with ${p.name}`}
          detail={p.how === "side" ? "Changes sides" : p.how === "rest" ? "Resting this round" : "They trade games this round"} onClick={() => void act(() => swapMatchPlayer(sb, swapGame.id, swapOut.player_id, p.player_id)).then((ok) => { if (ok) shut(); })} />)}</ul>
        : <Court label={versus(swapGame)} size={swapGame.play_format === "doubles" ? 2 : 1} a={swapGame.players.filter((p) => p.side === "a")} b={swapGame.players.filter((p) => p.side === "b")} onPick={(out) => setSwap({ game: swapGame.id, out })} />}
    </div>}</BottomSheet>}
  </>;
}

/** How many games are likely called first. */
function ahead(c: Competition, mine: Match): string {
  const n = c.games.filter((g) => g.status === "scheduled").indexOf(mine);
  return n === 0 ? "It's next." : `About ${count(n, "game")} before it.`;
}

/** Whoever runs the day sends the next game to a court. Any game whose players are free can go first. */
function NextMatch({ c, noun, canSwap, next, busy, waiting, onFinish, onCall, onSwap }: {
  c: Competition; noun: string; canSwap: (g: Match) => boolean; next: ReturnType<typeof upNext>; busy: boolean; waiting: number; onFinish: () => void; onCall: (id: string, court: number) => Promise<boolean>; onSwap: (id: string, out: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [court, setCourt] = useState<number | null>(null);
  const free = Array.from({ length: c.court_count }, (_, i) => i + 1).filter((n) => !c.busy_courts.includes(n));
  const on = court !== null && free.includes(court) ? court : free[0];
  const ready = next.filter((x) => x.ready).map((x) => x.game);
  const at = Math.max(0, ready.findIndex((g) => g.id === picked));
  const game = ready[at];
  if (!next.length) return <Panel className="space-y-3"><div><h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>{waiting ? "Every game was called" : "All scores are in"}</h2>
    <Quiet>{waiting ? `${count(waiting, "game")} still ${waiting === 1 ? "needs" : "need"} a confirmed score.` : c.kind === "ladder" ? "The next round is almost ready." : "Finish it to show the winner to everyone."}</Quiet></div>
    {!waiting && c.kind !== "ladder" && <PrimaryButton disabled={busy} className="w-full" onClick={onFinish}>Finish the {noun}</PrimaryButton>}</Panel>;
  return <Panel label="Next game">
    <h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>Next game</h2>
    {!game ? <Quiet>The players of the {next.length === 1 ? "last game are" : "games left are"} still on court.</Quiet> : <>
      <Quiet>Round {game.round_no}{canSwap(game) ? " · tap a player to swap" : ""}</Quiet>
      <div className="mt-3"><Court label={versus(game)} size={game.play_format === "doubles" ? 2 : 1} onPick={canSwap(game) ? (out) => onSwap(game.id, out) : undefined}
        a={game.players.filter((p) => p.side === "a")} b={game.players.filter((p) => p.side === "b")} /></div>
      <CallBar free={free} court={on} busy={busy} onCourt={setCourt} onCall={() => void onCall(game.id, on).then((ok) => { if (ok) { setPicked(null); setCourt(null); } })} />
      {ready.length > 1 && <div className="mt-1 text-center"><TextButton onClick={() => setPicked(ready[(at + 1) % ready.length].id)}>Show another game</TextButton></div>}
    </>}
  </Panel>;
}

const mySide = (g: Match, id: string) => g.players.find((p) => p.player_id === id)?.side ?? "a";
const standingGrid = "grid grid-cols-[32px_minmax(0,1fr)_52px_48px] items-center gap-2.5";

/** Who ended the ladder night on top: one player, or two locked partners. */
function tops(c: Competition): string[] {
  const [first, second] = c.entries.filter((e) => e.status === "active").sort((a, b) => (a.position ?? 99) - (b.position ?? 99));
  return [first, second].filter((e) => e && (e === first || (c.pair_mode === "locked" && e.team === first.team))).map((e) => e.player_id);
}
/** The result, first thing on the page when it's over. */
function Winner({ c, leaders, userId }: { c: Competition; leaders: Standing[]; userId: string }) {
  if (!leaders.length) return <Statement as="h1">{c.name} is finished</Statement>;
  const best = leaders[0];
  return <div className="rounded-[26px] p-5 text-center" style={{ background: ACTION, color: ON_ACTION }}>
    <Trophy size={36} strokeWidth={2.25} aria-hidden="true" className="mx-auto" />
    <h1 className="mt-2 text-balance text-[2rem] font-extrabold leading-[1.08] tracking-[-0.03em]">{leaders.length === 1 && best.player_id === userId ? c.kind === "ladder" ? "You finished on top!" : "You won!" : `${leaders.length === 1 ? best.name : names(leaders, " and ")} ${c.kind === "ladder" ? "finished on top" : "won"}`}</h1>
    <p className="mt-1.5 text-base font-semibold">{c.name}</p>
    <p className="mt-3 text-[15px]">{best.won} of {count(best.played, "game")} won, {signed(best.diff)} points</p>
  </div>;
}

function MatchRow({ game: g, userId, round, onChange }: { game: Match; userId: string; /** Name the round when several are listed. */ round: boolean; onChange?: () => void }) {
  const session = g.players.find((p) => p.player_id === userId)?.session_id;
  const scored = (g.status === "confirmed" || g.status === "reported") && g.score_a !== null;
  const mine = playerIn(g, userId);
  const state = g.status === "called" ? `Called to court ${g.court_no}` : g.status === "playing" ? `Playing on court ${g.court_no}` : g.status === "reported" ? "Score to confirm" : session ? "Rate each other" : mine ? "Your game" : null;
  const line = <Scoreline a={g.players.filter((p) => p.side === "a")} b={g.players.filter((p) => p.side === "b")} score={scored ? [g.score_a!, g.score_b!] : null} note={round || onChange || state ? <>{round && `Round ${g.round_no}`}{round && (onChange || state) && " · "}{onChange || (session && scored) ? <span className="font-bold" style={{ color: ACCENT_INK }}>{onChange ? "Change players" : state}</span> : state}</> : undefined} />;
  const box = "flex min-h-[60px] w-full items-center px-4 py-3";
  return <li className="border-t first:border-t-0" style={flatLine}>{session && scored ? <a href={`#/sessions/${session}`} className={`${box} ${pressable}`}>{line}</a>
    : onChange ? <button type="button" aria-label={`Change ${versus(g)}`} onClick={onChange} className={`${box} ${pressable}`}>{line}</button> : <div className={box}>{line}</div>}</li>;
}

function RunSettings({ sb, c, userId, busy, act, left }: Omit<Props, "error"> & { left: number }) {
  const [out, setOut] = useState("");
  const active = c.entries.filter((e) => e.status === "active" && e.player_id !== userId);
  return <section aria-label="Settings" className="space-y-2"><FlatTitle>Settings</FlatTitle>
    {active.length > 0 && <div><label className="block"><span className={labelClass} style={labelStyle}>Someone has to leave?</span>
      <select value={out} disabled={busy} onChange={(e) => {
        const p = active.find((x) => x.player_id === e.target.value);
        if (!p) return;
        setOut(p.player_id);
        if (window.confirm(`Take ${p.name} out? Their games left are cancelled. Finished games stay.`)) void act(() => leaveCompetition(sb, c.id, p.player_id));
        setOut("");
      }} className="min-h-[52px] w-full min-w-0 rounded-[14px] px-3 text-base" style={{ background: "var(--pp-surface)", color: INK, border: "1px solid var(--pp-line-strong)" }}>
        <option value="">Pick a player</option>{active.map((e) => <option key={e.player_id} value={e.player_id}>{e.name}</option>)}</select></label></div>}
    {left > 0 && <TextButton danger disabled={busy} onClick={() => { if (window.confirm(`Finish now? ${count(left, "game")} without a score. Games not started yet are cancelled.`)) void act(() => finishCompetition(sb, c.id)); }}>Finish early</TextButton>}
  </section>;
}
