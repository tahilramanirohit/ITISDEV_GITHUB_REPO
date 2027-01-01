import { ArrowLeft, ChevronDown } from "lucide-react";
import { config } from "../../lib/config";
import { DEFAULT_UPLOAD_LIMITS } from "../../lib/upload/limits";
import { BORDER, DISPLAY_FONT, GREEN, INK, WHITE, WHITE_DIM, WHITE_SUB } from "../theme";
import { PickleProLogo } from "../shell/primitives";

const SECTIONS: { title: string; items: string[] }[] = [
  { title: "Your data choices", items: [
    "Keeping your profile, games and ratings is required to use PicklePro. Your consent version, date and optional choices are saved with your profile.",
    "Performance analytics is optional and starts off. Enable it in Settings for cross-game trends, win rate and progress comparisons. Logging games, and your session practice plan stay available.",
    "Helping our research is optional and starts off. Only players who opt in may have their data used without their name in the PicklePro study. You can change both optional choices in Settings.",
  ] },
  {
    title: "What PicklePro stores",
    items: [
      "Your account: email address. Passwords are handled by our sign-in provider (Supabase) and are never visible to the app.",
      "Your profile and setup answers: name, experience, level, goals, starting skill ratings and default settings.",
      "Your sessions: date, type, format, tournament details and the names you type for partners or opponents. Those names are not linked to anyone's account unless you add a buddy to the game.",
      "Clubs you join: your membership or request, your level there, the events you are invited or going to, your place in the queue, round robins, ladders and club matches you play in, your place on the club ladder, and the games and scores played at an event.",
      "Your goals, any check-ins and skill ratings you gave yourself before, and ratings from players you asked, and the private Journal: warm-up, sleep, readiness, exertion, soreness and reflections. Journal entries are context for you, not medical scores.",
      "Videos you upload, the analysis results (player and ball positions, player thumbnails, court lines, shot suggestions), and a record that you confirmed recording consent.",
    ],
  },
  {
    title: "Who can see it",
    items: [
      "Your sessions are private unless you choose to ask a partner for feedback. They see the session name and date, the skill you chose, and the video only if you share it. Your goals, journal and plan stay private.",
      "A buddy you add to a game, partner or opponent, can see its name, date, score, players and video result once they say they played. They can rate how you played and suggest corrections to the video result. You see who sent each one, and a correction counts only after you accept it. Remove the game or the buddy to end their access.",
      "Members of a club you join see your name, your level in that club, your place in the queue, the events you are going to, your games there, competition standings and your place on the club ladder. Guests of an event see the people at that event. When your club plays against another club, members of both clubs see the event, its players, games and scores. Admins also see your leveling results. People who played a club game with you can rate it. If you add a video to that game, they can also watch it, see its results and suggest corrections, unless you turn that off in the game's Video part. Videos you added before this was possible stay off until you turn them on. They can't open your journal, goals or plan. Leaving a club ends its access; games already in your Sessions stay yours.",
      "The PicklePro project team runs the database and the computer that analyzes videos, so team members with administrator access can reach stored data to operate and fix the prototype.",
      "PicklePro is a research prototype from a DLSU capstone project (CAPIT-01). Ask the project team how data is used in the study before you take part.",
    ],
  },
  {
    title: "How long it is kept",
    items: [
      "Raw videos are deleted automatically 30 days after analysis, unless you choose “Keep this recording” on the session. The analysis result stays until you delete the session.",
      `Upload limits: ${DEFAULT_UPLOAD_LIMITS.max_file_bytes / 1_000_000} MB per video, ${DEFAULT_UPLOAD_LIMITS.max_uploads_per_day} uploads a day and ${DEFAULT_UPLOAD_LIMITS.max_total_bytes / 1_000_000_000} GB of stored video per player.`,
      "Everything else stays until you delete it.",
    ],
  },
  {
    title: "Deleting your data",
    items: [
      "Delete a session from its page (the bin icon). This removes its ratings, Journal entries, player names, video and results.",
      "Guest sessions are tied to this browser. Clearing browser data or leaving the guest session can lose access to them.",
      "To delete your whole account or get a copy of your data, contact the project team.",
    ],
  },
];

/** Plain-language data-use explanation, reachable before sign-up and from Profile. */
export default function PrivacyPage() {
  return (
    <div className="min-h-screen" style={{ background: "var(--pp-bg)", color: INK }}>
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-6 md:px-6 md:py-10">
        <div className="flex items-center justify-between gap-3">
          <a href="#/" aria-label="PicklePro home"><PickleProLogo size="sm" tone="light" /></a>
          <a href="#/" className="inline-flex min-h-[44px] items-center gap-1 text-sm font-semibold" style={{ color: GREEN }}><ArrowLeft size={16} /> Back</a>
        </div>
        <div>
          <h1 className="text-[1.75rem] font-extrabold leading-tight md:text-4xl" style={{ fontFamily: DISPLAY_FONT }}>Your data and privacy</h1>
          <p className="mt-2 text-sm" style={{ color: WHITE_DIM }}>What PicklePro keeps, who can see it, and how to remove it.</p>
        </div>
        {SECTIONS.map((section) => (
          // Folded so the page is a short list of topics; tap one to read it.
          <details key={section.title} className="group rounded-[14px] px-5" style={{ background: WHITE, border: `1px solid ${BORDER}` }}>
            <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
              <h2 className="text-lg font-bold" style={{ fontFamily: DISPLAY_FONT }}>{section.title}</h2>
              <ChevronDown size={20} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" style={{ color: WHITE_SUB }} />
            </summary>
            <ul className="list-disc space-y-2 pb-5 pl-5 text-sm leading-relaxed" style={{ color: INK }}>
              {section.items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </details>
        ))}
        <section className="rounded-[14px] p-5" style={{ background: "var(--pp-accent-soft)" }} aria-labelledby="privacy-contact">
          <h2 id="privacy-contact" className="text-lg font-bold" style={{ fontFamily: DISPLAY_FONT }}>Questions or deletion requests</h2>
          <p className="mt-2 text-sm" style={{ color: INK }}>
            {config.contactEmail
              ? <>Email <a className="font-semibold underline" href={`mailto:${config.contactEmail}`} style={{ color: GREEN }}>{config.contactEmail}</a>. Include your Player ID from Profile.</>
              : "Contact the PicklePro project team. Include your Player ID from Profile."}
          </p>
        </section>
        <p className="text-center text-xs" style={{ color: WHITE_SUB }}>PicklePro research prototype · DLSU CAPIT-01</p>
      </main>
    </div>
  );
}
