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
  MIN_PLAYERS, currentRound, fullRounds, makeSchedule, minRounds, minutesNeeded, onCourt, playerIn, signed, standings, swapChoices, upNext, type Match,
} from "../../lib/community/roundRobin";
import { ACCENT_SOFT, INK, INK_2 } from "../theme";
import { Card, Chip, Notice, PrimaryButton, labelClass, labelStyle } from "../shell/primitives";
import { FlatRow, FlatTitle, Statement, flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { BackLink, LinkButton, Quiet, SmallButton, Stepper, TextButton, count, dayLabel, formatText, useAct, useCourtAlert, useLive } from "./shared";
import { LiveGame, OpenScores, skipText } from "./PlayPanel";
import { Courts, GameSheet, Scores } from "./RunPanel";

type Act = (fn: () => Promise<unknown>) => Promise<boolean>;
type Props = { sb: SupabaseClient; c: Competition; userId: string; busy: boolean; error: string; act: Act };
const side = (g: Match, s: "a" | "b") => names(g.players.filter((p) => p.side === s));
const versus = (g: Match) => `${side(g, "a")} against ${side(g, "b")}`;
const timeText = (min: number) => min < 60 ? `${min} minutes` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;

/** One round robin: sign-up, then games and standings, for its players and for whoever runs the day. */
export default function CompetitionPage({ sb, userId }: { sb: SupabaseClient; userId: string }) {
  const { competitionId = "" } = useParams();
  const get = useCallback(() => getCompetition(sb, competitionId), [sb, competitionId]);
  const { data: c, error: stale, load } = useLive<Competition>(get);
  const { busy, error, act } = useAct(load);
  useCourtAlert(!!c?.games.some((g) => g.status === "called" && playerIn(g, userId)));

  if (!c) return <><BackLink href="#/players">Community</BackLink>
    {stale ? <Notice tone="warn">{stale}</Notice> : <p className="text-sm" style={{ color: INK_2 }}>Loading…</p>}</>;
  const props = { sb, c, userId, busy, error, act };
  return <div className="space-y-7">
    <div>
      <BackLink href={`#/play/${c.day_id}`}>Play day</BackLink>
      <p className="text-[15px]" style={{ color: INK_2 }}>{c.club} · {formatText(c.play_format)} · {dayLabel(c.starts_at)}</p>
    </div>
    {stale && <Notice tone="warn">Could not refresh. Showing the last update. {stale}</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {c.status === "signup" ? <SignUp {...props} /> : <Playing {...props} />}
  </div>;
}

function SignUp({ sb, c, userId, busy, act }: Props) {
  const navigate = useNavigate();
  const ids = c.entries.map((e) => e.player_id);
  const full = fullRounds(ids.length), fewest = minRounds(ids.length, c.play_format), missing = MIN_PLAYERS[c.play_format] - ids.length;
  const [picked, setPicked] = useState<number | null>(null);
  const rounds = Math.min(full, Math.max(fewest, picked ?? (c.play_format === "singles" ? full : Math.min(full, 7))));
  const key = ids.join();
  const games = useMemo(() => makeSchedule(key ? key.split(",") : [], c.play_format, rounds), [key, c.play_format, rounds]);
  const inIt = ids.includes(userId);
  const name = (id: string) => c.entries.find((e) => e.player_id === id)!;
  return <>
    <div className="space-y-2">
      <Statement as="h1">{c.name}</Statement>
      <Quiet>{c.play_format === "doubles" ? "You sign up alone and get a new partner every round. Wins count for you, not for a team." : "Everyone plays everyone once."}</Quiet>
    </div>
    {!c.is_queuemaster && (inIt ? <div><Notice>You're signed up. The organizer starts it on the day.</Notice>
        <TextButton disabled={busy} onClick={() => void act(() => leaveCompetition(sb, c.id, userId))}>Take me out</TextButton></div>
      : <PrimaryButton disabled={busy} className="w-full" onClick={() => void act(() => joinCompetition(sb, c.id))}>{busy ? "Saving…" : "Sign up"}</PrimaryButton>)}

    <section aria-label="Players"><FlatTitle note={String(ids.length)}>Signed up</FlatTitle>
      {!ids.length && <Quiet>Nobody yet. Players sign up from their own phones.</Quiet>}
      <ul>{c.entries.map((e) => <li key={e.player_id} className={flatRow} style={flatLine}>
        <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{e.name}{e.player_id === userId ? " (you)" : ""}</b><span className="block text-[15px]" style={{ color: INK_2 }}>{LEVEL_LABELS[e.level]}</span></span>
        {c.can_run && e.player_id !== userId && <SmallButton disabled={busy} label={`Take ${e.name} out`} onClick={() => { if (window.confirm(`Take ${e.name} out of ${c.name}?`)) void act(() => leaveCompetition(sb, c.id, e.player_id)); }}>Take out</SmallButton>}
      </li>)}</ul></section>

    {c.can_run && <Card>
      <h2 className="text-lg font-extrabold" style={{ color: INK }}>Suggested schedule</h2>
      {missing > 0 ? <Quiet>{count(missing, "more player")} needed. {formatText(c.play_format)} needs at least {MIN_PLAYERS[c.play_format]}.</Quiet> : <div className="mt-3 space-y-4">
        <Stepper label="Rounds" value={rounds} min={fewest} max={full} onChange={setPicked} />
        <Quiet>{count(games.length, "game")} on {count(c.court_count, "court")}, about {timeText(minutesNeeded(games, c.court_count))}. {rounds < full ? "With fewer rounds, not everyone meets." : c.play_format === "singles" ? "Everyone plays everyone." : "Everyone has as many different partners as possible."}</Quiet>
        <div><p className={labelClass} style={labelStyle}>Round 1</p>
          <ul className="space-y-1">{games.filter((g) => g.round === 1).map((g) => <li key={g.a.join()} className="text-base" style={{ color: INK }}>{names(g.a.map(name))} <span style={{ color: INK_2 }}>against</span> {names(g.b.map(name))}</li>)}</ul></div>
        <PrimaryButton disabled={busy || c.day_status !== "open"} className="w-full" onClick={() => void act(() => startCompetition(sb, c.id, games))}>{busy ? "Starting…" : "Start the round robin"}</PrimaryButton>
        {c.day_status !== "open" ? <Quiet>Open check-in for the play day first.</Quiet> : <Quiet>Sign-up closes when you start. Doubles partners can still be changed before each game.</Quiet>}
      </div>}
      <TextButton danger disabled={busy} onClick={() => { if (window.confirm(`Cancel ${c.name}? The sign-ups are deleted.`)) void act(async () => { await finishCompetition(sb, c.id); navigate(`/play/${c.day_id}`); }); }}>Cancel this round robin</TextButton>
    </Card>}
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
      : <div><Statement as="h1">{c.status === "finished" ? leaders.length ? `${names(leaders, " and ")} won ${c.name}` : `${c.name} is finished` : c.name}</Statement>
        <p className="mt-2 text-base" style={{ color: INK_2 }}>{c.status === "finished" ? count(done, "game played", "games played") : `Round ${now} of ${of} · ${done} of ${c.games.length} games done`}</p></div>}
    <OpenScores sb={sb} games={played} userId={userId} busy={busy} act={act} />

    {c.status === "live" && me?.status === "active" && !mine && <section aria-label="Your next game"><FlatTitle>Your next game</FlatTitle>
      {myNext ? <><p className="text-base font-bold" style={{ color: INK }}>Round {myNext.round_no}: {versus(myNext)}</p>
        <Quiet>{ahead(c, myNext)} Keep this page open. PicklePro can't send phone notifications yet.</Quiet></>
        : <Quiet>You have no games left. Thanks for playing.</Quiet>}</section>}

    {c.can_run && c.status === "live" && <>
      <NextMatch c={c} next={next} busy={busy} onCall={(id, court) => act(() => callMatch(sb, id, court))} onSwap={(id, out) => setSwap({ game: id, out })} />
      <Scores games={reported} onEdit={setSheet} /><Courts live={live} onEdit={setSheet} /></>}
    {c.can_run && c.status === "finished" && <><Scores games={reported} onEdit={setSheet} /><Courts live={live} onEdit={setSheet} /></>}

    <section aria-label="Standings"><FlatTitle note="won · point difference">Standings</FlatTitle>
      <ol>{rows.map((r) => <li key={r.player_id} className={`${flatRow} ${r.player_id === userId ? "-mx-3 rounded-[12px] px-3" : ""}`} style={r.player_id === userId ? { ...flatLine, width: "auto", background: ACCENT_SOFT } : flatLine}>
        <span className="flex min-w-0 items-center gap-3"><span className="w-7 shrink-0 text-lg font-extrabold tabular-nums" style={{ color: r.played ? INK : INK_2 }}>{r.played ? r.place : "–"}</span>
          <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{r.name}{r.player_id === userId ? " (you)" : ""}</b>{r.withdrawn && <span className="block text-sm" style={{ color: INK_2 }}>Left early</span>}</span></span>
        <span className="flex shrink-0 items-baseline gap-4 tabular-nums"><span className="text-lg font-extrabold" style={{ color: INK }}>{r.won}<span className="text-[15px] font-normal" style={{ color: INK_2 }}> of {r.played}</span></span>
          <span className="w-10 text-right text-[15px]" style={{ color: INK_2 }}>{signed(r.diff)}</span></span>
      </li>)}</ol>
      <p className="mt-2 text-sm" style={{ color: INK_2 }}>Best share of games won first, then point difference. Only confirmed scores count.</p></section>

    <section aria-label="Schedule"><FlatTitle>{c.status === "finished" ? "Results" : "Schedule"}</FlatTitle>
      {rounds.map((r) => <div key={r} className="pb-3"><p className="pb-1 text-[15px] font-bold" style={{ color: INK_2 }}>Round {r}</p>
        <ul>{c.games.filter((g) => g.round_no === r).map((g) => <MatchRow key={g.id} game={g} userId={userId}
          onChange={c.can_run && c.status === "live" && g.status === "scheduled" && g.play_format === "doubles" ? () => setSwap({ game: g.id, out: "" }) : undefined} />)}</ul></div>)}
      {c.status === "live" && of > 1 && <TextButton onClick={() => setAll(!all)}>{all ? "Show only this round" : `Show all ${of} rounds`}</TextButton>}</section>

    {c.status === "live" && me?.status === "active" && !mine && <TextButton danger disabled={busy} onClick={() => { if (window.confirm("Leave the round robin? Your games left are cancelled. Finished games stay in the standings.")) void act(() => leaveCompetition(sb, c.id, userId)); }}>Leave the round robin</TextButton>}
    {c.can_run && c.status === "live" && <RunSettings sb={sb} c={c} userId={userId} busy={busy} act={act} left={c.games.length - done - reported.length} />}
    {c.status === "finished" && <LinkButton href={`#/play/${c.day_id}`}>Back to the play day</LinkButton>}

    {game && <GameSheet sb={sb} game={game} kind={kind(game)} busy={busy} failed={failed} act={act} onClose={() => setSheet(null)} />}
    {swapGame && <BottomSheet label="Change players" onClose={() => setSwap(null)}>{(shut) => <div className="space-y-3 pb-2">
      <h2 className="text-xl font-extrabold" style={{ color: INK }}>{swapOut ? `Swap ${swapOut.name} with` : "Who do you want to swap?"}</h2>
      {failed}
      <ul>{swapOut ? swapChoices(swapGame, swapOut.player_id, c.entries, c.games).map((p) => <li key={p.player_id} className={flatRow} style={flatLine}>
          <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{p.name}</b><span className="block text-sm" style={{ color: INK_2 }}>{p.how === "side" ? "Change sides" : p.how === "rest" ? "Resting this round" : "They trade games this round"}</span></span>
          <SmallButton disabled={busy} label={`Swap with ${p.name}`} onClick={() => void act(() => swapMatchPlayer(sb, swapGame.id, swapOut.player_id, p.player_id)).then((ok) => { if (ok) shut(); })}>Choose</SmallButton></li>)
        : swapGame.players.map((p) => <li key={p.player_id} className={flatRow} style={flatLine}>
          <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{p.name}</b><span className="block text-sm" style={{ color: INK_2 }}>Side {p.side === "a" ? 1 : 2}</span></span>
          <SmallButton label={`Swap ${p.name}`} onClick={() => setSwap({ game: swapGame.id, out: p.player_id })}>Swap</SmallButton></li>)}</ul>
    </div>}</BottomSheet>}
  </>;
}

/** How many games are likely called first. */
function ahead(c: Competition, mine: Match): string {
  const n = c.games.filter((g) => g.status === "scheduled").indexOf(mine);
  return n === 0 ? "It's next." : `About ${count(n, "game")} before it.`;
}

/** Whoever runs the day sends the next game to a court. Any game whose players are free can go first. */
function NextMatch({ c, next, busy, onCall, onSwap }: {
  c: Competition; next: ReturnType<typeof upNext>; busy: boolean; onCall: (id: string, court: number) => Promise<boolean>; onSwap: (id: string, out: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [court, setCourt] = useState<number | null>(null);
  const free = Array.from({ length: c.court_count }, (_, i) => i + 1).filter((n) => !c.busy_courts.includes(n));
  const on = court !== null && free.includes(court) ? court : free[0];
  const ready = next.filter((x) => x.ready).map((x) => x.game);
  const at = Math.max(0, ready.findIndex((g) => g.id === picked));
  const game = ready[at];
  if (!next.length) return <Card><h2 className="text-lg font-extrabold" style={{ color: INK }}>Every game was called</h2><Quiet>Finish the round robin below once all scores are in.</Quiet></Card>;
  return <Card>
    <h2 className="text-lg font-extrabold" style={{ color: INK }}>Next game</h2>
    {!game ? <Quiet>The players of the {next.length === 1 ? "last game are" : "games left are"} still on court.</Quiet> : <>
      <Quiet>Round {game.round_no}</Quiet>
      {(["a", "b"] as const).map((s, i) => <div key={s} className={i ? "mt-2" : "mt-3"}><p className="text-sm font-bold" style={{ color: INK_2 }}>Side {i + 1}</p>
        <ul>{game.players.filter((p) => p.side === s).map((p) => <li key={p.player_id} className="flex min-h-[48px] items-center justify-between gap-3"><b className="min-w-0 truncate text-base" style={{ color: INK }}>{p.name}</b>
          {game.play_format === "doubles" && <SmallButton label={`Swap ${p.name}`} onClick={() => onSwap(game.id, p.player_id)}>Swap</SmallButton>}</li>)}</ul></div>)}
      {free.length > 1 && <div className="mt-3"><p className={labelClass} style={labelStyle}>Court</p>
        <div className="flex flex-wrap gap-2">{free.map((n) => <Chip key={n} className="min-w-[52px] justify-center" label={`Court ${n}`} selected={n === on} onClick={() => setCourt(n)}>{n}</Chip>)}</div></div>}
      <PrimaryButton disabled={busy || on === undefined} className="mt-4 w-full" onClick={() => void onCall(game.id, on).then((ok) => { if (ok) { setPicked(null); setCourt(null); } })}>{on === undefined ? "Waiting for a free court" : busy ? "Calling…" : `Call to court ${on}`}</PrimaryButton>
      {ready.length > 1 && <TextButton onClick={() => setPicked(ready[(at + 1) % ready.length].id)}>Show another game</TextButton>}
    </>}
  </Card>;
}

function MatchRow({ game: g, userId, onChange }: { game: Match; userId: string; onChange?: () => void }) {
  const session = g.players.find((p) => p.player_id === userId)?.session_id;
  const scored = (g.status === "confirmed" || g.status === "reported") && g.score_a !== null;
  const state = g.status === "called" ? `Called to court ${g.court_no}` : g.status === "playing" ? `On court ${g.court_no}` : g.status === "reported" ? "Score to confirm" : session ? "In your Sessions" : null;
  if (session && scored) return <li><FlatRow title={`${side(g, "a")} ${g.score_a}–${g.score_b} ${side(g, "b")}`} detail="In your Sessions, where you can rate each other" href={`#/sessions/${session}`} /></li>;
  return <li className={flatRow} style={flatLine}><span className="min-w-0"><span className="block text-base" style={{ color: INK }}>
    {scored ? <b>{side(g, "a")} {g.score_a}–{g.score_b} {side(g, "b")}</b> : <><b>{side(g, "a")}</b> <span style={{ color: INK_2 }}>against</span> <b>{side(g, "b")}</b></>}</span>
    {state && <span className="block text-[15px]" style={{ color: INK_2 }}>{state}</span>}</span>
    {onChange && <SmallButton label={`Change ${versus(g)}`} onClick={onChange}>Change</SmallButton>}</li>;
}

function RunSettings({ sb, c, userId, busy, act, left }: Omit<Props, "error"> & { left: number }) {
  const [out, setOut] = useState("");
  const active = c.entries.filter((e) => e.status === "active" && e.player_id !== userId);
  return <section aria-label="Round robin settings" className="space-y-2"><FlatTitle>Round robin settings</FlatTitle>
    {active.length > 0 && <div><label className="block"><span className={labelClass} style={labelStyle}>Someone has to leave?</span>
      <select value={out} disabled={busy} onChange={(e) => {
        const p = active.find((x) => x.player_id === e.target.value);
        if (!p) return;
        setOut(p.player_id);
        if (window.confirm(`Take ${p.name} out? Their games left are cancelled. Finished games stay in the standings.`)) void act(() => leaveCompetition(sb, c.id, p.player_id));
        setOut("");
      }} className="min-h-[52px] w-full min-w-0 rounded-[14px] px-3 text-base" style={{ background: "var(--pp-surface)", color: INK, border: "1px solid var(--pp-line-strong)" }}>
        <option value="">Pick a player</option>{active.map((e) => <option key={e.player_id} value={e.player_id}>{e.name}</option>)}</select></label></div>}
    <TextButton danger={left > 0} disabled={busy} onClick={() => { if (!left || window.confirm(`Finish now? ${count(left, "game")} without a score. Games not started yet are cancelled.`)) void act(() => finishCompetition(sb, c.id)); }}>{left ? "Finish early" : "Finish the round robin"}</TextButton>
  </section>;
}
