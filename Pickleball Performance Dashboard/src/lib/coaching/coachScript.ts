import type { CoachingReport } from "../analysis/coaching";
import type { FeedbackSource, GameFeedback } from "./feedback";
import { yourSkill } from "./tracks";

/** Where a spoken line comes from, shown as a tag so ratings and video findings are never mixed up. */
export type CoachSource = FeedbackSource | null;
export const SOURCE_LABELS: Record<FeedbackSource, string> = {
  players: "From other players", video: "From your video", checkin: "From your check-in", goal: "From your goals", start: "From when you joined",
};
export type CoachLine = { text: string; source: CoachSource };
export type CoachSection = { eyebrow?: string; title: string; lines: CoachLine[] };
export type CoachScript = { sections: CoachSection[] };
export type CoachLength = "short" | "full";

const NUMBER = ["zero", "one", "two", "three", "four", "five"];
const outOfFive = (n: number) => `${NUMBER[n]} out of five`;

/** Rewrites units and symbols the way a coach would say them; the screen shows the same words. */
export function spoken(text: string): string {
  return text
    .replace(/"/g, "")
    .replace(/-plus-/g, " plus ")
    .replace(/(\d+) cm\b/g, "$1 centimetres")
    .replace(/(\d+) m\b/g, "$1 metre")
    .replace(/(\d)%/g, "$1 percent")
    .replace(/(\d)\/5\b/g, (_, n: string) => ` ${outOfFive(Number(n))}`)
    .replace(/\s+/g, " ")
    .trim();
}

const firstSentence = (s: string) => s.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? s;
const line = (text: string, source: CoachSource = null): CoachLine => ({ text: spoken(text), source });

export function feedbackCoachScript({ feedback, sessionTitle, length }: {
  feedback: GameFeedback; sessionTitle?: string | null; length: CoachLength;
}): CoachScript {
  const full = length === "full";
  const sections: CoachSection[] = [{ title: "Intro",
    lines: [line(`Here's your ${full ? "full " : ""}coaching for ${sessionTitle?.trim() || "this session"}. ${feedback.basis}`)] }];
  const working = full ? feedback.working : feedback.working.slice(0, 1);
  if (working.length) sections.push({ title: "What's working", lines: working.map((w) => line(`${w.label}. ${w.text}.`, "players")) });

  const focus = full ? feedback.focus : feedback.focus.slice(0, 1);
  focus.forEach((f, i) => {
    const lines: CoachLine[] = [line(`Your ${i === 0 ? "main" : "next"} focus is ${yourSkill(f.label)}.`)];
    for (const r of full ? f.reasons : f.reasons.slice(0, 1)) lines.push(line(r.text, r.source));
    if (full) lines.push(line(f.why));
    lines.push(line(`Try the ${f.drill.name.toLowerCase()} drill. ${full ? f.drill.how : firstSentence(f.drill.how)}`));
    if (f.target) lines.push(line(f.target));
    sections.push({ eyebrow: full ? `Focus ${i + 1} of ${focus.length}` : "Main focus", title: f.label, lines });
  });

  const more = feedback.focus.length > 1 || feedback.working.length > 1;
  sections.push({ title: "Wrap-up", lines: [line(full || !more
    ? "Do this week's drill three times, then play again. See you on court."
    : "That's the short version. Tap hear full plan for the rest of your coaching.")] });
  return { sections };
}

export function videoCoachScript({ report, sessionTitle, length }: {
  report: CoachingReport; sessionTitle?: string | null; length: CoachLength;
}): CoachScript {
  const full = length === "full";
  const sections: CoachSection[] = [{
    title: "Intro",
    lines: [line(`Here's your ${full ? "full " : ""}video coaching for ${sessionTitle?.trim() || "this session"}. Tips marked from video come from what the camera could see.`)],
  }];
  const strengths = full ? report.strengths : report.strengths.slice(0, 1);
  if (strengths.length) sections.push({ title: "What's working", lines: strengths.map((s) => line(`${s.title}. ${s.observation}`, "video")) });
  const focus = full ? report.focus : report.focus.slice(0, 1);
  focus.forEach((f, i) => {
    const lines = [line(f.observation, "video")];
    if (f.why) lines.push(line(f.why));
    if (f.drill) lines.push(line(`Try the ${f.drill.name.toLowerCase()} drill. ${full ? f.drill.how : firstSentence(f.drill.how)}`));
    if (f.target && full) lines.push(line(f.target));
    sections.push({ eyebrow: full ? `Focus ${i + 1} of ${focus.length}` : "Main focus", title: f.title, lines });
  });
  const more = report.focus.length > 1 || report.strengths.length > 1;
  sections.push({
    title: "Wrap-up",
    lines: [
      line("Video tips are estimates from one camera angle, so treat them as a guide."),
      line(full || !more ? "Record another short clip after you practise, so you can compare." : "That's the short version. Tap hear full plan for the rest of your coaching."),
    ],
  });
  return { sections };
}

/** What the analyzer could see, for any finished video, including the usual case where it gives no practice advice. */
export type VideoSeen = {
  /** Share of the video the player was found in, 0-1, when one player was followed. */
  foundYou: number | null;
  playersFound: boolean;
  courtFound: boolean;
  /** null when the analyzer has no ball model. */
  ballFollowed: boolean | null;
  /** Experimental shot names shown on the page. */
  hitsNamed: number;
};

export function videoReviewScript({ seen, sessionTitle }: { seen: VideoSeen; sessionTitle?: string | null }): CoachScript {
  const lines: CoachLine[] = [
    line(seen.foundYou != null ? `PicklePro found you in ${Math.round(seen.foundYou * 100)}% of the video.`
      : seen.playersFound ? "PicklePro found players in the video." : "PicklePro couldn't find any players in this video.", "video"),
    line(seen.courtFound ? "It found the court lines." : "It couldn't find the court lines, so try filming the whole court next time.", "video"),
  ];
  if (seen.ballFollowed != null) lines.push(line(seen.ballFollowed ? "It followed the ball." : "It didn't see the ball.", "video"));
  if (seen.hitsNamed > 0) {
    lines.push(line(`It named ${seen.hitsNamed} hit${seen.hitsNamed === 1 ? "" : "s"}.`, "video"));
    lines.push(line("Shot names are experimental, so check them with the watch buttons."));
  }
  return { sections: [
    { title: "Intro", lines: [line(`Here's your video review for ${sessionTitle?.trim() || "this session"}. It covers what PicklePro could see.`)] },
    { title: "What the video showed", lines },
    { title: "Your practice plan", lines: [
      line("This video can't give practice advice yet, because court position tips are still being checked against labelled videos."),
      line("Your drills are on the game page."),
    ] },
  ] };
}

/** Rough spoken length at normal speed, for the button label. */
export function scriptSeconds(script: CoachScript): number {
  const words = script.sections.flatMap((s) => s.lines).reduce((n, l) => n + l.text.split(/\s+/).length, 0);
  return Math.round(words / 2.5 + script.sections.length * 0.8);
}

export function formatSeconds(s: number): string {
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
