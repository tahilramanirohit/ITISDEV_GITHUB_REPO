import type { SupabaseClient } from "@supabase/supabase-js";
import { listGoals } from "../../lib/api/goals";
import { listMyPeerRatings } from "../../lib/api/partners";
import { getProfile, type PlayerProfile } from "../../lib/api/profile";
import type { SelfAssessment } from "../../lib/api/selfAssessment";
import type { SessionRow } from "../../lib/api/types";
import { buildCoachingReport } from "../../lib/analysis/coaching";
import type { AnalysisResultV1 } from "../../lib/analysis/contract";
import { buildFeedback, videoFocus, type GameFeedback } from "../../lib/coaching/feedback";
import type { PeerRating } from "../../lib/coaching/peerFeedback";
import type { RecoveryLevels } from "../../lib/coaching/selfAssessment";
import type { PlayerGoal } from "../../lib/coaching/trackGoals";
import { sessionTrack, skillLevels, type TrackRating } from "../../lib/coaching/tracks";

/** What feedback needs besides the game itself. Each part is optional, so an older database still gives feedback. */
export type FeedbackContext = { profile: PlayerProfile | null; trackRatings: TrackRating[]; goals: PlayerGoal[] };

export async function loadFeedbackContext(sb: SupabaseClient, userId: string): Promise<FeedbackContext> {
  const [profile, trackRatings, goals] = await Promise.all([
    getProfile(sb, userId).catch(() => null),
    listMyPeerRatings(sb, userId).catch(() => []),
    listGoals(sb).catch(() => null),
  ]);
  return { profile, trackRatings, goals: goals ?? [] };
}

/** One game's feedback. Home and the game page both use this, so they never disagree. */
export function gameFeedback({ session, context, ratings, checkIn, result, recovery, injured }: {
  session: SessionRow; context: FeedbackContext; ratings: readonly PeerRating[];
  checkIn: SelfAssessment | null | undefined; result?: AnalysisResultV1 | null; recovery?: RecoveryLevels | null; injured?: boolean;
}): GameFeedback {
  const track = sessionTrack(session);
  return buildFeedback({
    track, playFormat: session.play_format, ratings, injured, recovery,
    levels: skillLevels(context.trackRatings, track, context.profile?.baseline_ratings),
    video: videoFocus(result ? buildCoachingReport(result) : null),
    trouble: checkIn?.trouble_skills, note: checkIn?.biggest_struggle, errors: checkIn?.unforced_errors,
    goals: context.goals.flatMap((g) => (g.status === "active" && g.track === track && g.skill ? [g.skill] : [])),
    mainGoals: context.profile?.main_goals ?? [],
  });
}
