import type { SupabaseClient } from "@supabase/supabase-js";
import { listGoals } from "../../lib/api/goals";
import { listMyPeerRatings } from "../../lib/api/partners";
import { getProfile, type PlayerProfile } from "../../lib/api/profile";
import type { SessionRow } from "../../lib/api/types";
import { buildCoachingReport } from "../../lib/analysis/coaching";
import type { AnalysisResultV1 } from "../../lib/analysis/contract";
import { closeLosses, estimateEffort, type RecentGame } from "../../lib/coaching/autoSignals";
import { buildFeedback, videoFocus, type GameFeedback } from "../../lib/coaching/feedback";
import type { PeerRating } from "../../lib/coaching/peerFeedback";
import type { RecoveryLevels } from "../../lib/coaching/selfAssessment";
import type { PlayerGoal } from "../../lib/coaching/trackGoals";
import { sessionTrack, skillLevels, type TrackRating } from "../../lib/coaching/tracks";

/** What feedback needs besides the game itself. Each part is optional, so an older database still gives feedback. */
export type FeedbackContext = { profile: PlayerProfile | null; trackRatings: TrackRating[]; goals: PlayerGoal[]; recent: RecentGame[] };

/** Dates and scores of the player's latest games, for effort and close losses. */
async function recentGames(sb: SupabaseClient): Promise<RecentGame[]> {
  const { data, error } = await sb.from("sessions").select("id,session_date,session_context,play_format,match_score").order("session_date", { ascending: false }).limit(60);
  return error || !Array.isArray(data) ? [] : data as RecentGame[];
}

export async function loadFeedbackContext(sb: SupabaseClient, userId: string): Promise<FeedbackContext> {
  const [profile, trackRatings, goals, recent] = await Promise.all([
    getProfile(sb, userId).catch(() => null),
    listMyPeerRatings(sb, userId).catch(() => []),
    listGoals(sb).catch(() => null),
    recentGames(sb).catch(() => []),
  ]);
  return { profile, trackRatings, goals: goals ?? [], recent };
}

/** One game's feedback. Home and the game page both use this, so they never disagree. */
export function gameFeedback({ session, context, ratings, result, recovery, injured }: {
  session: SessionRow; context: FeedbackContext; ratings: readonly PeerRating[];
  result?: AnalysisResultV1 | null; recovery?: RecoveryLevels | null; injured?: boolean;
}): GameFeedback {
  const track = sessionTrack(session);
  return buildFeedback({
    track, playFormat: session.play_format, ratings, injured,
    // Effort is worked out from the scores; an answer saved before that still counts.
    recovery: { soreness: recovery?.soreness ?? null, exertion: recovery?.exertion ?? estimateEffort(context.recent, session.session_date) },
    levels: skillLevels(context.trackRatings, track, context.profile?.baseline_ratings),
    video: videoFocus(result ? buildCoachingReport(result) : null),
    closeLosses: closeLosses(context.recent, session.session_date, track),
    goals: context.goals.flatMap((g) => (g.status === "active" && g.track === track && g.skill ? [g.skill] : [])),
    mainGoals: context.profile?.main_goals ?? [],
  });
}
