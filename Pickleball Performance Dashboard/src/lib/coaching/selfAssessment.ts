import type { ImprovementGoal } from "../api/types";
import type { Drill } from "../analysis/coaching";

// Keys must match public.valid_self_ratings in supabase/migrations.
export const SELF_SKILLS = [
  "serve", "return", "third_shot", "dinking", "volleys",
  "kitchen_line", "transition", "footwork", "consistency", "strategy",
] as const;
export type SelfSkill = (typeof SELF_SKILLS)[number];
export type SkillRating = 1 | 2 | 3 | 4 | 5;
export type SelfRatings = Partial<Record<SelfSkill, SkillRating>>;
export type ErrorLevel = "few" | "some" | "many";

export type SkillGroup = "Shots" | "Court" | "Game";

export type SkillInfo = {
  label: string;
  group: SkillGroup;
  question: string;
  /** What each rating from 1 to 5 looks like, so ratings mean the same thing each session. */
  anchors: [string, string, string, string, string];
  goal: ImprovementGoal;
  why: string;
  drill: Drill;
  /** Words in the player's own notes that point to this skill. */
  keywords: string[];
  /** What the term means, in one or two plain sentences (shown behind the "?" button). */
  meaning: string;
};

export const SKILL_INFO: Record<SelfSkill, SkillInfo> = {
  serve: {
    label: "Serve", group: "Shots", question: "How reliable and deep were your serves?",
    anchors: ["Often missed", "In, but short", "Mostly in, mid-depth", "Deep and steady", "Deep, placed on purpose"],
    goal: "shot_technique",
    why: "A deep serve keeps the returner back and buys your team time. Consistency matters more than pace.",
    drill: { name: "Target serves", how: "Put a towel 1 m inside the far baseline. Serve 20 balls, counting how many land past the service-box midpoint. Repeat from both sides." },
    keywords: ["serve", "serving", "fault"],
    meaning: "The shot that starts every point. It is hit underhand, diagonally into the opponent's service box, and must land beyond the kitchen.",
  },
  return: {
    label: "Return of serve", group: "Shots", question: "Were your returns deep, and did you get forward after them?",
    anchors: ["Often missed", "Short, I stayed back", "In, sometimes deep", "Deep and I moved in", "Deep, placed, always moving in"],
    goal: "shot_outcomes",
    why: "A deep return gives you time to reach the kitchen line before the third shot.",
    drill: { name: "Return-and-close", how: "Your partner serves deep. Hit a high, deep return and keep moving until you are set at the kitchen line before their next shot bounces. Twenty returns." },
    keywords: ["return"],
    meaning: "The first shot back after the serve. It must bounce first, so a deep return keeps the serving team back while you move up.",
  },
  third_shot: {
    label: "Third-shot drop", group: "Shots", question: "Could you drop the third shot softly into the kitchen?",
    anchors: ["Rarely tried or landed", "Mostly too high", "Some good drops", "Usually soft and low", "Soft, low and placed"],
    goal: "shot_technique",
    why: "A good drop lets the serving team come forward safely. It is the shot that most separates beginner and intermediate play.",
    drill: { name: "Drop ladder", how: "Feed from the kitchen line while you start at the baseline. Drop five balls into the kitchen, step forward two steps, and repeat until you reach the line. Three rounds." },
    keywords: ["drop", "third", "3rd"],
    meaning: "The serving team's first shot after the return. A drop is a soft, arcing shot that lands in the opponent's kitchen so you can move up to the net.",
  },
  dinking: {
    label: "Dinking", group: "Shots", question: "How patient and controlled were your dinks?",
    anchors: ["Popped up or netted", "Often too high", "Steady when unhurried", "Patient and low", "Low, varied and attacking"],
    goal: "shot_technique",
    why: "Low, patient dinks force opponents to hit up, giving you the first chance to attack.",
    drill: { name: "Cross-court dink count", how: "Dink cross-court with a partner and count rallies without a ball going above net-plus-30 cm. Aim to beat your best count over three rounds of two minutes." },
    keywords: ["dink", "dinks", "dinking", "soft game", "pop", "popped"],
    meaning: "Soft, low shots from the kitchen line that land in the opponent's kitchen. Patient dinking waits for a ball you can attack.",
  },
  volleys: {
    label: "Volleys & hands", group: "Shots", question: "How well did you handle fast balls at the net?",
    anchors: ["Missed most", "Blocked some", "Blocked most", "Blocked and redirected", "Quick and putting balls away"],
    goal: "shot_technique",
    why: "Quick hands win hand battles and let you finish points when an opponent pops the ball up.",
    drill: { name: "Volley rally", how: "Both players stand at the kitchen line and volley without letting the ball bounce, starting slow. Keep the paddle up between shots. Three rounds of one minute." },
    keywords: ["volley", "hands", "speed-up", "speed up", "block", "reaction"],
    meaning: "Hitting the ball in the air before it bounces, usually near the net. \"Hands\" means quick paddle reactions to fast balls.",
  },
  kitchen_line: {
    label: "Moving up to the net", group: "Court", question: "Did you move up close to the net during rallies?",
    anchors: ["Rarely got there", "Got there late", "About half the time", "Most rallies", "Every rally, set and early"],
    goal: "positioning",
    why: "At the kitchen line you can volley and keep opponents hitting upward. Teams that get there first win most points.",
    drill: { name: "Split-step ladder", how: "Start at the baseline. Each time your partner calls \"go\", move forward and split-step; reach the line in no more than three moves. Ten reps, then add a fed ball at each stop." },
    keywords: ["kitchen", "nvz", "get forward", "come forward", "stayed back", "stay back"],
    meaning: "The kitchen (non-volley zone) is the 7-foot area on each side of the net. Most points are won by the team that reaches the line in front of it first.",
  },
  transition: {
    label: "Transition & resets", group: "Court", question: "When caught mid-court, could you reset the ball and keep moving?",
    anchors: ["Got stuck, lost the point", "Stuck often", "Reset some balls", "Reset most and moved in", "Calm resets every time"],
    goal: "positioning",
    why: "Balls often land at your feet mid-court. A soft reset turns a defensive spot into a neutral rally.",
    drill: { name: "Drop-and-step", how: "From the baseline, hit a soft drop off a partner's feed, take two or three steps forward, split-step as your partner hits, reset the next ball, and repeat to the kitchen line. Three sets of ten." },
    keywords: ["transition", "reset", "mid-court", "midcourt", "feet", "no man"],
    meaning: "The middle of the court between the baseline and the kitchen. A reset is a soft shot from there that takes the pace off and buys time to move up.",
  },
  footwork: {
    label: "Footwork & ready position", group: "Court", question: "Were you balanced and ready before each shot?",
    anchors: ["Often off balance", "Late to the ball", "Ready on easy balls", "Usually balanced", "Always set early"],
    goal: "positioning",
    why: "Being set before the ball arrives makes every other shot easier.",
    drill: { name: "Shadow recovery", how: "After each shadow swing, recover to your ready spot with a split step while a partner points to random targets. Three rounds of one minute." },
    keywords: ["footwork", "feet", "balance", "slow", "late", "split"],
    meaning: "Small steps that put you in position, and the ready position: knees bent, paddle up and in front, before every shot.",
  },
  consistency: {
    label: "Consistency", group: "Game", question: "How often did you keep the ball in play instead of making an error?",
    anchors: ["Many errors", "More errors than I'd like", "Some errors", "Few errors", "Almost no free points given"],
    goal: "shot_outcomes",
    why: "Most recreational points end on an error. Keeping one more ball in play wins a lot of them.",
    drill: { name: "Twenty in a row", how: "With a partner, rally any shot type and count how many in a row stay in. Restart at zero after an error. Reach 20 before increasing pace." },
    keywords: ["error", "consistent", "consistency", "miss", "into the net", "hit out"],
    meaning: "Keeping the ball in play. Most points at every level are lost by errors, not won by winners.",
  },
  strategy: {
    label: "Shot choice", group: "Game", question: "Did you choose sensible shots for each situation?",
    anchors: ["Mostly guessed", "Often rushed", "Some good choices", "Usually smart", "Planned every point"],
    goal: "shot_outcomes",
    why: "Choosing when to stay patient and when to attack avoids easy mistakes.",
    drill: { name: "Patience game", how: "Play to 7 where you may only attack a ball that is above the net. Everything else is a reset or a dink." },
    keywords: ["strategy", "partner", "communication", "choice", "rushed", "impatient", "attack"],
    meaning: "Choosing the right shot for the moment: when to stay patient, when to attack and where to place the ball.",
  },
};

export const SKILL_GROUPS: SkillGroup[] = ["Shots", "Court", "Game"];

/** Sessions are rated against questions that fit how they were played. */
export type FormatGroup = "singles" | "doubles" | "solo";
export function formatGroup(playFormat: string | null | undefined): FormatGroup | null {
  if (playFormat === "singles" || playFormat === "doubles") return playFormat;
  if (playFormat === "wall_practice" || playFormat === "ball_machine" || playFormat === "drill_other") return "solo";
  return null;
}

type SkillVariant = Partial<Pick<SkillInfo, "label" | "question" | "anchors" | "why" | "drill">>;
// The stored key stays the same, so a skill's trend still lines up across formats.
const VARIANTS: Partial<Record<SelfSkill, Partial<Record<FormatGroup, SkillVariant>>>> = {
  strategy: {
    doubles: {
      label: "Shot choice & teamwork", question: "Did you choose sensible shots and work well with your partner?",
      anchors: ["Mostly guessed", "Often rushed", "Some good choices", "Usually smart", "Planned and communicated"],
      why: "Choosing when to stay patient and when to attack, and talking with your partner, avoids easy mistakes.",
      drill: { name: "Patience game", how: "Play to 7 where you may only attack a ball that is above the net. Call \"mine\" or \"yours\" on every middle ball." },
    },
    singles: {
      label: "Shot choice & placement", question: "Did you place the ball to move your opponent and recover in time?",
      anchors: ["Mostly guessed", "Often hit to them", "Some good placement", "Usually moved them", "Planned every point"],
      why: "In singles the court is yours to cover. Hitting into space and recovering to the middle wins more points than pace.",
      drill: { name: "Corners and recover", how: "Play points where every shot must land in a back corner or the kitchen. After each shot, recover to the middle of your baseline before the next ball." },
    },
    solo: {
      label: "Practice focus", question: "Did each drill have a clear goal?",
      anchors: ["No real plan", "Drifted off-plan", "Some focused reps", "Mostly focused", "Clear goal every drill"],
      why: "Practising with a target and a count makes solo time count for much more than hitting at random.",
      drill: { name: "Target and count", how: "Before each drill, pick one target and a number to beat, for example 15 of 20 into a towel. Write the score down after every set." },
    },
  },
  return: {
    solo: {
      label: "Returning fed balls", question: "Were your returns of fed or rebound balls deep and controlled?",
      anchors: ["Often missed", "Short and loose", "In, sometimes deep", "Deep and steady", "Deep and placed on purpose"],
      drill: { name: "Deep return reps", how: "Set the machine or wall feed to a serve-like ball. Return 20 balls past the service line, then 20 to a chosen corner." },
    },
  },
};

/** Every rating in the app is out of 5. */
export const RATING_MAX = 5;

/** A skill's wording for a session format; falls back to the general wording. */
export function skillInfo(skill: SelfSkill, playFormat?: string | null): SkillInfo {
  const group = formatGroup(playFormat);
  const variant = group ? VARIANTS[skill]?.[group] : undefined;
  return variant ? { ...SKILL_INFO[skill], ...variant } : SKILL_INFO[skill];
}

export type RecoveryLevels = { soreness: number | null; exertion: number | null };

/** High soreness or effort (4+ of 5) after play: the next plan should be lighter. */
export function isHeavyRecovery(entry: RecoveryLevels | null | undefined): boolean {
  return !!entry && ((entry.soreness ?? 0) >= 4 || (entry.exertion ?? 0) >= 4);
}

export const MIN_RATED_SKILLS = 3;
export function ratedSkills(ratings: SelfRatings): SelfSkill[] {
  return SELF_SKILLS.filter((skill) => ratings[skill] != null);
}

/** Skills whose keywords appear in the player's own words. */
export function skillsMentioned(text: string | null | undefined): SelfSkill[] {
  if (!text) return [];
  const lower = ` ${text.toLowerCase()} `;
  return SELF_SKILLS.filter((skill) => SKILL_INFO[skill].keywords.some((word) => {
    const at = lower.indexOf(word);
    return at >= 0 && !/[a-z]/.test(lower[at - 1] ?? " ");
  }));
}

/** Keeps only valid 1-5 ratings for known skills, so a stored row can never break the page. */
export function parseRatings(value: unknown): SelfRatings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: SelfRatings = {};
  for (const skill of SELF_SKILLS) {
    const v = (value as Record<string, unknown>)[skill];
    if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5) out[skill] = v as SkillRating;
  }
  return out;
}
