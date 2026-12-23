// Corrections to a video result by the people who played (database update 19).
// The database decides who may suggest and accept them; these helpers only call it.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Correction } from "../analysis/corrections";

/** The corrections of a game's current video result. Null before database update 19, so screens can hide them. */
export async function listCorrections(sb: SupabaseClient, sessionId: string): Promise<Correction[] | null> {
  const { data, error } = await sb.rpc("session_corrections", { p_session_id: sessionId });
  if (error || !Array.isArray(data)) return null;
  return data as Correction[];
}

export type CorrectionDraft =
  | { kind: "player_track"; target: Record<string, never>; corrected: { track_id: number } }
  | { kind: "shot_label"; target: { time_seconds: number; track_id: number | null }; corrected: { shot_type: string } | { not_a_shot: true } }
  | { kind: "rally_boundary"; target: { rally_index: number }; corrected: { end_s: number } };

export async function suggestCorrection(sb: SupabaseClient, sessionId: string, draft: CorrectionDraft): Promise<void> {
  const { error } = await sb.rpc("suggest_correction", { p_session_id: sessionId, p_kind: draft.kind, p_target: draft.target, p_corrected: draft.corrected });
  if (error) throw new Error(correctionErrorText(error.message));
}

/** The owner uses a correction, or keeps the video's result (also undoes one already used). */
export async function respondCorrection(sb: SupabaseClient, id: string, accept: boolean): Promise<void> {
  const { error } = await sb.rpc("respond_correction", { p_id: id, p_accept: accept });
  if (error) throw new Error(correctionErrorText(error.message));
}

export async function withdrawCorrection(sb: SupabaseClient, id: string): Promise<void> {
  const { error } = await sb.rpc("withdraw_correction", { p_id: id });
  if (error) throw new Error(correctionErrorText(error.message));
}

/** Games of yours with suggestions waiting, as run id → how many. A newer analysis leaves older ones behind. */
export async function waitingCorrections(sb: SupabaseClient, userId: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const { data, error } = await sb.from("analysis_corrections").select("run_id").eq("owner_id", userId).eq("status", "proposed");
  if (!error) for (const row of (data ?? []) as { run_id: string }[]) out.set(row.run_id, (out.get(row.run_id) ?? 0) + 1);
  return out;
}

export function correctionErrorText(message: string): string {
  if (/schema cache|PGRST20[02]|suggest_correction|analysis_corrections/i.test(message)) {
    return "Video corrections need a database update. Run supabase/scripts/pickleproapp_upgrade_19.sql in the Supabase SQL Editor, then reload.";
  }
  return message.replace(/^corrections:\s*/, "").replace(/^./, (c) => c.toUpperCase());
}
