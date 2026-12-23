import type { CoachingReport } from "../analysis/coaching";
import type { ImprovementGoal } from "../api/types";
import { RECOVERY_PLAN } from "./injury";
import { COURT_TESTS } from "./baselineTests";
import {
  isHeavyRecovery, SELF_SKILLS, SKILL_INFO, skillInfo, skillsMentioned, type ErrorLevel, type RecoveryLevels, type SelfSkill,
} from "./selfAssessment";
import { yourSkill, type SkillLevels, type Track } from "./tracks";

/** Where a piece of feedback comes from. The player never scores themselves after a game. */
export type FeedbackSource = "players" | "video" | "checkin" | "goal" | "start";

export type FeedbackInput = {
  track: Track;
  playFormat?: string | null;
  /** Ratings of this game by people who played in it. */
  ratings?: readonly { skill: SelfSkill; rating: number; author_name?: string | null }[];
  /** Each skill's level in this track (skillLevels). */
  levels?: SkillLevels;
  /** What the video showed, most important first (videoFocus). */
  video?: readonly { skill: SelfSkill; text: string }[];
  /** The quick check-in. */
  trouble?: readonly SelfSkill[];
  note?: string | null;
  errors?: ErrorLevel | null;
  /** Skills of the player's active goals in this track. */
  goals?: readonly SelfSkill[];
  mainGoals?: readonly ImprovementGoal[];
  recovery?: RecoveryLevels | null;
  injured?: boolean;
};

export type FeedbackFocus = {
  skill: SelfSkill;
  label: string;
  why: string;
  drill: { name: string; how: string };
  /** Why it was picked, strongest first, each with its source. */
  reasons: { source: FeedbackSource; text: string }[];
  target: string | null;
};
export type GameFeedback = {
  headline: string;
  /** "From Kyle's ratings and your check-in." */
  basis: string;
  working: { skill: SelfSkill; label: string; text: string }[];
  focus: FeedbackFocus[];
  plan: { day: string; title: string; detail: string }[];
};

const MAX_FOCUS = 3;
/** Below this, a skill was only picked from the level set when joining. */
const STRONG = 20;

/** Which skill each video drill trains, so video findings line up with ratings and goals. */
const VIDEO_SKILL: Record<string, SelfSkill> = {
  "Drop-and-step": "transition", "Return-and-close": "kitchen_line", "Split-step ladder": "kitchen_line",
  "Dink and recover": "footwork", "Shadow recovery": "footwork",
};
export function videoFocus(report: CoachingReport | null | undefined): { skill: SelfSkill; text: string }[] {
  return !report?.available ? [] : report.focus.flatMap((f) => {
    const skill = f.drill && f.target ? VIDEO_SKILL[f.drill.name] : undefined;
    return skill ? [{ skill, text: f.observation }] : [];
  });
}

const joined = (list: string[]) => list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
const who = (name?: string | null) => name?.trim() || "A player";

/**
 * Feedback for one game, ready as soon as it is saved. Order: a low rating from someone who
 * played, then the video, then the check-in, then goals. With none of those it falls back to
 * the levels set when joining, and says so.
 */
export function buildFeedback(input: FeedbackInput): GameFeedback {
  const info = (skill: SelfSkill) => skillInfo(skill, input.playFormat);
  const ratings = input.ratings ?? [];
  const trouble = [...new Set([...(input.trouble ?? []), ...skillsMentioned(input.note)])];

  const scored = SELF_SKILLS.map((skill) => {
    const reasons: (FeedbackFocus["reasons"][number] & { score: number })[] = [];
    const anchors = info(skill).anchors as readonly string[];
    const lowest = ratings.filter((r) => r.skill === skill).sort((a, b) => a.rating - b.rating)[0];
    if (lowest && lowest.rating <= 3) reasons.push({ source: "players", score: 100 + (5 - lowest.rating) * 10,
      text: `${who(lowest.author_name)} rated it ${lowest.rating}/5: "${anchors[lowest.rating - 1]}".` });
    const level = input.levels?.[skill];
    if (!lowest && level?.from === "players" && level.value <= 3) reasons.push({ source: "players", score: 30 + (3 - level.value) * 5,
      text: `Players rate it ${level.value}/5 lately.` });
    const seen = (input.video ?? []).findIndex((v) => v.skill === skill);
    if (seen >= 0) reasons.push({ source: "video", score: 60 - seen, text: input.video![seen].text });
    const said = trouble.indexOf(skill);
    if (said >= 0) reasons.push({ source: "checkin", score: 40 - said, text: "You said it gave you trouble." });
    if (skill === "consistency" && input.errors === "many") reasons.push({ source: "checkin", score: 35, text: "You made many unforced errors." });
    if (input.goals?.includes(skill)) reasons.push({ source: "goal", score: STRONG, text: `It's one of your ${input.track} goals.` });
    if (!reasons.length && level?.from === "start" && level.value < 5) reasons.push({ source: "start",
      score: 5 - level.value + (input.mainGoals?.includes(SKILL_INFO[skill].goal) ? 0.5 : 0), text: `You started at ${level.value}/5 when you joined.` });
    reasons.sort((a, b) => b.score - a.score);
    const known = lowest?.rating ?? (level ? Math.floor(level.value) : null);
    return { skill, reasons, known, solid: !!lowest && lowest.rating >= 4, score: reasons.reduce((n, r) => n + r.score, 0) };
  });

  // A skill someone rated 4 or 5 in this game is working, so it isn't also something to fix.
  const ranked = scored.filter((s) => s.score > 0 && !s.solid).sort((a, b) => b.score - a.score);
  const strong = ranked.filter((s) => s.score >= STRONG).slice(0, MAX_FOCUS);
  const picked = strong.length ? strong : ranked.slice(0, 2);
  const focus: FeedbackFocus[] = picked.map(({ skill, reasons, known }) => {
    const i = info(skill);
    const next = known != null && known < 5 ? (i.anchors as readonly string[])[known] : null;
    return { skill, label: i.label, why: i.why, drill: i.drill, reasons: reasons.map(({ source, text }) => ({ source, text })),
      target: next ? `Aim for ${known! + 1}/5: "${next}".` : null };
  });

  const working = scored.filter((s) => s.solid).sort((a, b) => b.known! - a.known!).slice(0, MAX_FOCUS).map(({ skill, known }) => {
    const by = ratings.find((r) => r.skill === skill && r.rating === known);
    return { skill, label: info(skill).label, text: `${who(by?.author_name)} rated it ${known}/5` };
  });

  return { headline: headline(focus, working, !!input.injured), basis: basis(focus, ratings), working, focus,
    plan: input.injured ? RECOVERY_PLAN.map((s) => ({ ...s })) : buildPlan(focus, input.track, isHeavyRecovery(input.recovery)) };
}

/** The game in one sentence: what works, then what to work on. */
function headline(focus: FeedbackFocus[], working: GameFeedback["working"], injured: boolean): string {
  if (injured) return "Recover first. Your drills can wait.";
  const best = working[0]?.label;
  const plural = best && (/ & /.test(best) || /[^s]s$/.test(best));
  const praise = best ? `${yourSkill(best)} ${plural ? "are" : "is"} working.` : "";
  const start = praise && praise[0].toUpperCase() + praise.slice(1);
  if (!focus.length) return start || "Game saved.";
  const next = `work on ${yourSkill(focus[0].label)}.`;
  return start ? `${start} Now ${next}` : `Next, ${next}`;
}

/** Says plainly what the feedback is built from. */
function basis(focus: FeedbackFocus[], ratings: FeedbackInput["ratings"]): string {
  const used = new Set(focus.flatMap((f) => f.reasons.map((r) => r.source)));
  const names = [...new Set((ratings ?? []).map((r) => r.author_name?.trim()).filter((n): n is string => !!n))];
  const parts = [
    used.has("players") || ratings?.length ? names.length ? `${joined(names.slice(0, 3))}'s ratings` : "ratings from other players" : null,
    used.has("video") ? "your video" : null,
    used.has("checkin") ? "your check-in" : null,
    used.has("goal") ? "your goals" : null,
    used.has("start") ? "the levels you set when you joined" : null,
  ].filter((p): p is string => !!p);
  return parts.length ? `From ${joined(parts)}.` : "Do the check-in to get your first drill.";
}

function buildPlan(focus: FeedbackFocus[], track: Track, light: boolean): GameFeedback["plan"] {
  if (!focus.length) return [];
  const [first, second, third] = focus;
  // After a hard session: shorter blocks, and the first one at an easy pace.
  const mins = light ? "10 minutes" : "15 minutes";
  const test = track === "practice" ? COURT_TESTS.find((t) => t.skill === first.skill) : undefined;
  return [
    { day: "Session 1", title: first.drill.name, detail: `${light ? "Easy pace, " : ""}${mins} on ${yourSkill(first.label)}. ${first.drill.how}` },
    { day: "Session 2", title: (second ?? first).drill.name, detail: `${mins}${second ? ` on ${yourSkill(second.label)}` : " again"}. ${(second ?? first).drill.how}` },
    third ? { day: "Session 3", title: third.drill.name, detail: `${mins}, then play and notice when it comes up. ${third.drill.how}` }
      : { day: "Session 3", title: "Play and notice", detail: "Play as normal. After each game, think of one moment where your focus skill mattered." },
    test ? { day: "Then", title: `Test it: ${test.label.toLowerCase()}`, detail: `Count it to see if it moved. ${test.how}` }
      : track === "practice" ? { day: "Then", title: "Take it to a game", detail: `Try ${yourSkill(first.label)} in your next game, then ask a player to rate it.` }
      : { day: "Then", title: "Get it rated", detail: `Ask someone you play with to rate ${yourSkill(first.label)} after your next game.` },
  ];
}
