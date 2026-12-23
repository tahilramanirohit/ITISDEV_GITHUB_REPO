import { COURT_TESTS, formatResult, latestResults, testTarget, type CourtTestRow } from "./baselineTests";
import { SELF_SKILLS, SKILL_INFO, type SelfSkill } from "./selfAssessment";
import type { SkillLevels, Track } from "./tracks";

/** A goal in one track. Practice goals are counted with court tests, competition goals with other players' ratings. */
export type GoalMeasure = "partner_rating" | "court_test" | "kitchen_share";
export type PlayerGoal = {
  id: string; track: Track; measure: GoalMeasure; skill: SelfSkill | null;
  from_value: number; target_value: number; starts_on: string; due_on: string; status: "active" | "reached" | "ended";
};
export type NewGoal = Pick<PlayerGoal, "track" | "measure" | "skill" | "from_value" | "target_value">;
export const MAX_ACTIVE_GOALS = 2;

const testFor = (skill: SelfSkill | null) => COURT_TESTS.find((t) => t.skill === skill);

export type GoalState = { label: string; now: number | null; detail: string; fraction: number; reached: boolean };

/** Where a goal stands. `now` is null until there is a result to compare. */
export function goalState(goal: NewGoal & { starts_on?: string }, levels: SkillLevels, tests: readonly CourtTestRow[]): GoalState {
  const test = goal.measure === "court_test" ? testFor(goal.skill) : undefined;
  let now: number | null = null;
  if (test) {
    const since = tests.filter((r) => r.test_key === test.key && (!goal.starts_on || r.tested_on >= goal.starts_on)).map((r) => r.value);
    now = since.length ? Math.max(...since) : null;
  } else if (goal.measure === "partner_rating" && goal.skill) {
    const level = levels[goal.skill];
    now = level?.from === "players" ? level.value : null;
  }
  const show = (n: number) => test ? formatResult(test, n) : goal.measure === "kitchen_share" ? `${n}%` : `${n}/5`;
  const label = test?.label ?? (goal.skill ? SKILL_INFO[goal.skill].label : "Time at the kitchen line");
  const fraction = now == null ? 0 : Math.min(1, Math.max(0, (now - goal.from_value) / (goal.target_value - goal.from_value)));
  return { label, now, fraction, reached: now != null && now >= goal.target_value,
    detail: `${now == null ? `From ${show(goal.from_value)}` : `Now ${show(now)}`}, goal ${show(goal.target_value)}` };
}

/** Goals to offer: the weakest skills players rated (competition) or the court tests already taken (practice). */
export function suggestGoals(track: Track, levels: SkillLevels, tests: readonly CourtTestRow[], active: readonly PlayerGoal[]): NewGoal[] {
  const taken = new Set(active.filter((g) => g.track === track && g.status === "active").map((g) => g.skill));
  if (track === "practice") {
    const last = latestResults(tests);
    return COURT_TESTS.flatMap((test) => {
      const from = last.get(test.key)?.value;
      if (from == null || taken.has(test.skill)) return [];
      const target = testTarget(test, from);
      return target > from ? [{ track, measure: "court_test" as const, skill: test.skill, from_value: from, target_value: target }] : [];
    });
  }
  return SELF_SKILLS.filter((s) => levels[s] && levels[s]!.value < 5 && !taken.has(s))
    .sort((a, b) => levels[a]!.value - levels[b]!.value)
    .slice(0, 4)
    .map((skill) => ({ track, measure: "partner_rating" as const, skill, from_value: levels[skill]!.value, target_value: Math.min(5, Math.round(levels[skill]!.value) + 1) }));
}

/** The due date: whole weeks from the start, plus days paused by an injury. */
export function goalDue(startsOn: string, weeks: number, paused = 0): string {
  return new Date(Date.parse(`${startsOn}T00:00:00Z`) + (weeks * 7 + paused) * 86_400_000).toISOString().slice(0, 10);
}

/** Progress in one sentence, from the goal that has come furthest. */
export function goalSentence(states: readonly Pick<GoalState, "label" | "fraction" | "reached">[]): string | null {
  const best = [...states].sort((a, b) => Number(b.reached) - Number(a.reached) || b.fraction - a.fraction)[0];
  if (!best) return null;
  const name = `Your ${best.label.toLowerCase()} goal`;
  if (best.reached) return `You reached your ${best.label.toLowerCase()} goal.`;
  if (best.fraction >= 0.66) return `${name} is nearly there.`;
  if (best.fraction >= 0.4) return `${name} is about halfway.`;
  return best.fraction > 0 ? `${name} is moving.` : `${name} is set.`;
}
