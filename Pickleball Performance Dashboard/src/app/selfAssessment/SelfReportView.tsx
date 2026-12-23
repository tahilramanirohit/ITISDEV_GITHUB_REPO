import { useId, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { SELF_SKILLS, SKILL_INFO, skillInfo, type SelfProgressRow, type SelfRatings, type SelfReport } from "../../lib/coaching/selfAssessment";
import { TermHelp } from "./TermHelp";
import { ChecklistBar } from "../shell/ChecklistBar";
import { FlatTitle, Statement, flatLine, flatRow } from "../shell/flat";
import { ACCENT_INK, ACTION_SOFT, CHECK, DISPLAY_FONT, INK, ON_CHECK, OPTIC, ORANGE, WHITE, WHITE_DIM, WHITE_SUB } from "../theme";
import { mascotUrl, numStyle, pressable } from "../shell/primitives";
import { selfCoachScript } from "../../lib/coaching/coachScript";
import { CoachLauncher } from "../coach/CoachPlayer";
import { readPlanTicks, writePlanTicks } from "./planTicks";

/** Circular 1-5 score, drawn as an SVG ring. */
export function ScoreRing({ value, size = 88 }: { value: number; size?: number }) {
  const r = size / 2 - 6;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, (value - 1) / 4));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Average self rating ${value.toFixed(1)} out of 5`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={8} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={OPTIC} strokeWidth={8} strokeLinecap="round"
        strokeDasharray={`${c * frac} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fill={WHITE}
        style={{ fontFamily: DISPLAY_FONT, fontWeight: 800, fontSize: size * 0.28 }}>{value.toFixed(1)}</text>
    </svg>
  );
}

/** One focus skill as a flat row: what you rated it, and the target and reasons on tap. */
function FocusRow({ index, item }: { index: number; item: SelfReport["focus"][number] }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-t" style={flatLine}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`flex min-h-[60px] w-full items-center gap-3 py-2.5 text-left ${pressable}`}>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-bold" style={{ color: INK }}>{item.label}</span>
          <span className="block text-[15px]" style={{ color: WHITE_DIM }}>Focus {index + 1}. Now {item.rating}, aim for {Math.min(5, item.rating + 1)}</span>
        </span>
        <ChevronDown size={20} className="shrink-0 transition-transform duration-200 ease-out" style={{ color: WHITE_SUB, transform: open ? "rotate(180deg)" : undefined }} aria-hidden="true" />
      </button>
      {/* Less text (professor's notes, 22 Nov): the drill is written out once, in the plan; the reasons sit behind "Why?". */}
      {open && <div className="space-y-2 pb-3 text-[15px]">
        <p style={{ color: INK }}>{item.observation}<TermHelp term={item.label} meaning={SKILL_INFO[item.skill].meaning} /></p>
        <p style={{ color: INK }}>Drill: <b>{item.drill.name}</b></p>
        <p className="font-semibold" style={{ color: INK }}>{item.target}</p>
        <details>
          <summary className="min-h-[44px] cursor-pointer py-2.5 font-semibold" style={{ color: ACCENT_INK }}>Why?</summary>
          <p style={{ color: WHITE_DIM }}>{item.why} Picked because {item.reasons.join(", ")}.</p>
        </details>
      </div>}
    </li>
  );
}

/** One step of the week: tick it off on the left, open how to do it on the right. */
function PlanStep({ title, detail, how, on, onToggle }: { title: string; detail: string; how?: string; on: boolean; onToggle: () => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <li className="border-t" style={flatLine}>
    <div className="flex items-center gap-2">
      <button type="button" role="checkbox" aria-checked={on} onClick={onToggle}
        className={`flex min-h-[60px] min-w-0 flex-1 items-center gap-3 py-2.5 text-left ${pressable}`}>
        <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors duration-150"
          style={on ? { background: CHECK, color: ON_CHECK } : { border: `2px solid ${WHITE_SUB}` }}>{on && <Check size={16} strokeWidth={3.5} />}</span>
        <span className="min-w-0">
          <span className="block text-base font-bold" style={{ color: INK, textDecoration: on ? "line-through" : undefined }}>{title}</span>
          <span className="block text-[15px] leading-snug" style={{ color: WHITE_DIM }}>{detail}</span>
        </span>
      </button>
      {how && <button type="button" aria-expanded={open} aria-controls={id} aria-label={`How to do ${title}`} onClick={() => setOpen((v) => !v)}
        className={`min-h-[44px] min-w-[44px] shrink-0 text-right text-[15px] font-bold ${pressable}`} style={{ color: ACCENT_INK }}>{open ? "Hide" : "How"}</button>}
    </div>
    {how && <p id={id} hidden={!open} className="pb-3 pl-10 text-[15px] leading-relaxed" style={{ color: WHITE_DIM }}>{how}</p>}
  </li>;
}

/** The game's takeaway in one sentence: what works, then what to work on. */
export function reportHeadline(report: SelfReport, injured = false): string {
  const focus = report.focus[0]?.label.toLowerCase();
  const best = report.strengths[0]?.title.toLowerCase();
  if (injured) return "Recover first. Your drills can wait.";
  if (!focus) return "Every skill at 5. Keep it going.";
  const next = `work on ${focus.startsWith("moving") ? "" : "your "}${focus}`;
  if (!best) return `Next, ${next}.`;
  const plural = / & /.test(best) || /[^s]s$/.test(best);
  return `Your ${best} ${plural ? "are" : "is"} solid. Now ${next}.`;
}

/** Plan steps the player ticked off, kept on this device only. */
function usePlanTicks(planKey?: string) {
  const [done, setDone] = useState<string[]>(() => planKey ? readPlanTicks(planKey) : []);
  const toggle = (id: string) => setDone((d) => {
    const next = d.includes(id) ? d.filter((x) => x !== id) : [...d, id];
    if (planKey) writePlanTicks(planKey, next);
    return next;
  });
  return { done, toggle };
}

export function SelfReportView({ report, progress, previousLabel, onEdit, sessionTitle, playFormat, planKey, ratings, injured = false, result, checklist }: {
  report: SelfReport; progress: SelfProgressRow[] | null; previousLabel?: string; onEdit: () => void;
  sessionTitle?: string | null; playFormat?: string | null;
  /** The session id, so ticked-off plan steps are remembered. */
  planKey?: string;
  /** Every rating of this game, listed under "Your ratings". */
  ratings?: SelfRatings;
  /** Recovery mode is on, so the plan is a recovery plan. */
  injured?: boolean;
  /** Who won and the score, shown under the takeaway. */
  result?: ReactNode;
  /** The game checklist, while something in it is still to do. */
  checklist?: ReactNode;
}) {
  const ticks = usePlanTicks(planKey);
  const coach = useMemo(() => report.available ? {
    short: selfCoachScript({ report, progress, sessionTitle, playFormat, length: "short" }),
    full: selfCoachScript({ report, progress, sessionTitle, playFormat, length: "full" }),
  } : null, [report, progress, sessionTitle, playFormat]);
  if (!report.available || report.overall == null) {
    return <div className="space-y-7">{result}{checklist}<div><p className="text-base" style={{ color: WHITE_DIM }}>{report.introduction}</p>
      <button type="button" onClick={onEdit} className="min-h-[44px] text-base font-bold underline" style={{ color: ACCENT_INK }}>Continue rating</button></div></div>;
  }
  const rated = ratings ? SELF_SKILLS.filter((sk) => ratings[sk] != null) : [];
  const moved = progress?.filter((row) => row.change !== "same") ?? [];
  const doneCount = report.plan.filter((st) => ticks.done.includes(st.day)).length;
  return (
    <div className="space-y-7">
      <div className="space-y-4">
        <Statement>{reportHeadline(report, injured)}</Statement>
        {result}
      </div>
      {checklist}
      {report.peerNote && <p role="note" className="flex items-start gap-2.5 rounded-[14px] px-3 py-2.5 text-[15px] leading-snug"
        style={{ background: ACTION_SOFT, color: INK }}>
        <img src={mascotUrl} alt="" aria-hidden="true" className="h-10 w-7 shrink-0 object-contain" />
        <span><b style={{ color: ACCENT_INK }}>Pickle:</b> {report.peerNote}</span></p>}

      <div className="space-y-7 lg:grid lg:grid-cols-2 lg:items-start lg:gap-12 lg:space-y-0">
        {(report.plan.length > 0 || coach) && <section aria-label="Your plan">
          {report.plan.length > 0 && <>
            <FlatTitle note={`${doneCount} of ${report.plan.length} done`}>{injured ? "While you recover" : "Do this next week"}</FlatTitle>
            <div className="sr-only"><ChecklistBar bare label="Plan steps done" done={doneCount} total={report.plan.length} /></div>
            <ol>
              {report.plan.map((step) => {
                const on = ticks.done.includes(step.day);
                // First sentence in the row, the rest under "How" (no lookbehind: older iPhones lack it).
                const split = /^(.+?\.)\s+([\s\S]+)$/.exec(step.detail);
                return <PlanStep key={step.day} title={step.title} detail={split ? split[1] : step.detail} how={split?.[2]} on={on} onToggle={() => ticks.toggle(step.day)} />;
              })}
            </ol>
          </>}
          {coach && <div className="mt-3"><CoachLauncher shortScript={coach.short} fullScript={coach.full} wide /></div>}
        </section>}

        <div className="space-y-7">
          {progress && progress.length > 0 && <section aria-label="What moved">
            <FlatTitle>What moved</FlatTitle>
            <ul>
              {moved.map((row) => <li key={row.skill} className={flatRow} style={flatLine}>
                <span className="text-base font-bold" style={{ color: INK }}>{row.label}</span>
                <span className="shrink-0 text-[30px] leading-none" style={{ ...numStyle, color: row.change === "better" ? ACCENT_INK : ORANGE }}>
                  <span className="sr-only">{row.change === "better" ? "Up from " : "Down from "}</span>{row.before} → {row.after}</span>
              </li>)}
              {moved.length === 0 && <li className={flatRow} style={{ ...flatLine, color: WHITE_DIM }}>No change in your ratings.</li>}
            </ul>
            {previousLabel && <p className="text-sm" style={{ color: WHITE_SUB }}>Compared with {previousLabel}</p>}
          </section>}

          <div>
          {report.focus.length > 0 && <section aria-label="Your focus">
            <FlatTitle>{report.focus.length === 1 ? "1 thing to work on" : `${report.focus.length} things to work on`}</FlatTitle>
            <ul>{report.focus.map((item, i) => <FocusRow key={item.skill} index={i} item={item} />)}</ul>
          </section>}

          <section aria-label="Your ratings">
            <details className="group border-y" style={flatLine}>
              <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-3 py-2.5 [&::-webkit-details-marker]:hidden">
                <span><b className="block text-base" style={{ color: INK }}>{rated.length ? `All ${rated.length} ratings` : "Your ratings"}</b>
                  <span className="block text-[15px]" style={{ color: WHITE_DIM }}>Average {report.overall.toFixed(1)}{report.level ? `. ${report.level}` : ""}</span></span>
                <ChevronDown size={20} aria-hidden="true" className="shrink-0 transition-transform duration-200 ease-out group-open:rotate-180" style={{ color: WHITE_SUB }} />
              </summary>
              {rated.length > 0 && <ul className="pb-1">
                {rated.map((sk) => <li key={sk} className="flex min-h-[40px] items-center justify-between gap-3 text-[15px]" style={{ color: INK }}>
                  <span>{skillInfo(sk, playFormat).label}{report.strengths.some((x) => x.skill === sk) && <span style={{ color: ACCENT_INK }}> · working well</span>}</span>
                  <span className="text-2xl leading-none" style={numStyle}>{ratings![sk]}</span></li>)}
              </ul>}
              <p className="text-sm" style={{ color: WHITE_SUB }}>From your own ratings, not measured.</p>
              <button type="button" onClick={onEdit} className={`min-h-[48px] text-base font-bold underline ${pressable}`} style={{ color: ACCENT_INK }}>Edit my ratings</button>
            </details>
          </section>
          </div>
        </div>
      </div>
    </div>
  );
}
