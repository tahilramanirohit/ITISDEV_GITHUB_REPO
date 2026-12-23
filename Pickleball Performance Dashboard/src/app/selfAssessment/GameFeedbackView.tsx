import { useId, useMemo, useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Check, ChevronDown } from "lucide-react";
import type { Capture } from "../../lib/api/capture";
import type { SelfAssessment } from "../../lib/api/selfAssessment";
import type { SessionRow } from "../../lib/api/types";
import { feedbackCoachScript, SOURCE_LABELS } from "../../lib/coaching/coachScript";
import type { FeedbackFocus, GameFeedback } from "../../lib/coaching/feedback";
import { ratedSkills, SKILL_INFO, skillInfo } from "../../lib/coaching/selfAssessment";
import { CoachLauncher } from "../coach/CoachPlayer";
import { ACCENT_INK, ACTION, ACTION_SOFT, CHECK, INK, ON_ACTION, ON_CHECK, WHITE_DIM, WHITE_SUB } from "../theme";
import { Notice, numStyle, pressable } from "../shell/primitives";
import { FlatRow, FlatTitle, Statement, flatLine } from "../shell/flat";
import { ChecklistBar } from "../shell/ChecklistBar";
import { CheckInForm } from "./CheckInForm";
import { TermHelp } from "./TermHelp";
import { readPlanTicks, writePlanTicks } from "./planTicks";

/** One focus skill as a flat row: the strongest reason, and the rest on tap. */
function FocusRow({ item }: { item: FeedbackFocus }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="border-t" style={flatLine}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)} className={`flex min-h-[60px] w-full items-center gap-3 py-2.5 text-left ${pressable}`}>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-bold" style={{ color: INK }}>{item.label}</span>
          <span className="block text-[15px] leading-snug" style={{ color: WHITE_DIM }}>{item.reasons[0].text}</span>
        </span>
        <ChevronDown size={20} className="shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none" style={{ color: WHITE_SUB, transform: open ? "rotate(180deg)" : undefined }} aria-hidden="true" />
      </button>
      <div id={id} hidden={!open} className="space-y-2 pb-3 text-[15px]" style={{ color: INK }}>
        <ul className="space-y-1.5">{item.reasons.map((r) => <li key={r.text}>
          <b style={{ color: ACCENT_INK }}>{SOURCE_LABELS[r.source]}:</b> {r.text}</li>)}</ul>
        <p style={{ color: WHITE_DIM }}>{item.why}<TermHelp term={item.label} meaning={SKILL_INFO[item.skill].meaning} /></p>
        {item.target && <p className="font-semibold">{item.target}</p>}
      </div>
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

/** Plan steps the player ticked off, kept on this device only. */
function usePlanTicks(planKey: string) {
  const [done, setDone] = useState<string[]>(() => readPlanTicks(planKey));
  const toggle = (id: string) => setDone((d) => {
    const next = d.includes(id) ? d.filter((x) => x !== id) : [...d, id];
    writePlanTicks(planKey, next);
    return next;
  });
  return { done, toggle };
}

/**
 * The game's feedback, there as soon as the game is saved. The quick check-in sharpens it but
 * is optional; skill scores only ever come from other players, never from the player.
 */
export function GameFeedbackView({ sb, session, feedback, checkIn, capture, injured = false, result, checklist, received, onSaved }: {
  sb: SupabaseClient; session: SessionRow; feedback: GameFeedback;
  checkIn: SelfAssessment | null; capture: Capture | null; injured?: boolean;
  /** Who won and the score. */ result?: ReactNode;
  /** The game checklist, while something in it is still to do. */ checklist?: ReactNode;
  /** Ratings and notes from other players. */ received?: ReactNode;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const ticks = usePlanTicks(session.id);
  const coach = useMemo(() => feedback.focus.length ? {
    short: feedbackCoachScript({ feedback, sessionTitle: session.title, length: "short" }),
    full: feedbackCoachScript({ feedback, sessionTitle: session.title, length: "full" }),
  } : null, [feedback, session.title]);

  const open = (next: boolean) => { setEditing(next); window.scrollTo({ top: 0 }); };
  if (editing) return <CheckInForm sb={sb} session={session} saved={checkIn} capture={capture} onCancel={() => open(false)}
    onSaved={(_, note) => { setWarning(note); open(false); onSaved(); }} />;

  const oldRatings = checkIn ? ratedSkills(checkIn.ratings) : [];
  const doneCount = feedback.plan.filter((st) => ticks.done.includes(st.day)).length;
  return (
    <div className="space-y-7">
      <div className="space-y-4">
        <div>
          <Statement>{feedback.headline}</Statement>
          <p className="mt-2 text-[15px]" style={{ color: WHITE_DIM }}>{feedback.basis}</p>
        </div>
        {result}
      </div>
      {warning && <Notice tone="warn">{warning}</Notice>}
      {!checkIn && <section aria-label="Check-in" className="flex items-center justify-between gap-3 rounded-[20px] p-4 lg:max-w-xl" style={{ background: ACTION_SOFT, color: INK }}>
        <p className="min-w-0"><b className="block text-base">How did it go?</b><span className="text-[15px]">A few taps make this sharper.</span></p>
        <button type="button" onClick={() => open(true)} className={`min-h-[48px] shrink-0 rounded-full px-5 text-base font-extrabold ${pressable}`} style={{ background: ACTION, color: ON_ACTION }}>Check in</button>
      </section>}
      {checklist}

      <div className="space-y-7 lg:grid lg:grid-cols-2 lg:items-start lg:gap-12 lg:space-y-0">
        {feedback.plan.length > 0 && <section aria-label="Your plan">
          <FlatTitle note={`${doneCount} of ${feedback.plan.length} done`}>{injured ? "While you recover" : "Do this next week"}</FlatTitle>
          <div className="sr-only"><ChecklistBar bare label="Plan steps done" done={doneCount} total={feedback.plan.length} /></div>
          <ol>
            {feedback.plan.map((step) => {
              // First sentence in the row, the rest under "How" (no lookbehind: older iPhones lack it).
              const split = /^(.+?\.)\s+([\s\S]+)$/.exec(step.detail);
              return <PlanStep key={step.day} title={step.title} detail={split ? split[1] : step.detail} how={split?.[2]}
                on={ticks.done.includes(step.day)} onToggle={() => ticks.toggle(step.day)} />;
            })}
          </ol>
          {coach && <div className="mt-3"><CoachLauncher shortScript={coach.short} fullScript={coach.full} wide /></div>}
        </section>}

        <div className="space-y-7">
          {feedback.focus.length > 0 && <section aria-label="Your focus">
            <FlatTitle>{feedback.focus.length === 1 ? "1 thing to work on" : `${feedback.focus.length} things to work on`}</FlatTitle>
            <ul>{feedback.focus.map((item) => <FocusRow key={item.skill} item={item} />)}</ul>
          </section>}
          {received}
          <section aria-label="Your answers" className="border-b" style={flatLine}>
            {checkIn && <FlatRow title="Your check-in" detail="See or change your answers" onClick={() => open(true)} />}
            {oldRatings.length > 0 && <details className="group border-t" style={flatLine}>
              <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-3 py-2.5 [&::-webkit-details-marker]:hidden">
                <span><b className="block text-base" style={{ color: INK }}>Your old ratings</b>
                  <span className="block text-[15px]" style={{ color: WHITE_DIM }}>Kept as history. Not used for goals.</span></span>
                <ChevronDown size={20} aria-hidden="true" className="shrink-0 transition-transform duration-200 ease-out group-open:rotate-180 motion-reduce:transition-none" style={{ color: WHITE_SUB }} />
              </summary>
              <ul className="pb-2">{oldRatings.map((sk) => <li key={sk} className="flex min-h-[40px] items-center justify-between gap-3 text-[15px]" style={{ color: INK }}>
                <span>{skillInfo(sk, session.play_format).label}</span><span className="text-2xl leading-none" style={numStyle}>{checkIn!.ratings[sk]}</span></li>)}</ul>
            </details>}
          </section>
        </div>
      </div>
    </div>
  );
}
