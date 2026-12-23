import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ChevronDown } from "lucide-react";
import { getProfile, type PlayerProfile } from "../../lib/api/profile";
import { listJournalSummaries } from "../../lib/api/capture";
import { listMyPeerRatings } from "../../lib/api/partners";
import { addGoal, closeGoal, listGoals } from "../../lib/api/goals";
import { listCourtTests } from "../../lib/api/courtTests";
import { SELF_SKILLS, SKILL_INFO, type ErrorLevel } from "../../lib/coaching/selfAssessment";
import { daysSince, goalWeeks, weeksLabel } from "../../lib/coaching/goals";
import { goalDue, goalSentence, goalState, MAX_ACTIVE_GOALS, suggestGoals, type NewGoal, type PlayerGoal } from "../../lib/coaching/trackGoals";
import { ratingTrend, sessionRating, skillLevels, TRACK_LABELS, TRACKS, type Track, type TrackRating } from "../../lib/coaching/tracks";
import { pausedDays } from "../../lib/coaching/injury";
import { RecoveryCard, useInjury } from "../recovery/RecoveryCard";
import { PickleGrowthCard } from "./PickleGrowthCard";
import { pickleJar, weeklyQuests, type JarSession } from "../../lib/coaching/brineJar";
import { localDate } from "../../lib/coaching/sessionNames";
import { deriveAnalysisState } from "../../lib/analysis/state";
import { readPlanTicks } from "../selfAssessment/planTicks";
import { buildPoints, gameResults } from "../../lib/coaching/progressStats";
import { CLEAR_GAP, insightHeadline, readinessInsights, type InsightLine, type JournalEntry } from "../../lib/coaching/readinessInsights";
import { lastTestedOn, type CourtTestRow } from "../../lib/coaching/baselineTests";
import {
  ACCENT_INK, ACTION, ACTION_SOFT, BORDER, CHECK, CHECK_FILL, HERO, INK, INK_2, INK_3, ON_ACTION, ON_CHECK,
  SURFACE_2, WARN, WHITE_SUB,
} from "../theme";
import { Notice, cardStyle, numStyle, pressable } from "../shell/primitives";
import { FlatRow, FlatTitle, Statement, flatLine, flatRow } from "../shell/flat";
import { PillTrack } from "../shell/PillTrack";
import { useSessionsData } from "../sessions/sessionUi";
import { sessionKind } from "../../lib/api/types";

const TRACK_KEY = "picklepro.progress.track";

function readTrack(): Track {
  try {
    return window.localStorage.getItem(TRACK_KEY) === "practice" ? "practice" : "competition";
  } catch {
    return "competition";
  }
}

const shortDate = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "";

const ERROR_STYLE: Record<ErrorLevel, { height: number; color: string; label: string }> = {
  many: { height: 44, color: WARN, label: "Many" },
  some: { height: 28, color: ACTION, label: "Some" },
  few: { height: 14, color: CHECK, label: "Few" },
};

/** Other players' average rating by session, as a labelled line. */
function Trend({ points }: { points: { date: string; value: number }[] }) {
  const w = 330, top = 34, base = 118;
  const all = points.map((p) => p.value);
  // At least 0.8 of a point tall, so a tiny change never looks like a big jump.
  const mid = (Math.min(...all) + Math.max(...all)) / 2, half = Math.max(0.4, (Math.max(...all) - Math.min(...all)) / 2);
  const y = (v: number) => base - ((v - (mid - half)) / (half * 2)) * (base - top);
  const x = (i: number) => 24 + (i / Math.max(1, points.length - 1)) * (w - 48);
  const lastIndex = points.length - 1;
  const labelled = (i: number) => points.length <= 5 || i === 0 || i === lastIndex;
  return <svg className="block h-auto w-full max-w-xl" viewBox={`0 0 ${w} 166`} role="img"
    aria-label={`Average rating by session: ${points.map((p) => `${shortDate(p.date)} ${p.value.toFixed(1)}`).join(", ")}`}>
    <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")} fill="none" stroke={CHECK} strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" />
    {points.map((p, i) => <g key={i}>
      <circle cx={x(i)} cy={y(p.value)} r={i === lastIndex ? 9 : 5.5} fill={CHECK} />
      {labelled(i) && <>
        <text x={x(i)} y={y(p.value) - 15} textAnchor="middle" fill={INK} style={{ ...numStyle, fontSize: i === lastIndex ? 26 : 18 }}>{p.value.toFixed(1)}</text>
        <text x={x(i)} y={162} textAnchor="middle" fill={INK_2} fontSize={13} fontWeight={500}>{shortDate(p.date)}</text>
      </>}
    </g>)}
  </svg>;
}

/** Win rate as a ring, like Design B's win-rate tile. */
function Ring({ percent }: { percent: number }) {
  const r = 20, c = 2 * Math.PI * r;
  return <svg width="52" height="52" viewBox="0 0 52 52" aria-hidden="true" className="shrink-0">
    <circle cx="26" cy="26" r={r} fill="none" stroke="rgba(12,22,17,.18)" strokeWidth="7" />
    <circle cx="26" cy="26" r={r} fill="none" stroke={ACTION} strokeWidth="7" strokeLinecap="round"
      strokeDasharray={`${(percent / 100) * c} ${c}`} transform="rotate(-90 26 26)" />
  </svg>;
}

/** Detail screens behind the overview's rows (Progress v2, 22 Nov: short overview, details on tap). */
const VIEWS = ["goals", "games", "jar", "habits", "checkins", "history"] as const;
type View = (typeof VIEWS)[number];

const primary = `flex min-h-[52px] w-full items-center justify-center rounded-full px-4 text-center text-base font-extrabold ${pressable}`;
const primaryStyle = { background: ACTION, color: ON_ACTION };

/** Before & after as pairs (Progress pick A): two bars for games won and an honest label. */
const PAIR_TITLES: Record<string, string> = { sleep: "Sleep", ready: "Feeling ready", warmup: "Warm-up" };
function HabitPair({ yes, no }: { yes: InsightLine; no: InsightLine }) {
  const gap = Number(yes.value) - Number(no.value);
  const id = yes.id.slice(0, -4);
  const row = (l: InsightLine, strong: boolean) => <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_44px] items-center gap-2 text-[13px]">
    <span className="truncate" style={{ color: INK_2 }}>{l.label} <span style={{ color: INK_3 }}>({l.count})</span></span>
    <span className="relative h-2 rounded-full" style={{ background: SURFACE_2 }}>
      <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${l.value}%`, background: strong ? CHECK : INK_3 }} /></span>
    <span className="text-right" style={{ ...numStyle, color: INK }}>{l.value}%</span>
  </div>;
  return <li className="space-y-1.5 border-t py-3 first:border-t-0" style={{ borderColor: BORDER }}>
    <div className="flex items-center justify-between gap-2">
      <b className="text-sm" style={{ color: INK }}>{PAIR_TITLES[id] ?? id}</b>
      <span className="rounded-full px-2 py-0.5 text-xs font-bold" style={{ background: SURFACE_2, color: Math.abs(gap) < CLEAR_GAP ? INK_3 : gap > 0 ? ACCENT_INK : WARN }}>
        {Math.abs(gap) < CLEAR_GAP ? "too close to call" : `${gap > 0 ? "+" : "−"}${Math.abs(gap)}% with it`}</span>
    </div>
    {row(yes, gap >= 0)}{row(no, gap < 0)}
  </li>;
}

type GoalRow = { goal: PlayerGoal; label: string; detail: string; fraction: number; reached: boolean; due: string; late: boolean };

/** One active goal: how far it has come and when it's due. */
function GoalItem({ row, paused, action }: { row: GoalRow; paused: boolean; action?: ReactNode }) {
  return <li className="border-t py-3" style={flatLine}>
    <div className="flex items-baseline justify-between gap-3">
      <b className="text-base" style={{ color: INK }}>{row.label}</b>
      <span className="shrink-0 text-[15px]" style={{ color: row.reached ? ACCENT_INK : INK_2 }}>
        {row.reached ? "Reached" : paused ? "Paused" : row.late ? `Ended ${shortDate(row.due)}` : `Due ${shortDate(row.due)}`}</span>
    </div>
    <div role="progressbar" aria-label={`${row.label} goal`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(row.fraction * 100)}
      className="relative mt-2 h-2.5 overflow-hidden rounded-full" style={{ background: SURFACE_2 }}>
      <span className="absolute inset-0 origin-left rounded-full transition-transform duration-500 ease-out motion-reduce:transition-none" style={{ transform: `scaleX(${row.fraction})`, background: CHECK }} /></div>
    <div className="flex items-center justify-between gap-3"><p className="mt-1.5 text-[15px]" style={{ color: INK_2 }}>{row.detail}</p>{action}</div>
  </li>;
}

export default function ProgressPage({ sb, userId }: { sb: SupabaseClient; userId?: string }) {
  const { items, assessments, error } = useSessionsData(sb);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [journal, setJournal] = useState<Map<string, JournalEntry>>(new Map());
  const [ratings, setRatings] = useState<TrackRating[] | null>(null);
  const [courtTests, setCourtTests] = useState<CourtTestRow[] | null>(null);
  /** undefined while loading; null when the database has no goals table yet (update 18). */
  const [goals, setGoals] = useState<PlayerGoal[] | null | undefined>(undefined);
  const [goalBusy, setGoalBusy] = useState(false);
  const [goalError, setGoalError] = useState("");
  const [track, setTrackState] = useState<Track>(readTrack);
  const [searchParams] = useSearchParams();
  const viewParam = searchParams.get("view");
  const view = VIEWS.includes(viewParam as View) ? (viewParam as View) : null;

  useEffect(() => {
    let active = true;
    // Each part is optional: a failed lookup only hides its own section.
    if (userId) getProfile(sb, userId).then((p) => { if (active) setProfile(p); }).catch(() => {});
    listJournalSummaries(sb).then((j) => { if (active) setJournal(j); }).catch(() => {});
    listCourtTests(sb).then((c) => { if (active) setCourtTests(c); }).catch(() => { if (active) setCourtTests(null); });
    listGoals(sb).then((g) => { if (active) setGoals(g); }).catch(() => { if (active) setGoals(null); });
    if (userId) listMyPeerRatings(sb, userId).then((r) => { if (active) setRatings(r); }).catch(() => { if (active) setRatings([]); });
    else setRatings([]);
    return () => { active = false; };
  }, [sb, userId]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [view]);

  const setTrack = (next: Track) => {
    setTrackState(next);
    setGoalError("");
    try { window.localStorage.setItem(TRACK_KEY, next); } catch { /* private window: keep it for this visit only */ }
  };

  const allPoints = useMemo(() => buildPoints((items ?? []).map((i) => i.session), assessments), [items, assessments]);
  const points = useMemo(() => allPoints.filter((p) => p.track === track), [allPoints, track]);
  const results = useMemo(() => gameResults(points), [points]);
  const insights = useMemo(() => readinessInsights(points, journal), [points, journal]);
  const levels = useMemo(() => skillLevels(ratings ?? [], track, profile?.baseline_ratings), [ratings, track, profile]);
  const trend = useMemo(() => ratingTrend(ratings ?? [], allPoints, track).slice(-10), [ratings, allPoints, track]);
  const injury = useInjury(sb);
  const today = localDate();
  const goalLength = goalWeeks(profile?.goal_weeks);
  const goalRows: GoalRow[] = useMemo(() => (goals ?? []).filter((g) => g.track === track && g.status === "active").map((goal) => {
    // Days in recovery mode push the due date back.
    const due = goalDue(goal.due_on, 0, pausedDays(injury.periods, goal.starts_on));
    return { goal, ...goalState(goal, levels, courtTests ?? []), due, late: due < today };
  }), [goals, track, levels, courtTests, injury.periods, today]);
  // Games logged from an accepted buddy session (buddy-match update).
  const withBuddies = useMemo(() => (items ?? []).filter((i) => i.session.buddy_request_id && sessionKind(i.session) !== "solo").length, [items]);

  if ((items === null || ratings === null || goals === undefined) && !error) return <p className="text-sm" style={{ color: WHITE_SUB }}>Loading…</p>;

  const kindWord = track === "competition" ? "game" : "practice";
  const analyzed = new Set((items ?? []).filter((i) => deriveAnalysisState({ video: i.video, job: i.job, result: i.result }) === "completed").map((i) => i.session.id));
  const jarSessions: JarSession[] = points.map((p) => ({ date: p.date, checkedIn: p.checkedIn, overall: sessionRating(ratings ?? [], p.sessionId),
    analyzed: analyzed.has(p.sessionId), planSteps: readPlanTicks(p.sessionId).length }));
  const jar = pickleJar(jarSessions);
  const quests = weeklyQuests(jarSessions, today);
  const questsDone = quests.filter((q) => q.done).length;
  const waiting = points.filter((p) => !p.checkedIn).reverse();
  const old = allPoints.filter((p) => p.overall != null).reverse();
  const showResults = results.record || results.gamesWon || results.errors;
  const headline = insightHeadline(insights.lines);
  const pairs = insights.lines.filter((l) => l.id.endsWith("-yes"))
    .flatMap((yes) => { const no = insights.lines.find((l) => l.id === `${yes.id.slice(0, -4)}-no`); return no ? [[yes, no] as const] : []; });
  const lastTest = courtTests ? lastTestedOn(courtTests) : null;
  const retestIn = lastTest ? goalLength * 7 - (daysSince(lastTest) ?? 0) : null;
  const rated = SELF_SKILLS.filter((s) => levels[s]?.from === "players");
  const unrated = SELF_SKILLS.filter((s) => levels[s]?.from !== "players");
  const start = profile?.baseline_ratings ?? {};
  const latestGame = [...points].reverse().find((p) => p.kind !== "solo");
  const latest = points.at(-1);

  const tabs = <PillTrack role="group" aria-label="Show" activeIndex={TRACKS.indexOf(track)} className="grid grid-cols-2 gap-1 rounded-full p-1" style={{ background: HERO }}>
    {TRACKS.map((t) => <button key={t} type="button" aria-pressed={track === t} onClick={() => setTrack(t)}
      className={`min-h-[44px] rounded-full text-sm font-bold ${track === t ? "pill-on" : ""} ${pressable}`}
      style={track === t ? undefined : { color: "#c6d3ca" }}>{TRACK_LABELS[t]}</button>)}
  </PillTrack>;
  const card = { ...cardStyle, borderTop: `4px solid ${CHECK}` };

  async function changeGoals(action: () => Promise<unknown>) {
    setGoalBusy(true);
    setGoalError("");
    try {
      await action();
      setGoals(await listGoals(sb));
    } catch (e) {
      setGoalError(e instanceof Error ? e.message : String(e));
    } finally {
      setGoalBusy(false);
    }
  }
  const setGoal = (g: NewGoal) => changeGoals(() => addGoal(sb, g, today, goalDue(today, goalLength)));

  // ── Detail screens ──────────────────────────────────────────────────────
  if (view) {
    const titles: Record<View, string> = { goals: "Your goals", games: "Games and results", jar: "Pickle's jar", habits: "Sleep and warm-ups", checkins: "Check-ins to do", history: "Your old ratings" };
    const suggestions = suggestGoals(track, levels, courtTests ?? [], goals ?? []);
    const full = goalRows.length >= MAX_ACTIVE_GOALS;
    return <div className="space-y-5">
      <a href="#/progress" className="inline-flex min-h-[44px] items-center gap-1 text-[15px] font-semibold" style={{ color: ACCENT_INK }}>‹ Progress</a>
      <h1 className="text-2xl font-extrabold" style={{ color: INK }}>{titles[view]}</h1>
      {view !== "history" && tabs}

      {view === "goals" && (goals == null ? <Notice tone="info">Goals for each track need database update 18.</Notice> : <div className="space-y-7">
        {goalError && <Notice tone="error">{goalError}</Notice>}
        <section aria-label={`${TRACK_LABELS[track]} goals`}>
          <FlatTitle note={`${goalRows.length} of ${MAX_ACTIVE_GOALS}`}>{TRACK_LABELS[track]} goals</FlatTitle>
          {goalRows.length > 0 ? <ul className="border-b" style={flatLine}>{goalRows.map((row) => <GoalItem key={row.goal.id} row={row} paused={!!injury.open}
            action={<button type="button" disabled={goalBusy} aria-label={row.reached ? `Finish the ${row.label} goal` : `End the ${row.label} goal`}
              onClick={() => { if (row.reached || window.confirm(`End your ${row.label.toLowerCase()} goal?`)) void changeGoals(() => closeGoal(sb, row.goal.id, row.reached ? "reached" : "ended")); }}
              className={`min-h-[44px] shrink-0 px-1 text-[15px] font-bold ${pressable}`} style={{ color: ACCENT_INK }}>{row.reached ? "Finish" : "End goal"}</button>} />)}</ul>
            : <p className="text-base" style={{ color: INK_2 }}>No {track} goals yet.</p>}
          {goalRows.length > 0 && <p className="mt-2 text-sm" style={{ color: INK_3 }}>{track === "competition" ? "Counted from other players' ratings." : "Counted from your court tests."}</p>}
        </section>
        {!full && <section aria-label="Pick a goal">
          <FlatTitle note={weeksLabel(goalLength)}>Pick a goal</FlatTitle>
          {suggestions.length > 0 ? <ul className="border-b" style={flatLine}>{suggestions.map((g) => {
            const s = goalState(g, {}, []);
            return <li key={g.skill} className="flex min-h-[60px] items-center justify-between gap-3 border-t py-2" style={flatLine}>
              <span className="min-w-0"><b className="block text-base" style={{ color: INK }}>{s.label}</b><span className="block text-[15px]" style={{ color: INK_2 }}>{s.detail}</span></span>
              <button type="button" disabled={goalBusy} aria-label={`Set the ${s.label} goal`} onClick={() => void setGoal(g)}
                className={`min-h-[44px] shrink-0 rounded-full px-5 text-[15px] font-extrabold disabled:opacity-50 ${pressable}`} style={primaryStyle}>Set</button>
            </li>;
          })}</ul> : track === "practice"
            ? <p className="text-base" style={{ color: INK_2 }}>Practice goals are counted at the court. <a href="#/tests" className="inline-flex min-h-[44px] items-center font-bold underline" style={{ color: ACCENT_INK }}>Do a court test</a> to get one.</p>
            : <p className="text-base" style={{ color: INK_2 }}>Ask a player to rate a game and your goals show up here.</p>}
          <a href="#/settings" className="inline-flex min-h-[44px] items-center text-[15px] font-bold underline" style={{ color: ACCENT_INK }}>Change goal length</a>
        </section>}
      </div>)}

      {view === "games" && (showResults ? <section aria-label="Game results" className="grid grid-cols-2 gap-3">
        <div className="flex min-w-0 flex-col gap-1.5 rounded-[22px] p-3.5" style={{ background: CHECK_FILL, color: ON_CHECK }}>
          <p className="text-sm font-bold">Win rate</p>
          <div className="flex items-center gap-2.5">
            {results.record && <Ring percent={results.record.rate} />}
            <span className="min-w-0"><span className="block text-[34px] leading-none" style={numStyle}>{results.record ? `${results.record.rate}%` : "—"}</span>
              <span className="mt-1 block text-sm">{results.record ? `${results.record.won} won · ${results.record.lost} lost` : "Add results"}</span></span>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 rounded-[22px] p-3.5" style={{ background: "color-mix(in srgb, var(--pp-green) 16%, var(--pp-surface))", border: "1px solid color-mix(in srgb, var(--pp-green) 30%, var(--pp-line))" }}>
          <p className="text-sm font-bold" style={{ color: ACCENT_INK }}>Unforced errors</p>
          {results.errors ? <>
            <div role="img" aria-label={`Unforced errors over the last ${results.errors.levels.length} games: ${results.errors.levels.join(", ")}`}
              className="flex h-12 items-end gap-1">
              {results.errors.levels.map((level, i) => <i key={i} className="flex-1 rounded-[5px]"
                style={{ height: ERROR_STYLE[level].height, background: ERROR_STYLE[level].color }} />)}
            </div>
            <p className="text-sm" style={{ color: INK_2 }}>{ERROR_STYLE[results.errors.latest].label} now{results.errors.first !== results.errors.latest ? `, was ${results.errors.first}` : ""} · fewer is better</p>
          </> : <p className="text-sm" style={{ color: INK_2 }}>Check in after a game to see them here.</p>}
        </div>
        <div className="col-span-2 flex items-center gap-3 rounded-[22px] p-3.5" style={{ ...cardStyle, borderTop: `4px solid ${ACTION}` }}>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold" style={{ color: ACCENT_INK }}>Games won</span>
            <span className="mt-1 block text-[30px] leading-none" style={numStyle}>{results.gamesWon ? <>{results.gamesWon.won}<span className="text-lg" style={{ color: INK_3 }}>/{results.gamesWon.played}</span></> : "—"}</span>
          </span>
          <span className="text-right text-sm" style={{ color: INK_2 }}>
            {results.gamesWon?.before ? `Was ${results.gamesWon.before.won}/${results.gamesWon.before.played}` : results.gamesWon ? "Recent games" : "Add game counts"}
            <br />last {Math.min(8, points.filter((p) => p.kind !== "solo").length)} games{withBuddies > 0 ? ` · ${withBuddies} with a buddy` : ""}</span>
        </div>
      </section> : <p className="rounded-[14px] px-3 py-2.5 text-sm" style={{ background: SURFACE_2, color: INK_2 }}>
        Add Won/Lost or unforced errors to 2 games to see your results here.</p>)}

      {view === "jar" && <PickleGrowthCard jar={jar} quests={quests} kindWord={kindWord} planHref={latest ? `#/sessions/${latest.sessionId}?tab=plan` : null} />}

      {view === "habits" && <section aria-label="Before and after your games" className="rounded-[20px] p-4" style={card}>
        <p className="text-xs" style={{ color: INK_3 }}>How often you win with and without each habit.</p>
        {pairs.length > 0 ? <ul className="mt-1.5">{pairs.map(([yes, no]) => <HabitPair key={yes.id} yes={yes} no={no} />)}</ul>
          : <p className="mt-2 text-sm" style={{ color: INK_2 }}>Add your sleep and warm-up before a few {kindWord === "practice" ? "practices" : "games"} to see patterns.</p>}
        {insights.recoveryNote && <p className="mt-2 rounded-[14px] px-3 py-2.5 text-[13px] leading-snug" style={{ background: ACTION_SOFT, color: INK }}>
          <b style={{ color: ACCENT_INK }}>Recovery:</b> {insights.recoveryNote}</p>}
        <p className="mt-2 text-xs" style={{ color: INK_3 }}>Patterns in your own entries, not medical advice.</p>
      </section>}

      {view === "checkins" && <section aria-label="Check-ins to do">
        {waiting.length ? <ul className="border-b" style={flatLine}>{waiting.slice(0, 10).map((p) => <li key={p.sessionId}>
          <FlatRow title={p.title} detail={shortDate(p.date)} href={`#/sessions/${p.sessionId}?tab=plan`} /></li>)}</ul>
          : <p className="text-base" style={{ color: INK_2 }}>All caught up.</p>}
      </section>}

      {view === "history" && <section aria-label="Your old ratings" className="space-y-3">
        <p className="text-base" style={{ color: INK_2 }}>What you rated yourself before check-ins replaced it. Kept to look back on. It doesn't count toward goals or progress.</p>
        <ul className="border-b" style={flatLine}>{old.map((p) => <li key={p.sessionId}><a href={`#/sessions/${p.sessionId}?tab=plan`} className={`${flatRow} ${pressable}`} style={flatLine}>
          <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{p.title}</b><span className="block text-[15px]" style={{ color: INK_2 }}>{shortDate(p.date)}</span></span>
          <span className="shrink-0 text-2xl leading-none" style={{ ...numStyle, color: INK_2 }}>{p.overall!.toFixed(1)}</span></a></li>)}</ul>
      </section>}
    </div>;
  }

  // ── Overview ("Next Up" look): one sentence, the goals, each skill, then rows for the rest ──
  const change = trend.length > 1 ? Math.round((trend[trend.length - 1].value - trend[0].value) * 10) / 10 : null;
  const statement = injury.open && goalRows.length ? "Your goals are paused while you recover."
    : goalSentence(goalRows)
    ?? (change != null ? change === 0 ? `Holding steady at ${trend[0].value.toFixed(1)}.` : `You’re ${change > 0 ? "up" : "down"} ${Math.abs(change).toFixed(1)} since your first rating.`
      : trend.length ? `Players rate you ${trend[0].value.toFixed(1)} so far.`
      : track === "practice" ? lastTest ? "Pick a practice goal to aim for." : "Do a court test to start your practice goals."
      : points.length ? "Ask a player to rate a game." : "Log a game to get started.");
  const note = rated.length ? `From other players’ ratings in ${track === "competition" ? "competition games" : "practice"}.`
    : track === "practice" ? "Practice is counted with court tests, kept apart from your games."
    : "Your level comes from the people you play with, not from rating yourself.";
  const canSetGoal = goals != null && goalRows.length < MAX_ACTIVE_GOALS && suggestGoals(track, levels, courtTests ?? [], goals).length > 0;
  // One next step: a game to log, a goal to set, a rating or court test to get.
  const next = !points.length ? { href: "#/new", label: track === "competition" ? "Log a game" : "Log a practice" }
    : canSetGoal && !goalRows.length ? { href: "#/progress?view=goals", label: "Set a goal" }
    : track === "practice" ? { href: "#/tests", label: lastTest ? "Do a court test" : "Do your first court test" }
    : latestGame ? { href: `#/sessions/${latestGame.sessionId}?tab=video&ask=1`, label: "Ask for a rating" }
    : { href: "#/new", label: "Log a game" };

  return (
    <div className="space-y-7">
      <div className="space-y-5">
        {tabs}
        {error && <Notice tone="error">{error}</Notice>}
        {injury.open && <RecoveryCard sb={sb} injury={injury.open} onChanged={() => void injury.reload()} showPlan={false} />}
      </div>

      <div className="space-y-7 lg:grid lg:grid-cols-2 lg:items-start lg:gap-12 lg:space-y-0">
        <div className="space-y-7">
          <section aria-label={`${TRACK_LABELS[track]} progress`}>
            <Statement as="h1">{statement}</Statement>
            <p className="mt-2 text-[15px] leading-snug" style={{ color: INK_2 }}>{note}</p>
            {trend.length >= 2 && <div className="mt-3"><Trend points={trend} /></div>}
          </section>

          {goalRows.length > 0 && <section aria-label="Your goals">
            <FlatTitle note={<a href="#/progress?view=goals" className="inline-flex min-h-[44px] items-center font-bold" style={{ color: ACCENT_INK }}>Change</a>}>Your goals</FlatTitle>
            <ul>{goalRows.map((row) => <GoalItem key={row.goal.id} row={row} paused={!!injury.open} />)}</ul>
          </section>}

          {(rated.length > 0 || Object.keys(start).length > 0) && <section aria-label="By skill">
            <FlatTitle note={rated.length ? "Start → now" : undefined}>By skill</FlatTitle>
            <ul>{rated.map((skill) => {
              const now = levels[skill]!.value, from = start[skill];
              return <li key={skill} className={flatRow} style={flatLine}>
                <span className="text-base font-bold" style={{ color: INK }}>{SKILL_INFO[skill].label}</span>
                <span className="shrink-0 text-[28px] leading-none" style={{ ...numStyle, color: from == null || now === from ? INK : now > from ? ACCENT_INK : WARN }}>
                  {from != null && <>{from}<span aria-hidden="true"> → </span><span className="sr-only"> to </span></>}{now}</span>
              </li>;
            })}</ul>
            <details className="group border-y" style={flatLine}>
              <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 text-base font-bold [&::-webkit-details-marker]:hidden" style={{ color: ACCENT_INK }}>
                {unrated.length} {unrated.length === 1 ? "skill" : "skills"} not rated yet
                <ChevronDown size={20} aria-hidden="true" className="shrink-0 transition-transform duration-200 ease-out group-open:rotate-180 motion-reduce:transition-none" /></summary>
              <ul className="pb-2">{unrated.map((skill) => <li key={skill} className="flex min-h-[40px] items-center justify-between gap-3 text-[15px]" style={{ color: INK }}>
                <span>{SKILL_INFO[skill].label}</span><span style={{ color: INK_2 }}>{start[skill] != null ? `Started at ${start[skill]}` : "No start level"}</span></li>)}</ul>
            </details>
          </section>}
        </div>

        <div className="space-y-7">
          <section aria-label="More" className="border-b" style={flatLine}>
            {goalRows.length === 0 && <FlatRow href="#/progress?view=goals" title="Your goals" detail={goals == null ? "Coming with the next database update" : `No ${track} goals yet`} />}
            {(track === "competition" || showResults) && <FlatRow href="#/progress?view=games" title={results.record ? `Won ${results.record.won} of ${results.record.won + results.record.lost}` : "Games and results"}
              detail={results.record ? `Games and results${results.errors ? `. Errors: ${ERROR_STYLE[results.errors.latest].label.toLowerCase()}` : ""}` : "Add Won or Lost to see your record"} />}
            {courtTests && track === "practice" && <FlatRow href="#/tests" title="Court tests" detail={!lastTest ? "5 counted drills at the court"
              : retestIn != null && retestIn > 0 ? `Last ${shortDate(lastTest)}. Test again in ${retestIn} day${retestIn === 1 ? "" : "s"}` : `Last ${shortDate(lastTest)}. Time to test again`} />}
            {(track === "competition" || pairs.length > 0) && <FlatRow href="#/progress?view=habits" title="Sleep and warm-ups" detail={headline ?? "How they line up with your games"} />}
            {points.length > 0 && <FlatRow href="#/progress?view=jar" title="Pickle’s jar" detail={`${jar.name}. ${questsDone} of ${quests.length} quests this week`} />}
            {waiting.length > 0 && <FlatRow href="#/progress?view=checkins" title="Check-ins to do" detail={`${waiting.length} ${kindWord}${waiting.length === 1 ? "" : "s"}`} />}
            {old.length > 0 && <FlatRow href="#/progress?view=history" title="Your old ratings" detail="Kept to look back on" />}
            {points.length < 3 && <FlatRow href="#/example" title="See an example game" detail="What this page looks like after a few games" />}
          </section>

          <a href={next.href} className={primary} style={primaryStyle}>{next.label}</a>
        </div>
      </div>
    </div>
  );
}
