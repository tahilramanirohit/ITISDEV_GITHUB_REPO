import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AnalysisJobRow,
  AnalysisResultRow,
  AnalysisRunSummary,
  ImprovementGoal,
  PerformanceScope,
  PlayFormat,
  MatchResult,
  ReviewMode,
  SessionContext,
  SessionRow,
  SelfRating,
  VideoAssetRow,
} from "./types";
import { buildStoragePath } from "../upload/validate";
import { parseAnalysisResult, type AnalysisResultV1 } from "../analysis/contract";
import { coachingBlocker } from "../analysis/coaching";

export const VIDEO_BUCKET = "session-videos";

export type SessionBundle = {
  session: SessionRow;
  video: VideoAssetRow | null;
  job: AnalysisJobRow | null;
  result: AnalysisResultRow | null;
};

type ResultSummary = Pick<AnalysisResultRow, "id" | "job_id" | "result_status" | "data_origin">;
export type SessionListItem = SessionBundle & { result: ResultSummary | null };

function check<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data as T;
}

export async function listSessions(sb: SupabaseClient): Promise<SessionListItem[]> {
  // RLS limits every query to the signed-in player's rows.
  const [sessions, videos, jobs, results] = await Promise.all([
    sb.from("sessions").select("*").order("session_date", { ascending: false }).order("created_at", { ascending: false }),
    sb.from("video_assets").select("*"),
    sb.from("analysis_jobs").select("*"),
    sb.from("analysis_results").select("id, job_id, result_status, data_origin"),
  ]);
  // Index once instead of searching every list for every session (keeps the first match, as before).
  const firstBy = <T,>(rows: T[], key: (row: T) => string) => {
    const map = new Map<string, T>();
    for (const row of rows) if (!map.has(key(row))) map.set(key(row), row);
    return map;
  };
  const videoBySession = firstBy(check<VideoAssetRow[]>(videos), (v) => v.session_id);
  const jobByVideo = firstBy(check<AnalysisJobRow[]>(jobs), (j) => j.video_asset_id);
  const resultByJob = firstBy(check<ResultSummary[]>(results), (r) => r.job_id);
  return check<SessionRow[]>(sessions).map((session) => {
    const video = videoBySession.get(session.id) ?? null;
    const job = video ? jobByVideo.get(video.id) ?? null : null;
    const result = job ? resultByJob.get(job.id) ?? null : null;
    return { session, video, job, result: result as SessionListItem["result"] };
  });
}

export async function getSessionBundle(sb: SupabaseClient, sessionId: string): Promise<SessionBundle | null> {
  const session = check<SessionRow | null>(await sb.from("sessions").select("*").eq("id", sessionId).maybeSingle());
  if (!session) return null;
  const video = check<VideoAssetRow | null>(
    await sb.from("video_assets").select("*").eq("session_id", sessionId).maybeSingle(),
  );
  const job = video
    ? check<AnalysisJobRow | null>(await sb.from("analysis_jobs").select("*").eq("video_asset_id", video.id).maybeSingle())
    : null;
  const result = job
    ? check<AnalysisResultRow | null>(await sb.from("analysis_results").select("*").eq("job_id", job.id).maybeSingle())
    : null;
  return { session, video, job, result };
}

export async function listAnalysisRuns(sb: SupabaseClient, sessionId: string): Promise<AnalysisRunSummary[]> {
  return check<AnalysisRunSummary[]>(await sb.from("analysis_runs")
    .select("id,session_id,run_number,status,result_status,pipeline_version,metric_definition_version,created_at,published_at")
    .eq("session_id", sessionId).order("run_number", { ascending: false }).limit(20));
}

export type PreviousResult = { session: SessionRow; result: AnalysisResultV1 };

/**
 * The most recent earlier session whose result supports coaching, used to show
 * progress. Checks at most `limit` earlier sessions to keep page loads cheap.
 */
export async function findPreviousCoachableResult(
  sb: SupabaseClient, current: SessionRow, limit = 5,
): Promise<PreviousResult | null> {
  const sessions = await listSessions(sb);
  const earlier = sessions
    .filter(({ session, result }) => session.id !== current.id && result?.data_origin === "measured" &&
      session.session_context === current.session_context && session.play_format === current.play_format &&
      (session.session_date < current.session_date ||
        (session.session_date === current.session_date && session.created_at < current.created_at)))
    .slice(0, limit);
  for (const { session } of earlier) {
    const bundle = await getSessionBundle(sb, session.id);
    if (!bundle?.result) continue;
    try {
      const result = parseAnalysisResult(bundle.result.result);
      if (!coachingBlocker(result) && result.metrics.positioning.status === "measured") return { session, result };
    } catch {
      // Unreadable older results are skipped, never compared.
    }
  }
  return null;
}

export type NewSession = {
  title: string;
  session_date: string;
  session_context: SessionContext;
  play_format: PlayFormat;
  performance_scope: PerformanceScope;
  review_mode: ReviewMode;
  tournament_name?: string | null;
  tournament_round?: string | null;
  match_result?: MatchResult | null;
  match_score?: string | null;
  notes: string | null;
  improvement_goals: ImprovementGoal[];
  positioning_rating: SelfRating | null;
  shot_outcomes_rating: SelfRating | null;
  shot_technique_rating: SelfRating | null;
  /** The accepted buddy session this was logged from (buddy-match update). */
  buddy_request_id?: string | null;
  /** When play started; set automatically when the session is logged. */
  actual_start_at?: string | null;
};

export async function createSession(sb: SupabaseClient, input: NewSession): Promise<SessionRow> {
  const first = await sb.from("sessions").insert(input).select("*").single();
  // Before the buddy-match update (or for a buddy session that is no longer linkable),
  // save the session without the link rather than lose it.
  if (first.error && input.buddy_request_id && /buddy_request_id|buddy session/.test(first.error.message)) {
    const { buddy_request_id: _link, ...rest } = input;
    return check<SessionRow>(await sb.from("sessions").insert(rest).select("*").single());
  }
  return check<SessionRow>(first);
}

export async function deleteSession(sb: SupabaseClient, bundle: SessionBundle): Promise<void> {
  if (bundle.video) {
    const { error } = await sb.storage.from(VIDEO_BUCKET).remove([bundle.video.storage_path]);
    if (error) throw new Error(error.message);
  }
  check(await sb.from("sessions").delete().eq("id", bundle.session.id));
}

export async function registerVideo(
  sb: SupabaseClient,
  args: { ownerId: string; sessionId: string; file: File; mimeType: string; extension: string; durationS?: number | null },
): Promise<VideoAssetRow> {
  const id = crypto.randomUUID();
  const row = {
    id,
    session_id: args.sessionId,
    storage_path: buildStoragePath(args.ownerId, args.sessionId, id, args.extension),
    original_filename: args.file.name.slice(0, 255),
    mime_type: args.mimeType,
    byte_size: args.file.size,
    // Only sent when known, so databases without the column keep working.
    ...(args.durationS ? { duration_s: Math.round(args.durationS * 100) / 100 } : {}),
  };
  return check<VideoAssetRow>(await sb.from("video_assets").insert(row).select("*").single());
}

export async function removeVideo(sb: SupabaseClient, video: VideoAssetRow): Promise<void> {
  // Delete the file first and stop if that fails, so the row that points to it
  // is kept and the player can retry instead of leaving an orphaned object.
  // Removing a path that was never uploaded or has already expired succeeds.
  const { error } = await sb.storage.from(VIDEO_BUCKET).remove([video.storage_path]);
  if (error) throw new Error(`Could not delete the video file: ${error.message}`);
  check(await sb.from("video_assets").delete().eq("id", video.id));
}

/**
 * Idempotent on the server: repeated calls (double clicks, retries, two tabs)
 * return the same job. `params` only apply when the job is first created.
 */
export async function finalizeUpload(
  sb: SupabaseClient,
  videoId: string,
  params: Record<string, unknown> = {},
): Promise<AnalysisJobRow> {
  return check<AnalysisJobRow>(await sb.rpc("finalize_video_upload", { p_video_id: videoId, p_params: params }));
}

export async function requestReanalysis(
  sb: SupabaseClient,
  jobId: string,
  params: Record<string, unknown> | null,
): Promise<AnalysisJobRow> {
  return check<AnalysisJobRow>(await sb.rpc("request_reanalysis", { p_job_id: jobId, p_params: params }));
}

export async function setRawVideoKeep(sb: SupabaseClient, videoId: string, keep: boolean): Promise<VideoAssetRow> {
  return check<VideoAssetRow>(await sb.rpc("set_raw_video_keep", { p_video_id: videoId, p_keep: keep }));
}

export async function signedVideoUrl(sb: SupabaseClient, path: string): Promise<string> {
  const { data, error } = await sb.storage.from(VIDEO_BUCKET).createSignedUrl(path, 5 * 60);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

export type SessionDetailsInput = Pick<SessionRow, "title" | "session_date"> &
  Partial<Pick<SessionRow, "tournament_name" | "tournament_round" | "match_result" | "match_score">>;

/** Save a game's result and score (any match or tournament, not only tournaments). */
export async function updateMatchResult(sb: SupabaseClient, sessionId: string,
  input: Pick<SessionRow, "match_result" | "match_score">): Promise<SessionRow> {
  return check<SessionRow>(await sb.from("sessions").update(input).eq("id", sessionId).select("*").single());
}

/** Edit a saved session's name, date and, for tournaments, round and result. */
/** Whether the others from a club game may watch its video and suggest corrections. */
export async function setClubVideo(sb: SupabaseClient, sessionId: string, on: boolean): Promise<void> {
  const { error } = await sb.from("sessions").update({ club_video: on }).eq("id", sessionId);
  if (error) throw new Error(error.message);
}

export async function updateSessionDetails(sb: SupabaseClient, sessionId: string, input: SessionDetailsInput): Promise<SessionRow> {
  return check<SessionRow>(await sb.from("sessions").update(input).eq("id", sessionId).select("*").single());
}
