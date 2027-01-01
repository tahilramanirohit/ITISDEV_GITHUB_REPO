import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowDown, ArrowLeft, Copy, Pencil, RefreshCw, Trash2, Upload } from "lucide-react";
import { startTimeLabel } from "../../lib/coaching/sessionNames";
import {
  deleteSession, finalizeUpload, findPreviousCoachableResult, getSessionBundle, listAnalysisRuns, registerVideo, removeVideo, requestReanalysis, setClubVideo, setRawVideoKeep, signedVideoUrl,
  updateSessionDetails, type SessionBundle,
} from "../../lib/api/sessions";
import { CONTEXT_LABELS, FORMAT_LABELS, KIND_LABELS, sessionKind, type AnalysisRunSummary, type ImprovementGoal, type SessionRow } from "../../lib/api/types";
import { ContractError, parseAnalysisResult } from "../../lib/analysis/contract";
import { analysisProgress, deriveAnalysisState, failureHelp, shouldPoll, stateDescription, STATE_LABELS, type LocalUpload } from "../../lib/analysis/state";
import { config } from "../../lib/config";
import { startResumableUpload, type UploadHandle } from "../../lib/upload/tusUpload";
import { formatBytes, validateVideoFile } from "../../lib/upload/validate";
import {
  DEFAULT_UPLOAD_LIMITS, formatDuration, getUploadLimits, getUploadUsage, limitErrorText, probeVideo, uploadBlocker,
  type UploadLimits, type UploadUsage,
} from "../../lib/upload/limits";
import { initials, listOtherPlayers, saveOtherPlayers, shortId, type OtherPlayer } from "../../lib/api/players";
import { hasUploadConsent, loadCapture, recordUploadConsent, type Capture } from "../../lib/api/capture";
import { getSelfAssessment, type SelfAssessment } from "../../lib/api/selfAssessment";
import { GamePhases, type Phase } from "./GamePhases";
import type { CaptureStep } from "./CapturePanel";
import { BaselineNotice } from "./BaselineNotice";
import { ACCENT_INK, BLUE_SKY, BORDER, DISPLAY_FONT, INK, ORANGE, WHITE_DIM, WHITE_SUB, alpha } from "../theme";
import { Card, Chip, Notice, PreferenceSwitch, Sheet, fieldStyle, numStyle, pressable } from "../shell/primitives";
import { addBuddyGameVideo, buddyVideoErrorText, getBuddyGameVideo, setBuddyCanUse, type BuddyGameVideo } from "../../lib/api/buddyVideo";
import { FlatRow, FlatTitle } from "../shell/flat";
import { AnalysisParamsForm, PlayersOnCourtToggle, ProgressBar, defaultPlayersOnCourt, type AnalysisParams, type PlayersOnCourt } from "../analysis/AnalysisStatus";
import { CourtCorrection } from "../analysis/CourtCorrection";
import { analysisJobParams, updatedJobParams, type CourtConfirmation } from "../../lib/analysis/courtReview";
import { ResultView } from "../analysis/ResultView";
import { CorrectionReview } from "../analysis/Corrections";
import { listCorrections, suggestCorrection } from "../../lib/api/corrections";
import { acceptedPlayer, applyCorrections, coachableResult, type Correction } from "../../lib/analysis/corrections";
import { RateTeammates } from "../community/RateTeammates";
import { listClubVideos, type ClubVideo } from "../../lib/api/community";
import { WhoCanRate } from "./WhoCanRate";
import type { PreviousSession } from "../analysis/CoachingPanel";
import { CapturePanel } from "./CapturePanel";
import { PeerFeedback } from "../partners/PeerFeedback";
import { listPeerRatings } from "../../lib/api/partners";
import { listMyRequests } from "../../lib/api/buddy";
import { useDataUse } from "../onboarding/DataUse";
import { saveMainGoals } from "../../lib/api/profile";
import { startSkills } from "../../lib/coaching/goals";
import { sessionTrack, TRACK_LABELS } from "../../lib/coaching/tracks";
import { gameFeedback, loadFeedbackContext, type FeedbackContext } from "../selfAssessment/gameFeedback";
import { GameFeedbackView } from "../selfAssessment/GameFeedbackView";
import type { PeerRating } from "../../lib/coaching/peerFeedback";
import type { JumpRequest } from "../analysis/VideoOverlayPlayer";
import { PeerNotes } from "../partners/PeerNotes";
import { RecoveryCard, useInjury } from "../recovery/RecoveryCard";

const POLL_MS = 3000;

type DetailTab = "plan" | "players" | "video" | "journal";

export default function SessionDetail({ sb, userId }: { sb: SupabaseClient; userId: string }) {
  const { analytics } = useDataUse();
  const { sessionId = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const navigate = useNavigate();
  const [bundle, setBundle] = useState<SessionBundle | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [localUpload, setLocalUpload] = useState<LocalUpload>(null);
  const [params, setParams] = useState<AnalysisParams | null>({});
  // How many players the analyzer should look for; preset from the session's format once it loads.
  const [playersOnCourt, setPlayersOnCourt] = useState<PlayersOnCourt | null>(null);
  const [paramsError, setParamsError] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  // "auto" = upload without court points; the analyzer finds the court itself.
  const [confirmedCourt, setConfirmedCourt] = useState<CourtConfirmation | "auto" | null>("auto");
  // Off by default: the analyzer finds the court itself. On = review and mark court points before upload.
  const [markCourtMyself, setMarkCourtMyself] = useState(false);
  const [reanalysisFile, setReanalysisFile] = useState<File | null>(null);
  const [reanalysisCourt, setReanalysisCourt] = useState<CourtConfirmation | null>(null);
  const [useAutomaticCourt, setUseAutomaticCourt] = useState(false);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previous, setPrevious] = useState<PreviousSession | null>(null);
  const [runHistory, setRunHistory] = useState<AnalysisRunSummary[]>([]);
  const [detailsDraft, setDetailsDraft] = useState<{
    title: string; session_date: string; tournament_name: string; tournament_round: string;
    match_result: "win" | "loss" | null; match_score: string; partner: string; opponents: string[];
  } | null>(null);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  // The open part lives in the address, so the phone's back button returns to the game.
  const tab: DetailTab | null = requestedTab === "plan" || requestedTab === "players" || requestedTab === "video" || requestedTab === "journal" ? requestedTab : null;
  const setTab = (next: DetailTab) => {
    if (next !== activeTabRef.current) setSearchParams((prev) => { const q = new URLSearchParams(prev); q.set("tab", next); return q; });
    window.scrollTo({ top: 0 });
  };
  const activeTabRef = useRef<DetailTab | null>(null);
  const [loadError, setLoadError] = useState("");
  const injury = useInjury(sb);
  const loadedOnce = useRef(false);
  const [slow, setSlow] = useState(false);
  const [limits, setLimits] = useState<UploadLimits>(DEFAULT_UPLOAD_LIMITS);
  const [usage, setUsage] = useState<UploadUsage | null>(null);
  const [pendingDuration, setPendingDuration] = useState<number | null>(null);
  const [players, setPlayers] = useState<OtherPlayer[]>([]);
  // Pre-game / In-game / Post-game progress. Optional: on older databases the strip just shows no ticks.
  const [capture, setCapture] = useState<Capture | null>(null);
  const [context, setContext] = useState<FeedbackContext | null>(null);
  const [phasesLoaded, setPhasesLoaded] = useState(false);
  const [journalStep, setJournalStep] = useState<CaptureStep>(0);
  const uploadRef = useRef<UploadHandle | null>(null);
  const inFlight = useRef(false); // guards against double clicks before React re-renders

  const load = useCallback(async () => {
    try {
      setBundle(await getSessionBundle(sb, sessionId));
      loadedOnce.current = true;
      setLoadError("");
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Before the first load, show a recoverable error instead of an endless "Loading".
      if (loadedOnce.current) setError(message); else setLoadError(message);
    }
  }, [sb, sessionId]);
  useEffect(() => {
    if (bundle !== undefined && ((tab && tab !== "plan") || (phasesLoaded && context))) return setSlow(false);
    const timer = window.setTimeout(() => setSlow(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [bundle, tab, phasesLoaded, context]);

  useEffect(() => { void load(); }, [load]);
  // A game from a buddy session: who uploads, and the other player's video to add (update 15).
  const [buddyVideo, setBuddyVideo] = useState<BuddyGameVideo | null>(null);
  const loadedVideoId = bundle?.video?.id ?? null;
  useEffect(() => {
    let active = true;
    getBuddyGameVideo(sb, sessionId).then((b) => { if (active) setBuddyVideo(b); }).catch(() => {});
    return () => { active = false; };
  }, [sb, sessionId, loadedVideoId]);

  // A club game: the others' videos of it that this player may open (update 25).
  const [clubVideos, setClubVideos] = useState<ClubVideo[]>([]);
  const pairingId = bundle?.session.pairing_id ?? null;
  useEffect(() => {
    if (!pairingId) { setClubVideos([]); return; }
    let active = true;
    void listClubVideos(sb, pairingId).then((v) => { if (active) setClubVideos(v); }).catch(() => {});
    return () => { active = false; };
  }, [sb, pairingId]);

  // Peer feedback (WP5): partners' ratings and the player's goal skills.
  const [peerRatings, setPeerRatings] = useState<PeerRating[]>([]);
  const [checkIn, setCheckIn] = useState<SelfAssessment | null>(null);
  const [myName, setMyName] = useState<string | null>(null);
  const [mainGoals, setMainGoals] = useState<ImprovementGoal[] | null>(null);
  // "?t=15" (from a Home moment chip) opens the video at that second.
  const [videoSeek, setVideoSeek] = useState<JumpRequest>(() => {
    const t = Number(searchParams.get("t"));
    return searchParams.has("t") && Number.isFinite(t) && t >= 0 ? { time: t, id: Date.now() } : null;
  });
  const loadFeedback = useCallback(() => {
    // Each part is optional: before the partner updates, the session page works without them.
    void Promise.all([
      listPeerRatings(sb, sessionId).catch(() => []),
      loadFeedbackContext(sb, userId),
    ]).then(([peer, loaded]) => {
      const { profile } = loaded;
      setPeerRatings(peer);
      setContext(loaded);
      setMyName(profile?.display_name ?? null);
      setMainGoals(profile ? profile.main_goals ?? [] : null);
    });
  }, [sb, sessionId, userId]);
  useEffect(loadFeedback, [loadFeedback]);
  // Names shown on the video in place of "You" and "Player 2".
  const videoNames = useMemo(() => ({
    me: myName,
    partner: players.find((p) => p.role === "partner")?.display_name,
    opponents: players.filter((p) => p.role === "opponent").map((p) => p.display_name),
  }), [myName, players]);
  // The court map's challenge can add "Court positioning" to the player's focus areas.
  const positioningGoal = useMemo(() => mainGoals == null ? undefined : {
    active: mainGoals.includes("positioning"),
    onAdd: async () => {
      const next: ImprovementGoal[] = [...mainGoals.filter((g) => g !== "positioning"), "positioning"];
      await saveMainGoals(sb, userId, next);
      setMainGoals(next);
    },
  }, [mainGoals, sb, userId]);
  // Played from a buddy session: who with, so the plan can offer "Ask them for feedback?".
  const buddyRequestId = bundle?.session?.buddy_request_id ?? null;
  const [playedWith, setPlayedWith] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (!buddyRequestId) return setPlayedWith(null);
    let active = true;
    listMyRequests(sb).then((list) => {
      const r = list.find((x) => x.id === buddyRequestId);
      if (active) setPlayedWith(r ? { id: r.other_player_id, name: r.other_name } : null);
    }).catch(() => { if (active) setPlayedWith(null); });
    return () => { active = false; };
  }, [sb, buddyRequestId]);
  useEffect(() => { void getUploadLimits(sb).then(setLimits); }, [sb]);
  useEffect(() => { getUploadUsage(sb).then(setUsage).catch(() => setUsage(null)); }, [sb, bundle?.video?.id]);
  useEffect(() => { listOtherPlayers(sb, sessionId).then(setPlayers).catch(() => setPlayers([])); }, [sb, sessionId]);
  const loadPhases = useCallback(() => {
    void Promise.all([
      loadCapture(sb, sessionId).catch(() => null),
      getSelfAssessment(sb, sessionId).catch(() => null),
    ]).then(([c, a]) => { setCapture(c); setCheckIn(a); setPhasesLoaded(true); });
  }, [sb, sessionId]);
  useEffect(loadPhases, [loadPhases]);
  useEffect(() => setJournalStep(0), [sessionId]);
  useEffect(() => { void hasUploadConsent(sb).then(setConsentConfirmed).catch(() => setConsentConfirmed(false)); }, [sb]);
  const currentRunId = bundle?.job?.current_run_id;
  const runStatus = bundle?.job?.status;
  useEffect(() => {
    if (!currentRunId) { setRunHistory([]); return; }
    let active = true;
    listAnalysisRuns(sb, sessionId).then((runs) => { if (active) setRunHistory(runs); })
      .catch(() => { if (active) setRunHistory([]); });
    return () => { active = false; };
  }, [sb, sessionId, currentRunId, runStatus]);
  useEffect(() => () => uploadRef.current?.abort(), []);

  const state = bundle
    ? deriveAnalysisState({ video: bundle.video, job: bundle.job, result: bundle.result, localUpload })
    : null;

  // Poll while the worker has the job; results are read from the database, so
  // they survive reloads and appear in any tab.
  useEffect(() => {
    if (!state || !shouldPoll(state)) return;
    const id = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(id);
  }, [state, load]);

  // "?ask=…" (from Progress or Players) goes straight to asking for a rating.
  const wantsAsk = tab === "video" && searchParams.has("ask");
  useEffect(() => {
    if (!wantsAsk || !bundle) return;
    const timer = window.setTimeout(() => document.getElementById("peer-feedback")?.scrollIntoView({ block: "start" }), 300);
    return () => window.clearTimeout(timer);
  }, [wantsAsk, !bundle]); // eslint-disable-line react-hooks/exhaustive-deps -- once the game has loaded

  const uploadedPath = bundle?.video?.upload_status === "uploaded" && !bundle.video.raw_video_deleted_at
    && !bundle.video.raw_video_deleting_at ? bundle.video.storage_path : null;
  useEffect(() => {
    if (!uploadedPath) { setVideoUrl(null); return; }
    let active = true;
    const refresh = () => {
      signedVideoUrl(sb, uploadedPath)
        .then((url) => { if (active) setVideoUrl(url); })
        .catch(() => { if (active) setVideoUrl(null); });
    };
    refresh();
    const timer = window.setInterval(refresh, 4 * 60 * 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [sb, uploadedPath]);

  // What people who played say the video got wrong. Null before database update 19.
  const [corrections, setCorrections] = useState<Correction[] | null>(null);
  const resultRunId = bundle?.result?.run_id ?? bundle?.result?.id ?? null;
  const loadCorrections = useCallback(() => listCorrections(sb, sessionId).then(setCorrections), [sb, sessionId]);
  useEffect(() => { setCorrections(null); if (resultRunId) void loadCorrections(); }, [resultRunId, loadCorrections]);
  const waitingFixes = (corrections ?? []).filter((c) => c.status === "proposed");

  // The saved result as the video analysis made it, and with the corrections the player accepted.
  const original = useMemo(() => {
    if (!bundle?.result) return null;
    try {
      return { ok: true as const, result: parseAnalysisResult(bundle.result.result) };
    } catch (e) {
      return { ok: false as const, error: e instanceof ContractError ? e.message : String(e) };
    }
  }, [bundle?.result]);
  const parsed = useMemo(() => original?.ok ? { ok: true as const, result: applyCorrections(original.result, corrections ?? []) } : original, [original, corrections]);

  // Progress is optional context: a failed lookup just hides the comparison.
  const currentSession = bundle?.session;
  const hasResult = parsed?.ok === true;
  const sessionKey = currentSession ? `${currentSession.id}|${currentSession.session_date}` : "";
  useEffect(() => {
    if (!analytics || !currentSession || !hasResult) return setPrevious(null);
    let cancelled = false;
    findPreviousCoachableResult(sb, currentSession)
      .then((found) => {
        if (!cancelled) setPrevious(found ? { label: `${found.session.title} (${found.session.session_date})`, result: found.result } : null);
      })
      .catch(() => { if (!cancelled) setPrevious(null); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sessionKey tracks the fields used
  }, [sb, sessionKey, hasResult, analytics]);

  async function onFileSelected(file: File, court: CourtConfirmation | null) {
    if (!bundle || inFlight.current || !config.supabase || !params) return;
    setError("");
    if (!consentConfirmed && !consentChecked) return setError("Confirm recording consent before uploading.");
    const check = validateVideoFile(file, config.maxUploadBytes);
    if (!check.ok) return setError(check.error);
    let video = bundle.video;
    if (video && (video.original_filename !== file.name.slice(0, 255) || video.byte_size !== file.size)) {
      return setError(`An incomplete upload of "${video.original_filename}" (${formatBytes(video.byte_size)}) exists. Select that same file to resume, or remove it first.`);
    }
    inFlight.current = true;
    setLocalUpload({ phase: "uploading", progress: 0 });
    // Keep a phone's screen on while uploading: a locked screen pauses the transfer.
    let wakeLock: { release: () => Promise<void> } | null = null;
    try {
      wakeLock = await (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } })
        .wakeLock?.request("screen") ?? null;
    } catch { wakeLock = null; }
    try {
      if (!consentConfirmed) {
        await recordUploadConsent(sb, userId);
        setConsentConfirmed(true);
      }
      if (!video) {
        video = await registerVideo(sb, { ownerId: userId, sessionId: bundle.session.id, file, mimeType: check.mimeType, extension: check.extension, durationS: pendingDuration });
        setBundle({ ...bundle, video });
      }
      uploadRef.current = startResumableUpload(sb, config.supabase.url, {
        file, objectName: video.storage_path, contentType: check.mimeType,
        onProgress: (f) => setLocalUpload({ phase: "uploading", progress: f }),
      });
      await uploadRef.current.done;
      setLocalUpload({ phase: "finalizing", progress: 1 });
      const courtCount = playersOnCourt ?? defaultPlayersOnCourt(bundle.session.play_format);
      await finalizeUpload(sb, video.id, analysisJobParams({ ...params, players_on_court: courtCount }, court));
    } catch (e) {
      const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
      setError(limitErrorText(message) ?? `Upload failed: ${message}. Select the same file again to resume.`);
    } finally {
      void wakeLock?.release().catch(() => {});
      uploadRef.current = null;
      inFlight.current = false;
      setLocalUpload(null);
      await load();
    }
  }

  /** The player who was asked adds the asker's video of the same buddy game: copied, then analysed for them. */
  async function addFromBuddy() {
    if (!bundle || inFlight.current || !params) return;
    setError("");
    if (!consentConfirmed && !consentChecked) return setError("Confirm recording consent before adding the video.");
    inFlight.current = true;
    setLocalUpload({ phase: "finalizing", progress: 1 });
    try {
      if (!consentConfirmed) {
        await recordUploadConsent(sb, userId);
        setConsentConfirmed(true);
      }
      const courtCount = playersOnCourt ?? defaultPlayersOnCourt(bundle.session.play_format);
      await addBuddyGameVideo(sb, bundle.session.id, analysisJobParams({ ...params, players_on_court: courtCount }, null));
    } catch (e) {
      setError(buddyVideoErrorText(e));
    } finally {
      inFlight.current = false;
      setLocalUpload(null);
      await load();
    }
  }

  async function run(action: () => Promise<unknown>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
      await load();
    }
  }

  if (bundle === undefined || (bundle && (!tab || tab === "plan") && (!phasesLoaded || !context) && !slow)) {
    const retry = () => { setLoadError(""); setSlow(false); void load(); };
    if (loadError || slow) {
      return <div className="space-y-4">
        <a href="#/sessions" className="inline-flex items-center gap-1 text-sm font-semibold" style={{ color: BLUE_SKY }}><ArrowLeft size={16} /> Sessions</a>
        <Notice tone={loadError ? "error" : "warn"}>
          {loadError ? `This session could not be loaded: ${loadError}` : "This session is taking longer than usual to load. Check your connection."}
        </Notice>
        <div className="flex gap-2">
          <button type="button" onClick={retry} className="inline-flex min-h-[44px] items-center gap-2 rounded-[12px] px-4 text-sm font-bold" style={{ background: "var(--pp-strong)", color: "var(--pp-on-strong)" }}><RefreshCw size={14} /> Try again</button>
          <a href="#/sessions" className="inline-flex min-h-[44px] items-center rounded-xl px-4 text-sm font-semibold" style={{ border: `1px solid ${BORDER}` }}>Back to sessions</a>
        </div>
      </div>;
    }
    return <div className="space-y-4" role="status" aria-live="polite" aria-label="Loading session">
      <span className="sr-only">Loading session…</span>
      <div className="h-5 w-24 animate-pulse rounded-full" style={{ background: "var(--pp-line)" }} />
      <div className="h-36 animate-pulse rounded-[14px]" style={{ background: "var(--pp-surface-2)" }} />
      <div className="h-12 animate-pulse rounded-[14px]" style={{ background: "var(--pp-line)" }} />
      <div className="h-64 animate-pulse rounded-[14px]" style={{ background: "var(--pp-surface-2)" }} />
    </div>;
  }
  if (bundle === null) {
    return <Notice tone="error">Session not found. It may have been deleted, or it belongs to another account.</Notice>;
  }
  const { session, video, job } = bundle;
  const savedPlayers = job?.params?.players_on_court;
  const jobPlayers: PlayersOnCourt | null = savedPlayers === 2 || savedPlayers === 4 ? savedPlayers : null;
  const courtCount: PlayersOnCourt = playersOnCourt ?? jobPlayers ?? defaultPlayersOnCourt(session.play_format);
  const selfMode = (session.review_mode ?? "video") === "self";
  const track = sessionTrack(session);
  // Every game opens on its feedback; the video, players and journal are one tap away.
  const activeTab: DetailTab = tab ?? "plan";
  activeTabRef.current = activeTab;
  const phase: Phase | null = activeTab === "plan" ? "in" : activeTab === "journal" ? (journalStep === 0 ? "pre" : "post") : null;
  /** Nothing to add when practising alone. */
  const scored = !!(session.match_result || session.match_score) || sessionKind(session) === "solo";
  const openPhase = (p: Phase) => {
    if (p === "in") {
      setTab("plan");
      if (!scored) editDetails();
    }
    else { setJournalStep(p === "pre" ? 0 : 1); setTab("journal"); }
  };
  const recovery = capture?.recovery ? { soreness: capture.recovery.soreness, exertion: capture.recovery.exertion } : null;
  const shared: FeedbackContext = context ?? { profile: null, trackRatings: [], goals: [], recent: [] };
  const feedback = gameFeedback({ session, context: shared, ratings: peerRatings, result: coachableResult(original?.ok ? original.result : null, corrections ?? []), recovery, injured: !!injury.open });
  // Skills to offer first when asking for a rating: this track's goals, then where the player started.
  const goalSkills = [...new Set([...shared.goals.flatMap((g) => g.status === "active" && g.track === track && g.skill ? [g.skill] : []),
    ...feedback.focus.map((f) => f.skill), ...startSkills(shared.profile?.baseline_ratings, shared.profile?.main_goals ?? [])])];
  const loggingOnly = session.play_format === "wall_practice" || session.play_format === "ball_machine";
  const canChangeVideo = !loggingOnly && (state === "not_uploaded" || state === "upload_incomplete");
  /** In a buddy game the player who was asked adds the asker's video instead of uploading (update 15). */
  const askedNoVideo = canChangeVideo && state === "not_uploaded" && buddyVideo?.role === "asked";
  const finished = state === "completed" || state === "insufficient_data" || state === "failed";
  const hasFeedback = state === "completed" || state === "insufficient_data";
  const stepTitle = loggingOnly ? "Practice log · no video analysis"
    : state === "not_uploaded" ? "Add your video"
    : state === "upload_incomplete" ? "Finish uploading your video"
    : state === "queued" ? "Waiting to analyze your video"
    : state === "processing" ? "Analyzing your video"
    : state === "failed" ? "Your video needs attention"
    : hasFeedback ? "Your video review is ready" : "Uploading your video";

  // Once there is a report, the upload record, re-run and other controls live under "Video settings" in it.
  const reportReady = hasFeedback && !!parsed?.ok;
  const videoControls = <>
        {video && (
          <details className="mb-3">
            <summary className="cursor-pointer text-sm font-semibold" style={{ color: BLUE_SKY }}>Research details: upload record, IDs and times</summary>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 rounded-[14px] p-3 text-sm sm:grid-cols-3" style={{ background: "var(--pp-surface-2)", border: `1px solid ${BORDER}` }} aria-label="Upload record">
            <div className="col-span-2 sm:col-span-3"><dt className="sr-only">File</dt><dd className="truncate font-semibold" style={{ color: "var(--pp-ink)" }}>{video.original_filename}</dd></div>
            <div><dt className="text-xs" style={{ color: WHITE_SUB }}>Upload ID</dt><dd className="font-mono" title={video.id}>{shortId(video.id)}</dd></div>
            <div><dt className="text-xs" style={{ color: WHITE_SUB }}>Size{video.duration_s ? " · length" : ""}</dt><dd>{formatBytes(video.byte_size)}{video.duration_s ? ` · ${formatDuration(video.duration_s)}` : ""}</dd></div>
            <div><dt className="text-xs" style={{ color: WHITE_SUB }}>Registered</dt><dd>{new Date(video.created_at).toLocaleString()}</dd></div>
            <div><dt className="text-xs" style={{ color: WHITE_SUB }}>Upload finished</dt><dd>{video.uploaded_at ? new Date(video.uploaded_at).toLocaleString() : "Not yet"}</dd></div>
            {job && <div><dt className="text-xs" style={{ color: WHITE_SUB }}>Analysis job</dt><dd className="font-mono" title={job.id}>{shortId(job.id)}{job.attempts > 0 ? ` · try ${job.attempts}/${job.max_attempts}` : ""}</dd></div>}
            {job?.finished_at && <div><dt className="text-xs" style={{ color: WHITE_SUB }}>Analysis finished</dt><dd>{new Date(job.finished_at).toLocaleString()}</dd></div>}
          </dl>
          </details>
        )}
        {buddyVideo?.role === "asker" && video?.upload_status === "uploaded" && !video.raw_video_deleted_at && (
          <div className="mb-3 rounded-[16px] px-4" style={{ background: "var(--pp-surface-2)", border: `1px solid ${BORDER}` }}>
            <PreferenceSwitch label={`Let ${buddyVideo.other_name} use this video`}
              detail={`${buddyVideo.other_name} played this game with you and can add the video to their own session for their own analysis.`}
              checked={buddyVideo.my_video_allowed !== false} disabled={busy}
              onChange={() => void run(async () => {
                const next = buddyVideo.my_video_allowed === false;
                await setBuddyCanUse(sb, video.id, next);
                setBuddyVideo({ ...buddyVideo, my_video_allowed: next });
              })} />
          </div>
        )}
        {video?.raw_video_deleted_at && <Notice tone="info">The raw recording has expired and was removed. Your saved report remains available.</Notice>}
        {video?.raw_video_deleting_at && !video.raw_video_deleted_at && <Notice tone="info">The raw recording is being removed. Your saved report remains available.</Notice>}
        {video?.raw_video_expires_at && !video.raw_video_deleted_at && !video.raw_video_deleting_at && (
          <div className="mb-3 text-sm" style={{ color: WHITE_DIM }}>
            <p>{video.raw_video_kept ? "You chose to keep this raw recording." : `Raw recording scheduled for deletion on ${new Date(video.raw_video_expires_at).toLocaleDateString()}.`}</p>
            <button type="button" disabled={busy} className="mt-1 underline disabled:opacity-40"
              style={{ color: BLUE_SKY }}
              onClick={() => void run(() => setRawVideoKeep(sb, video.id, !video.raw_video_kept))}>
              {video.raw_video_kept ? "Resume automatic deletion" : "Keep this recording"}
            </button>
          </div>
        )}
        {localUpload && (
          <div className="space-y-1 mb-3">
            <ProgressBar fraction={localUpload.progress} />
            <p className="text-sm" style={{ color: WHITE_SUB }}>
              {localUpload.phase === "finalizing" ? "Registering upload…" : `${Math.round(localUpload.progress * 100)}% uploaded`}
            </p>
          </div>
        )}
        {state === "processing" && job && job.status === "processing" && (() => {
          const p = analysisProgress(job, Date.now());
          return (
            <div className="space-y-1 mb-3" data-testid="analysis-progress">
              <ProgressBar fraction={p.fraction} label="Analysis progress" />
              <p className="text-sm" style={{ color: WHITE_SUB }}>{p.text}</p>
              {p.stale && (
                <Notice tone="warn">
                  No update from the analyzer for a few minutes. Check that the analysis computer is awake and its worker is still running
                  (start_mac_worker.sh on a Mac, start_worker.bat on Windows). If it was stopped, start it again and the analysis will be retried.
                </Notice>
              )}
            </div>
          );
        })()}
        {state === "failed" && job?.error_code && (
          <div className="mb-3">
            <Notice tone="error">
              <strong>{failureHelp(job.error_code).title}.</strong> {failureHelp(job.error_code).action}
              {job.error_message && (
                <details className="mt-1">
                  <summary className="cursor-pointer">Technical details</summary>
                  <span className="font-mono">{job.error_code}: {job.error_message}</span>
                </details>
              )}
            </Notice>
          </div>
        )}

        {canChangeVideo && config.trialNoWorker && <Notice tone="info">Video upload is paused on this public trial because analysis is not running online. You can explore the sample dashboard and try session planning and check-in.</Notice>}
        {askedNoVideo && buddyVideo?.role === "asked" && !config.trialNoWorker && (
          <section aria-label={`${buddyVideo.other_name}'s video of this game`} className="space-y-3 rounded-[18px] p-4" style={{ background: "var(--pp-surface-2)", border: `1px solid ${BORDER}` }}>
            {buddyVideo.video && buddyVideo.allowed ? <>
              <p className="text-base font-bold" style={{ color: INK }}>{buddyVideo.other_name} uploaded the video of this game</p>
              <p className="text-sm" style={{ color: WHITE_DIM }}>{buddyVideo.video.original_filename} · {formatBytes(buddyVideo.video.byte_size)}.
                Add it here to get your own analysis. Nothing to upload.</p>
              {!consentConfirmed && <label className="flex items-start gap-2 text-sm" style={{ color: WHITE_DIM }}>
                <input type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} />
                <span>I confirm that every person visible in this recording agreed to it being used for PicklePro analysis.
                  Raw video is removed 30 days after analysis unless I keep it. <a href="#/privacy" className="underline" style={{ color: BLUE_SKY }}>Data and privacy</a></span>
              </label>}
              <PlayersOnCourtToggle value={courtCount} onChange={setPlayersOnCourt} />
              <button type="button" disabled={!!localUpload || !params} onClick={() => void addFromBuddy()}
                className={`flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full px-5 text-base font-extrabold disabled:opacity-50 ${pressable}`}
                style={{ background: "var(--pp-action)", color: "var(--pp-on-action)" }}>
                <Copy size={18} aria-hidden="true" /> {localUpload ? "Adding…" : `Add ${buddyVideo.other_name}'s video`}</button>
            </> : buddyVideo.video ? <>
              <p className="text-base font-bold" style={{ color: INK }}>{buddyVideo.other_name} turned off sharing this video</p>
              <p className="text-sm" style={{ color: WHITE_DIM }}>Ask {buddyVideo.other_name} to turn on "Let you use this video" in their session's Video tab.</p>
            </> : <>
              <p className="text-base font-bold" style={{ color: INK }}>{buddyVideo.other_name} uploads the video of this game</p>
              <p className="text-sm" style={{ color: WHITE_DIM }}>{buddyVideo.other_name} asked you to play, so they add the video. Once it's uploaded,
                you can add it here with one tap. Your practice plan works without it.</p>
            </>}
          </section>
        )}
        {canChangeVideo && !config.trialNoWorker && !askedNoVideo && (
          <div className="space-y-3">
            <BaselineNotice />
            <details className="rounded-[16px] p-3" style={{ border: `1px solid ${BORDER}` }}>
              <summary className="min-h-[44px] cursor-pointer py-3 text-sm font-semibold" style={{ color: BLUE_SKY }}>More recording tips</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm" style={{ color: WHITE_DIM }}>
                <li>Use a stable tripod behind a baseline, high enough to see players and court lines.</li>
                <li>Keep the full court visible in landscape at 1080p (720p minimum) and at least 30 fps.</li>
                <li>Use good light and avoid players crossing out of the frame.</li>
                <li>Ask every visible player for recording and upload consent before filming.</li>
                <li>On a phone, record at 1080p and 30 fps (iPhone: Settings → Camera → Record Video). Videos over 50 MB won't upload, so trim to a rally or two first. On iPhone, Settings → Camera → Formats → Most Compatible avoids playback problems.</li>
                <li>Keep this page open and the screen on until the upload reaches 100%. If it stops, choose the same video again to resume.</li>
              </ul>
            </details>
            {!consentConfirmed && <label className="flex items-start gap-2 text-sm" style={{ color: WHITE_DIM }}>
              <input type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} />
              <span>I confirm that every person visible in this recording agreed to be recorded and uploaded for PicklePro analysis.
                Raw video is automatically removed 30 days after analysis unless I choose to keep it. The report remains saved. <a href="#/privacy" className="underline" style={{ color: BLUE_SKY }}>Data and privacy</a></span>
            </label>}
            {state !== "upload_incomplete" && <PlayersOnCourtToggle value={courtCount} onChange={setPlayersOnCourt} />}
            <label className={`flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-base font-extrabold ${pressable}`}
              style={{ background: "var(--pp-action)", color: "var(--pp-on-action)", opacity: params ? 1 : 0.45 }}>
              <Upload size={18} aria-hidden="true" /> {state === "upload_incomplete" ? "Resume upload (select the same file)" : markCourtMyself ? "Choose video & review court" : "Choose video & upload"}
              <input type="file" accept="video/mp4,video/quicktime,video/webm,video/x-msvideo" className="hidden"
                disabled={!params || !!localUpload}
                onChange={(e) => {
                  const f = e.target.files?.[0]; e.target.value = "";
                  if (!f) return;
                  const check = validateVideoFile(f, Math.min(config.maxUploadBytes, limits.max_file_bytes));
                  if (!check.ok) { setError(check.error); return; }
                  setError("");
                  // Resuming the same file skips the new-upload limits; it is already registered.
                  void probeVideo(f).then((meta) => {
                    const blocker = state === "upload_incomplete" ? null : uploadBlocker(f, meta.duration, limits, usage, meta);
                    if (blocker) { setError(blocker); return; }
                    setPendingDuration(meta.duration);
                    if (markCourtMyself) { setPendingFile(f); setConfirmedCourt(null); return; }
                    // Default: upload straight away and let the analyzer map the court.
                    setConfirmedCourt("auto");
                    void onFileSelected(f, null);
                  });
                }} />
            </label>
            {pendingFile && <CourtCorrection key={`${pendingFile.name}:${pendingFile.size}`} file={pendingFile}
              onConfirm={(court) => {
                setConfirmedCourt(court); setPendingFile(null);
                void onFileSelected(pendingFile, court);
              }}
              onAutomatic={() => {
                setConfirmedCourt("auto"); setPendingFile(null);
                void onFileSelected(pendingFile, null);
              }} onCancel={() => setPendingFile(null)} />}
            <div className="rounded-[14px] p-3 text-sm" style={{ background: "var(--pp-surface-2)", border: `1px solid ${BORDER}` }} data-testid="upload-limits">
              <p className="font-semibold" style={{ color: "var(--pp-ink)" }}>Upload limits</p>
              <ul className="mt-1 grid gap-x-4 gap-y-0.5 sm:grid-cols-2" style={{ color: WHITE_DIM }}>
                <li>Up to {formatBytes(Math.min(config.maxUploadBytes, limits.max_file_bytes))} per video</li>
                <li>{formatDuration(limits.min_duration_s)} to {formatDuration(limits.max_duration_s)} long</li>
                <li>Landscape, 720p or higher (1080p recommended)</li>
                <li>{usage ? `${usage.uploadsToday} of ${limits.max_uploads_per_day}` : `Up to ${limits.max_uploads_per_day}`} uploads today</li>
                <li>{usage ? `${usage.storedBytes ? formatBytes(usage.storedBytes) : "0 MB"} of ${formatBytes(limits.max_total_bytes)}` : formatBytes(limits.max_total_bytes)} storage used</li>
              </ul>
              <p className="mt-2 text-xs" style={{ color: WHITE_SUB }}>MP4, MOV, WEBM or AVI, 720p and 30 fps or higher; 1080p gives the best court mapping. Trim to a rally clip on your device first. {session.pairing_id && session.club_video ? "Only you and the players from this game can watch it" : "Your upload is private"}, and raw video is removed 30 days after analysis unless you keep it.</p>
            </div>
            <p className="text-sm" style={{ color: WHITE_DIM }}>The analyzer finds the court lines by itself. If it gets them wrong, you can correct them later with "Re-run analysis".</p>
            <details className="rounded-xl p-3" style={{ border: `1px solid ${BORDER}` }}>
              <summary className="min-h-[44px] cursor-pointer py-3 text-sm font-semibold" style={{ color: BLUE_SKY }}>Advanced analysis options</summary>
              <label className="mt-3 flex items-start gap-2 text-sm" style={{ color: WHITE_DIM }}>
                <input type="checkbox" className="mt-0.5 h-5 w-5" checked={markCourtMyself} onChange={(e) => setMarkCourtMyself(e.target.checked)} />
                <span>Mark the court points myself before uploading (for unusual camera angles)</span>
              </label>
              <div className="mt-3"><AnalysisParamsForm playFormat={session.play_format} showPlayers={false} onChange={(p, err) => { setParams(p); setParamsError(err); }} /></div>
            </details>
            {state === "upload_incomplete" && video && (
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy || !confirmedCourt} onClick={() => void run(() => finalizeUpload(sb, video.id, analysisJobParams({ ...(params ?? {}), players_on_court: courtCount }, confirmedCourt === "auto" ? null : confirmedCourt)))}
                  className="rounded-xl px-3 py-1.5 text-sm font-semibold disabled:opacity-40" style={{ color: BLUE_SKY, border: `1px solid ${alpha(BLUE_SKY, 38)}` }}>
                  Check if the upload finished{!confirmedCourt ? " (review the court first)" : ""}
                </button>
                <button type="button" disabled={busy} onClick={() => void run(() => removeVideo(sb, video))}
                  className="rounded-xl px-3 py-1.5 text-sm font-semibold disabled:opacity-40" style={{ color: ORANGE, border: `1px solid ${alpha(ORANGE, 38)}` }}>
                  Remove incomplete upload
                </button>
              </div>
            )}
          </div>
        )}

        {finished && job && !video?.raw_video_deleted_at && !video?.raw_video_deleting_at && !config.trialNoWorker && (
          <details className="mt-2">
            <summary className="text-sm font-semibold cursor-pointer" style={{ color: BLUE_SKY }}>Re-run analysis with different inputs</summary>
            <div className="mt-3 space-y-3">
              <AnalysisParamsForm playFormat={session.play_format} initialPlayers={jobPlayers ?? undefined} onChange={(p, err) => { setParams(p); setParamsError(err); }} />
              <p className="text-sm" style={{ color: WHITE_SUB }}>The saved court setup is kept unless you choose a new correction or automatic mapping.</p>
              <label className="flex items-center gap-2 text-sm" style={{ color: WHITE_DIM }}>
                <input type="checkbox" checked={useAutomaticCourt} onChange={(e) => { setUseAutomaticCourt(e.target.checked); setReanalysisCourt(null); setReanalysisFile(null); }} />
                Use automatic court mapping instead
              </label>
              {!useAutomaticCourt && <label className="block text-sm" style={{ color: WHITE_DIM }}>
                Correct the saved court using the same local video
                <input type="file" accept="video/mp4,video/quicktime,video/webm,video/x-msvideo" className="mt-1 block text-sm"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null; e.target.value = "";
                    if (!file) return;
                    if (file.name.slice(0, 255) !== video?.original_filename || file.size !== video?.byte_size) {
                      setError("Choose the same local video used for this upload to correct its court."); return;
                    }
                    setError(""); setReanalysisFile(file);
                  }} />
              </label>}
              {reanalysisFile && !useAutomaticCourt && <CourtCorrection file={reanalysisFile}
                onConfirm={(court) => { setReanalysisCourt(court); setReanalysisFile(null); }}
                onCancel={() => setReanalysisFile(null)} />}
              {reanalysisCourt && <Notice tone="info">New court correction ready for the next analysis run.</Notice>}
              <button type="button" disabled={busy || !params}
                onClick={() => void run(() => requestReanalysis(sb, job.id,
                  updatedJobParams(job.params, params ?? {}, reanalysisCourt, useAutomaticCourt)))}
                className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-40"
                style={{ background: "var(--pp-strong)", color: "var(--pp-on-strong)" }}>
                <RefreshCw size={14} /> Re-run analysis
              </button>
              <p className="text-sm" style={{ color: WHITE_SUB }}>The previous report remains saved until the new analysis finishes.</p>
            </div>
          </details>
        )}
        {paramsError && <div className="mt-2"><Notice tone="error">{paramsError}</Notice></div>}
  </>;
  const runHistoryBlock = <details className="rounded-[14px] p-4" style={{ border: `1px solid ${BORDER}` }}>
        <summary className="cursor-pointer text-base font-semibold" style={{ color: BLUE_SKY }}>Research details: analysis history ({runHistory.length} run{runHistory.length === 1 ? "" : "s"})</summary>
        <p className="mt-1 text-sm" style={{ color: WHITE_DIM }}>Each reanalysis is saved as a separate run. The active report changes only after a new run completes.</p>
        <ul className="mt-3 space-y-2 text-sm">
          {runHistory.map((run) => <li key={run.id} className="flex flex-wrap justify-between gap-2 border-b py-2" style={{ borderColor: BORDER }}>
            <span>Run {run.run_number}{session.active_run_id === run.id ? " · active report" : ""}</span>
            <span style={{ color: WHITE_DIM }}>{run.status}{run.result_status ? ` · ${run.result_status.replaceAll("_", " ")}` : ""} · {run.metric_definition_version}</span>
          </li>)}
        </ul>
      </details>;
  const openDetails = () => setDetailsDraft({
    title: session.title, session_date: session.session_date,
    tournament_name: session.tournament_name ?? "", tournament_round: session.tournament_round ?? "",
    match_result: session.match_result ?? null, match_score: session.match_score ?? "",
    partner: players.find((p) => p.role === "partner")?.display_name ?? "",
    opponents: [0, 1].map((i) => players.filter((p) => p.role === "opponent")[i]?.display_name ?? ""),
  });

  function editDetails() {
    openDetails();
    setTab("players");
    window.setTimeout(() => document.getElementById("edit-details")?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
  }
  const partners = players.filter((p) => p.role === "partner").map((p) => p.display_name);
  const opponents = players.filter((p) => p.role === "opponent").map((p) => p.display_name);
  const phasesDone = { pre: !!capture?.checkin, in: scored, post: !!(capture?.recovery || capture?.reflection) };
  const allDone = phasesDone.pre && phasesDone.in && phasesDone.post;
  const checklist = <GamePhases current={phase} onOpen={openPhase} done={phasesDone} />;
  const resultBlock = <div>
    <GameResult session={session} partners={partners} opponents={opponents} />
    {session.notes && <p className="mt-2 text-[15px] leading-relaxed" style={{ color: WHITE_DIM }}>{session.notes}</p>}
  </div>;
  const partTitle = { plan: "", players: "Players", video: "Video", journal: "Journal" }[activeTab];

  return (
    <div>
      <section className="pb-4" style={{ color: INK }}>
        <div className="flex items-center justify-between gap-3">
          {activeTab === "plan"
            ? <a href="#/sessions" className="-ml-1 inline-flex min-h-[44px] items-center gap-1 px-1 text-[15px] font-semibold" style={{ color: ACCENT_INK }}><ArrowLeft size={18} aria-hidden="true" /> Sessions</a>
            : <button type="button" onClick={() => setTab("plan")} className={`-ml-1 inline-flex min-h-[44px] min-w-0 items-center gap-1 px-1 text-left text-[15px] font-semibold ${pressable}`} style={{ color: ACCENT_INK }}>
              <ArrowLeft size={18} aria-hidden="true" className="shrink-0" /> <span className="truncate">{session.title}</span></button>}
          <div className="-mr-2 flex shrink-0 items-center">
            <button type="button" aria-label="Rename session" onClick={editDetails}
                className={`grid h-11 w-11 place-items-center rounded-full ${pressable}`} style={{ color: ACCENT_INK }}><Pencil size={18} aria-hidden="true" /></button>
            <button type="button" title="Delete session" aria-label="Delete session" disabled={busy || state === "uploading" || state === "processing"}
            onClick={() => { if (window.confirm("Delete this session with its ratings, video and results?")) void run(async () => { await deleteSession(sb, bundle); navigate("/sessions"); }); }}
            className={`grid h-11 w-11 place-items-center rounded-full ${pressable}`} style={{ color: WHITE_DIM }}>
            <Trash2 size={18} aria-hidden="true" />
          </button>
          </div>
        </div>
        {activeTab === "plan"
          ? <h1 className="mt-1 break-words text-base font-bold" style={{ color: WHITE_DIM }}>{session.title}</h1>
          : <h1 className="mt-1 text-[2.125rem] font-extrabold leading-[1.08] tracking-[-0.03em]" style={{ fontFamily: DISPLAY_FONT }}>{partTitle}</h1>}
      </section>
      <Sheet>
      <div className="space-y-4">

      {activeTab === "plan" && <div className="space-y-7">
        {injury.open && <RecoveryCard sb={sb} injury={injury.open} onChanged={() => void injury.reload()} showPlan={false} />}
        <GameFeedbackView key={session.id} session={session} feedback={feedback} old={checkIn} injured={!!injury.open}
          result={resultBlock} checklist={phasesLoaded && !allDone ? checklist : undefined}
          received={<PeerFeedback part="received" sb={sb} sessionTitle={session.title} sessionId={session.id} hasVideo={!!uploadedPath} selfRatings={null} peerRatings={peerRatings}
            goalSkills={goalSkills} onChanged={loadFeedback}
            onWatch={uploadedPath ? (time) => { setTab("video"); setVideoSeek({ time, id: Date.now() }); } : undefined} />} />
        <section aria-label="More from this game" className="lg:max-w-xl">
          <FlatTitle>More from this game</FlatTitle>
          {waitingFixes.length > 0 && <FlatRow title={waitingFixes.length === 1 ? "1 video correction to check" : `${waitingFixes.length} video corrections to check`}
            detail={`From ${[...new Set(waitingFixes.map((c) => c.author_name.split(" ")[0]))].join(" and ")}`} onClick={() => setTab("video")} />}
          {clubVideos.map((v) => <FlatRow key={v.session_id} title={`Watch ${v.name.split(" ")[0]}'s video`} detail="From this game. Fix anything the video got wrong." href={`#/shared-game/${v.session_id}`} />)}
          {sessionKind(session) !== "solo" && <FlatRow title="Ask a player to rate this game" detail="Partners and opponents can both rate you" onClick={() => setTab("players")} />}
          <FlatRow title="Players" detail={[...partners, ...opponents].join(", ") || (sessionKind(session) === "solo" ? "Just you" : "Add who you played with")} onClick={() => setTab("players")} />
          <FlatRow title="Video" detail={loggingOnly ? "No video analysis for this practice" : !state || state === "not_uploaded" ? "Add one to see where you stood" : STATE_LABELS[state]} onClick={() => setTab("video")} />
          <FlatRow title="Journal" detail="Sleep, warm-up, recovery and notes" onClick={() => setTab("journal")} />
          <FlatRow title="Film your next game" detail="See where you stood on the court map" href="#/new?mode=video" />
          {phasesLoaded && allDone && checklist}
        </section>
      </div>}
      {activeTab === "journal" && <div className="space-y-5">{checklist}<CapturePanel key={session.id} sb={sb} session={session}
        step={journalStep} onStepChange={setJournalStep} onSaved={loadPhases} onSessionUpdated={() => void load()}
        injury={injury.loaded ? injury.open : undefined} onInjuryChanged={() => void injury.reload()} /></div>}

      {activeTab === "players" && <div className="space-y-4">
        {(session.tournament_name || session.match_result || session.match_score) && <Card>
          <p className="text-xs font-extrabold" style={{ color: WHITE_SUB }}>Result</p>
          <p className="mt-1 text-2xl font-extrabold" style={{ color: "var(--pp-ink)" }}>{session.match_result === "win" ? "Won" : session.match_result === "loss" ? "Lost" : "Not set"}
            {session.match_score && <span className="ml-2 text-base font-semibold" style={{ color: WHITE_DIM }}>{session.match_score}</span>}</p>
          {session.tournament_name && <p className="text-sm" style={{ color: WHITE_DIM }}>{session.tournament_name}{session.tournament_round ? ` · ${session.tournament_round}` : ""}</p>}
        </Card>}
        <Card>
          <h2 className="text-base font-bold" style={{ fontFamily: DISPLAY_FONT }}>Who played</h2>
          {sessionKind(session) === "solo" ? <p className="mt-2 text-sm" style={{ color: WHITE_DIM }}>Solo practice: just you.</p> : (
            <ul className="mt-3 grid grid-cols-4 gap-2 text-center text-xs font-semibold">
              {[{ name: "You", role: "" }, ...players.map((p) => ({ name: p.display_name, role: p.role === "partner" ? "Partner" : "Opponent" }))].map((p, i) => (
                <li key={`${p.name}-${i}`} className="min-w-0">
                  <span className="mx-auto mb-1 grid h-12 w-12 place-items-center rounded-full text-sm font-extrabold"
                    style={i === 0 ? { background: "var(--pp-strong)", color: "var(--pp-on-strong)" } : { background: "var(--pp-surface-2)", color: "var(--pp-ink)" }}>{i === 0 ? "ME" : initials(p.name)}</span>
                  <span className="block truncate" style={{ color: "var(--pp-ink)" }}>{p.name}</span>
                  {p.role && <span className="block text-xs" style={{ color: WHITE_SUB }}>{p.role}</span>}
                </li>
              ))}
            </ul>)}
          {sessionKind(session) !== "solo" && players.length === 0 && <p className="mt-2 text-sm" style={{ color: WHITE_DIM }}>No names added yet.</p>}
          {!detailsDraft && <button type="button" className="mt-4 inline-flex min-h-[44px] items-center rounded-[12px] px-5 text-sm font-bold"
            style={{ border: `1px solid ${BORDER}`, color: "var(--pp-ink)" }}
            onClick={openDetails}>Edit details &amp; players</button>}
        </Card>
        {session.pairing_id && <RateTeammates sb={sb} pairingId={session.pairing_id} videos={clubVideos} />}
        {sessionKind(session) !== "solo" && <WhoCanRate sb={sb} sessionId={session.id} players={players} queueGame={!!session.pairing_id} clubVideo={session.club_video} />}
      {detailsDraft && (
          <Card accent={BLUE_SKY}>
            <h2 id="edit-details" className="scroll-mt-24 text-lg font-extrabold">Edit details &amp; players</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-semibold">Name
                <input maxLength={120} value={detailsDraft.title} onChange={(e) => setDetailsDraft({ ...detailsDraft, title: e.target.value })} className="rounded-[14px] px-4 py-3 text-base font-normal" style={fieldStyle} />
              </label>
              <label className="grid gap-1 text-sm font-semibold">Date
                <input type="date" value={detailsDraft.session_date} onChange={(e) => setDetailsDraft({ ...detailsDraft, session_date: e.target.value })} className="rounded-[14px] px-4 py-3 text-base font-normal" style={fieldStyle} />
              </label>
              {sessionKind(session) === "tournament" && <>
                <label className="grid gap-1 text-sm font-semibold">Tournament
                  <input maxLength={120} value={detailsDraft.tournament_name} onChange={(e) => setDetailsDraft({ ...detailsDraft, tournament_name: e.target.value })} className="rounded-[14px] px-4 py-3 text-base font-normal" style={fieldStyle} />
                </label>
                <label className="grid gap-1 text-sm font-semibold">Round
                  <input maxLength={60} value={detailsDraft.tournament_round} onChange={(e) => setDetailsDraft({ ...detailsDraft, tournament_round: e.target.value })} placeholder="e.g. Semifinal" className="rounded-[14px] px-4 py-3 text-base font-normal" style={fieldStyle} />
                </label>
              </>}
              {sessionKind(session) !== "solo" && <>
                <div className="grid gap-1 text-sm font-semibold">Result
                  <div className="flex gap-2">{(["win", "loss"] as const).map((r) => <Chip key={r} selected={detailsDraft.match_result === r}
                    onClick={() => setDetailsDraft({ ...detailsDraft, match_result: detailsDraft.match_result === r ? null : r })}>{r === "win" ? "Won" : "Lost"}</Chip>)}</div>
                </div>
                <label className="grid gap-1 text-sm font-semibold">Score
                  <input maxLength={40} value={detailsDraft.match_score} onChange={(e) => setDetailsDraft({ ...detailsDraft, match_score: e.target.value })} placeholder="11-7, 9-11, 11-5" className="rounded-[14px] px-4 py-3 text-base font-normal" style={fieldStyle} />
                </label>
              </>}
              {sessionKind(session) !== "solo" && <>
                {session.play_format === "doubles" && <label className="grid gap-1 text-sm font-semibold">Partner
                  <input maxLength={80} value={detailsDraft.partner} onChange={(e) => setDetailsDraft({ ...detailsDraft, partner: e.target.value })} className="rounded-[14px] px-4 py-3 text-base font-normal" style={fieldStyle} />
                </label>}
                {detailsDraft.opponents.slice(0, session.play_format === "doubles" ? 2 : 1).map((name, i) => <label key={i} className="grid gap-1 text-sm font-semibold">{session.play_format === "doubles" ? `Opponent ${i + 1}` : "Opponent"}
                  <input maxLength={80} value={name} onChange={(e) => setDetailsDraft({ ...detailsDraft, opponents: detailsDraft.opponents.map((v, j) => j === i ? e.target.value : v) })} className="rounded-[14px] px-4 py-3 text-base font-normal" style={fieldStyle} />
                </label>)}
              </>}
            </div>
            <div className="mt-4 flex gap-2">
              <button type="button" disabled={busy || !detailsDraft.title.trim()}
                onClick={() => void run(async () => {
                  const d = detailsDraft;
                  await updateSessionDetails(sb, session.id, {
                    title: d.title.trim(), session_date: d.session_date,
                    ...(sessionKind(session) === "tournament" ? {
                      tournament_name: d.tournament_name.trim() || null, tournament_round: d.tournament_round.trim() || null,
                    } : {}),
                    // Any game can have a result, so Progress can show a win rate.
                    ...(sessionKind(session) !== "solo" ? { match_result: d.match_result, match_score: d.match_score.trim() || null } : {}),
                  });
                  if (sessionKind(session) !== "solo") {
                    const next: OtherPlayer[] = [
                      ...(session.play_format === "doubles" ? [{ role: "partner" as const, display_name: d.partner }] : []),
                      ...d.opponents.slice(0, session.play_format === "doubles" ? 2 : 1).map((n) => ({ role: "opponent" as const, display_name: n })),
                    ];
                    await saveOtherPlayers(sb, session.id, next);
                    setPlayers(next.filter((p) => p.display_name.trim()));
                  }
                  setDetailsDraft(null);
                })}
                className="inline-flex min-h-[44px] items-center rounded-[12px] px-6 text-sm font-bold disabled:opacity-40" style={{ background: "var(--pp-strong)", color: "var(--pp-on-strong)" }}>Save details</button>
              <button type="button" onClick={() => setDetailsDraft(null)} className="text-sm px-3 py-2" style={{ color: WHITE_DIM }}>Cancel</button>
            </div>
          </Card>
        )}
  
        </div>}

      {activeTab === "video" && <div className="space-y-4">
      {selfMode && !video && <Notice tone="info">Video is optional. Add a clip to see where you stood; it also feeds your feedback.</Notice>}
      {reportReady && error && <Notice tone="error">{error}</Notice>}
      {session.pairing_id && session.club_video !== undefined && !loggingOnly && <div className="rounded-[18px] px-4" style={{ background: "var(--pp-surface)", border: `1px solid ${BORDER}` }}>
        <PreferenceSwitch label="Players from this game can watch" checked={session.club_video} disabled={busy}
          detail={session.club_video ? "They can suggest corrections too. Nothing changes until you accept." : "Only you, and buddies you shared it with, can watch."}
          onChange={() => void run(() => setClubVideo(sb, session.id, !session.club_video))} /></div>}
      {!reportReady && <Card>
        <p className="text-xs font-bold" style={{ color: BLUE_SKY }}>Video analysis{state ? ` · ${STATE_LABELS[state]}` : ""}</p>
        <h2 className="text-xl font-bold text-ink mt-1" style={{ fontFamily: DISPLAY_FONT }}>{stepTitle}</h2>
        <p className="text-sm mt-2 mb-4" style={{ color: WHITE_DIM }}>{loggingOnly
          ? "Wall and ball-machine sessions record your check-in, recovery and reflection without computer-vision analysis."
          : state ? stateDescription(state, job) : ""}</p>
        {hasFeedback && (
          <button type="button" onClick={() => document.getElementById("feedback")?.scrollIntoView({ behavior: "smooth", block: "start" })}
            className={`mb-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-4 text-[15px] font-extrabold ${pressable}`}
            style={{ background: "var(--pp-action)", color: "var(--pp-on-action)" }}>See your feedback <ArrowDown size={16} aria-hidden="true" /></button>
        )}
        {videoControls}
        {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
      </Card>}


      {parsed?.ok && job?.status === "failed" && <Notice tone="warn">The reanalysis failed. The report below is from the last completed run.</Notice>}
      {parsed?.ok && (job?.status === "queued" || job?.status === "processing") && <Notice tone="info">A new analysis is in progress. The report below is the last published run.</Notice>}
      {corrections && <CorrectionReview sb={sb} corrections={corrections} onChanged={loadCorrections}
        onWatch={videoUrl ? (time) => setVideoSeek({ time, id: Date.now() }) : undefined} />}
      {parsed?.ok && <ResultView result={parsed.result} savedPlayer={acceptedPlayer(corrections ?? [])}
        onSavePlayer={corrections ? (id) => { void suggestCorrection(sb, session.id, { kind: "player_track", target: {}, corrected: { track_id: id } })
          .then(loadCorrections).catch((e) => setError(e instanceof Error ? e.message : String(e))); } : undefined} videoUrl={videoUrl} previous={previous} session={session} seekTo={videoSeek} names={videoNames} positioningGoal={positioningGoal}
        playersOnCourt={courtCount}
        onChangePlayersOnCourt={job && finished && !video?.raw_video_deleted_at && !video?.raw_video_deleting_at && !config.trialNoWorker
          ? (n) => { setPlayersOnCourt(n); void run(() => requestReanalysis(sb, job.id, { ...job.params, players_on_court: n })); } : undefined}
        notes={(controls) => <PeerNotes sb={sb} sessionId={session.id} mode="owner" controls={controls} />}
        settings={reportReady ? <div className="space-y-3">{videoControls}{runHistory.length > 0 && runHistoryBlock}</div> : undefined}
        onRateSession={() => { setTab("plan"); window.scrollTo({ top: 0, behavior: "smooth" }); }}
        onSelectTrack={job && finished && !video?.raw_video_deleted_at && !video?.raw_video_deleting_at && !config.trialNoWorker ? (trackId, timeSeconds) => void run(() => requestReanalysis(sb, job.id, {
          ...job.params, selection: { method: "track_id", track_id: trackId }, selection_time_s: timeSeconds,
        })) : undefined} />}
      {/* "Get a partner's view" lives at the bottom of the Video tab (team request, 22 Nov); feedback received stays on the game screen. */}
      <PeerFeedback part="ask" sb={sb} sessionTitle={session.title} sessionId={session.id} hasVideo={!!uploadedPath} selfRatings={null} peerRatings={peerRatings}
        goalSkills={goalSkills} onChanged={loadFeedback} askFor={searchParams.get("ask")} playedWith={playedWith} />
      {parsed && !parsed.ok && (
        <Notice tone="error">The stored result could not be read ({parsed.error}). It is not shown to avoid presenting it incorrectly.</Notice>
      )}
      {!reportReady && runHistory.length > 0 && runHistoryBlock}
      </div>}
      </div>
      </Sheet>
    </div>
  );
}


/** Every game in a score like "11-7, 9-11", our points first. */
function scoreGames(score?: string | null): [number, number][] {
  return [...(score ?? "").matchAll(/(\d{1,2})\s*[-–:]\s*(\d{1,2})/g)].map((m) => [Number(m[1]), Number(m[2])] as [number, number]);
}

/** Who won, with whom, and the score in big numerals. Several games show games won, with each score below. */
function GameResult({ session, partners, opponents }: { session: SessionRow; partners: string[]; opponents: string[] }) {
  const games = scoreGames(session.match_score);
  const wonGames = games.filter(([a, b]) => a > b).length;
  const won = session.match_result ? session.match_result === "win" : games.length ? wonGames > games.length - wonGames : null;
  const all = games.map(([a, b]) => `${a}–${b}`);
  const big = games.length > 1 ? `${wonGames}–${games.length - wonGames}` : all[0];
  const kind = session.tournament_name || (sessionKind(session) === "tournament" || sessionKind(session) === "solo" ? KIND_LABELS[sessionKind(session)] : CONTEXT_LABELS[session.session_context]);
  const outcome = won == null ? null : won ? "Won" : "Lost";
  const headline = [outcome, partners.length ? `with ${partners.join(" and ")}` : null].filter(Boolean).join(", ");
  const time = startTimeLabel(session.actual_start_at);
  return <div role="group" aria-label={[outcome ?? "Session", all.join(", ")].filter(Boolean).join(" ")} className="flex items-center justify-between gap-4">
    <div className="min-w-0 text-[15px] leading-snug" style={{ color: WHITE_DIM }}>
      {headline && <p className="text-base font-bold" style={{ color: INK }}>{headline[0].toUpperCase() + headline.slice(1)}</p>}
      {opponents.length > 0 && <p>Against {opponents.join(" and ")}</p>}
      <p>{new Date(`${session.session_date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}{time ? `, ${time}` : ""}. {FORMAT_LABELS[session.play_format]}</p>
      <p>{TRACK_LABELS[sessionTrack(session)]}{kind === TRACK_LABELS[sessionTrack(session)] ? "" : ` · ${kind}`}{session.tournament_round ? `, ${session.tournament_round}` : ""}</p>
      {games.length > 1 && <p>{all.join(", ")}</p>}
      {!games.length && session.match_score && <p>{session.match_score}</p>}
    </div>
    {big && <span className="shrink-0 whitespace-nowrap text-[64px] leading-[0.9]" style={{ ...numStyle, color: won ? ACCENT_INK : INK }}>{big}</span>}
  </div>;
}
