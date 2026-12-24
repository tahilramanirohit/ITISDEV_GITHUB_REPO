import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowLeft } from "lucide-react";
import { getSharedReport, partnerErrorText, type SharedReport } from "../../lib/api/partners";
import { listGameShares, respondGameShare, type GameShare } from "../../lib/api/gameShares";
import { SKILL_INFO } from "../../lib/coaching/selfAssessment";
import { FeedbackForm } from "./FeedbackForm";
import { signedVideoUrl } from "../../lib/api/sessions";
import { CONTEXT_LABELS, FORMAT_LABELS } from "../../lib/api/types";
import { parseAnalysisResult } from "../../lib/analysis/contract";
import { acceptedPlayer, applyCorrections, type Correction } from "../../lib/analysis/corrections";
import { listCorrections } from "../../lib/api/corrections";
import { GREEN, INK, INK_2, WHITE_DIM } from "../theme";
import { Notice, PageHero, PrimaryButton, Sheet, cardStyle } from "../shell/primitives";
import { ResultView } from "../analysis/ResultView";
import { PeerNotes } from "./PeerNotes";
import type { VideoControls } from "../analysis/ResultView";

/** The shared video without a report (the analysis is not done or failed), so comments can still pin to a second. */
function PlainVideo({ src, owner, children }: { src: string; owner: string; children: (controls: VideoControls) => ReactNode }) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const seek = (s: number) => {
    if (!video) return;
    video.currentTime = s;
    video.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  return <>
    <section aria-label={`${owner}'s video`} className="space-y-2">
      <h2 className="text-lg font-bold" style={{ color: INK }}>Watch {owner}'s video</h2>
      <video ref={setVideo} src={src} controls playsInline preload="metadata" className="w-full rounded-[16px] bg-black" />
    </section>
    {children({ video, seek })}
  </>;
}

/** Only people who were in the game can rate it: say you played, or just leave comments. */
function DidYouPlay({ sb, sessionId, owner, onPlayed }: { sb: SupabaseClient; sessionId: string; owner: string; onPlayed: () => void }) {
  const [tag, setTag] = useState<GameShare | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { let active = true; void listGameShares(sb).then((l) => { if (active) setTag(l?.find((g) => g.session_id === sessionId && g.status === "pending") ?? null); }); return () => { active = false; }; }, [sb, sessionId]);
  if (!tag) return <Notice>Only players who were in this game can rate it. You can still leave {owner} a comment below.</Notice>;
  return <div className="rounded-[18px] p-4" style={cardStyle}>
    <p className="text-[17px] font-extrabold" style={{ color: INK }}>Did you play in this game?</p>
    <p className="mt-0.5 text-[15px]" style={{ color: INK_2 }}>Only players who were in it can rate {owner}. The game is added to your Sessions.</p>
    {error && <div className="mt-2"><Notice tone="error">{error}</Notice></div>}
    <PrimaryButton className="mt-3 w-full" disabled={busy} onClick={() => {
      setBusy(true); setError("");
      void respondGameShare(sb, tag.id, true).then(onPlayed).catch((e) => setError(partnerErrorText(e))).finally(() => setBusy(false));
    }}>Yes, I played</PrimaryButton>
  </div>;
}

/**
 * A session a partner shared with you: what they asked you to look at, raters for
 * those skills, the video report when it is shared (never goals, plan or audio),
 * and your notes on it.
 */
export default function SharedReportPage({ sb }: { sb: SupabaseClient; userId: string }) {
  const { sessionId = "" } = useParams();
  const [report, setReport] = useState<SharedReport | null>(null);
  const [error, setError] = useState("");
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [corrections, setCorrections] = useState<Correction[]>([]);
  useEffect(() => { let active = true; void listCorrections(sb, sessionId).then((c) => { if (active) setCorrections(c ?? []); }); return () => { active = false; }; }, [sb, sessionId]);

  useEffect(() => {
    let active = true;
    getSharedReport(sb, sessionId)
      .then((r) => { if (active) { setReport(r); setError(""); } })
      .catch((e) => { if (active) setError(partnerErrorText(e)); });
    return () => { active = false; };
  }, [sb, sessionId]);

  // Links last 5 minutes and are renewed while the page is open; once the share ends, renewal fails.
  const path = report?.video_path ?? null;
  useEffect(() => {
    if (!path) { setVideoUrl(null); return; }
    let active = true;
    const refresh = () => {
      signedVideoUrl(sb, path).then((url) => { if (active) setVideoUrl(url); }).catch(() => { if (active) setVideoUrl(null); });
    };
    refresh();
    const timer = window.setInterval(refresh, 4 * 60 * 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [sb, path]);

  const parsed = useMemo(() => {
    if (!report?.result) return null;
    try {
      return { ok: true as const, result: applyCorrections(parseAnalysisResult(report.result), corrections) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  }, [report, corrections]);

  const reload = () => void getSharedReport(sb, sessionId).then(setReport).catch(() => {});
  const back = <a href="#/players?section=shared" className="mb-3 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-bold" style={{ color: GREEN }}>
    <ArrowLeft size={16} aria-hidden="true" /> Community</a>;
  if (error) return <>{back}<Notice tone="warn">{error}</Notice></>;
  if (!report) return <>{back}<p className="text-sm" style={{ color: WHITE_DIM }}>Loading…</p></>;

  const s = report.session;
  const owner = s.owner_name;
  const skills = report.focus_skills ?? [];
  const withVideo = report.with_video ?? true;
  const notes = (controls: Parameters<typeof PeerNotes>[0]["controls"]) =>
    <PeerNotes sb={sb} sessionId={s.id} mode="partner" ownerName={owner} controls={controls} skills={skills} />;
  return <>
    {back}
    <PageHero eyebrow={`Shared by ${owner}`} title={s.title}
      subtitle={`${new Date(`${s.session_date}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} · ${CONTEXT_LABELS[s.session_context]} · ${FORMAT_LABELS[s.play_format]}`} />
    <Sheet className="space-y-4">
      {skills.length > 0 && <div className="rounded-[18px] p-4" style={cardStyle}>
        <p className="text-[17px] leading-snug" style={{ color: INK }}>{owner} asked you to look at{" "}
          {skills.map((k, i) => <span key={k}>{i > 0 && (i === skills.length - 1 ? " and " : ", ")}<b>{SKILL_INFO[k].label}</b></span>)}.</p>
        <p className="mt-1 text-[13px]" style={{ color: INK_2 }}>
          {withVideo ? "Watch the video below, then rate each skill." : "There's no video in this request: rate from what you saw when you played."}
          {" "}{owner}'s check-in, journal and plan stay private.</p>
      </div>}
      {skills.length > 0 && (report.can_rate === false
        ? <DidYouPlay sb={sb} sessionId={s.id} owner={owner} onPlayed={reload} />
        : <FeedbackForm sb={sb} sessionId={s.id} owner={owner} skills={skills} saved={report.my_ratings ?? {}} onSent={reload} />)}
      {skills.length === 0 && <Notice>{owner} shared this session's video report with you. Their goals, ratings and practice plan stay private.
        Comments you leave are shown to {owner}.</Notice>}
      {withVideo && parsed?.ok ? <ResultView result={parsed.result} videoUrl={videoUrl} sharedBy={owner} notes={notes} savedPlayer={acceptedPlayer(corrections)} />
        : withVideo && videoUrl ? <PlainVideo src={videoUrl} owner={owner}>{notes}</PlainVideo>
        : <>
          {withVideo && <Notice tone={parsed ? "error" : "info"}>{parsed ? `The report could not be read (${parsed.error}).`
            : `There is no video for this session yet. You can still leave ${owner} a comment about the whole session.`}</Notice>}
          {notes({ video: null, seek: () => undefined })}
        </>}
    </Sheet>
  </>;
}
