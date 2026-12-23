import type { ImprovementGoal } from "../api/types";
import { SELF_SKILLS, SKILL_INFO, type SelfRatings, type SelfSkill } from "./selfAssessment";

/** Goals run for four weeks unless the player picks another length (Settings). */
export const DEFAULT_GOAL_WEEKS = 4;
export const MAX_GOAL_WEEKS = 52;

/** A goal length from the profile: whole weeks from 1 to 52, else the default. */
export function goalWeeks(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_GOAL_WEEKS ? value : DEFAULT_GOAL_WEEKS;
}

/** "1 week", "2 weeks". */
export const weeksLabel = (weeks: number) => `${weeks} week${weeks === 1 ? "" : "s"}`;

const DAY_MS = 86_400_000;

/** Whole days since the baseline was set, or null without a date. */
export function daysSince(setAt: string | null | undefined, now = Date.now()): number | null {
  if (!setAt) return null;
  const start = Date.parse(setAt);
  return Number.isNaN(start) ? null : Math.floor((now - start) / DAY_MS);
}

export const MAX_START_SKILLS = 2;

/** The lowest skills from joining. Ties go to the player's chosen focus, then to the usual skill order. */
export function startSkills(baseline: SelfRatings | null | undefined, mainGoals: readonly ImprovementGoal[] = []): SelfSkill[] {
  if (!baseline) return [];
  const matchesGoal = (skill: SelfSkill) => (mainGoals.includes(SKILL_INFO[skill].goal) ? 0 : 1);
  return SELF_SKILLS
    .filter((skill) => baseline[skill] != null && baseline[skill]! < 5)
    .sort((a, b) => baseline[a]! - baseline[b]! || matchesGoal(a) - matchesGoal(b) || SELF_SKILLS.indexOf(a) - SELF_SKILLS.indexOf(b))
    .slice(0, MAX_START_SKILLS);
}
