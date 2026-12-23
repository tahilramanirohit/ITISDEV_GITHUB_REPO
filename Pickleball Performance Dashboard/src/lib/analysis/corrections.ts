import type { AnalysisResultV1, ShotEvent, ShotType } from "./contract";
import { PUBLIC_SHOT_TYPES, publicShotType } from "./contract";
import { SHOT_INFO, formatClock } from "./shotLabels";

/** The shot names a player can pick when correcting the video. */
export const CORRECTABLE_SHOTS = PUBLIC_SHOT_TYPES.filter((t) => t !== "unclassified");

export type CorrectionValue =
  | { kind: "player_track"; original_value: { track_id: number | null }; corrected_value: { track_id: number } }
  | { kind: "shot_label"; original_value: { time_seconds: number; track_id: number | null; shot_type: string };
      corrected_value: { shot_type?: string; not_a_shot?: boolean } }
  | { kind: "rally_boundary"; original_value: { rally_index: number; start_s: number; end_s: number }; corrected_value: { end_s: number } };

/** A fix to the video result, suggested by someone who played in the game. It counts once the player accepts it. */
export type Correction = CorrectionValue & {
  id: string; author_id: string; author_name: string; mine: boolean;
  status: "proposed" | "accepted" | "dismissed"; created_at: string;
};

const isShot = (s: ShotEvent, o: { time_seconds: number; track_id: number | null }) =>
  s.time_seconds === o.time_seconds && (s.hitter_track_id ?? null) === (o.track_id ?? null);

/** The correction of one shot with this status, if there is one. */
export function shotCorrection(list: readonly Correction[], shot: ShotEvent, status: Correction["status"], mine = false) {
  return list.find((c) => c.kind === "shot_label" && c.status === status && (!mine || c.mine) && isShot(shot, c.original_value));
}

/** Which person in the video the player is, from an accepted correction. Null when nobody has said. */
export function acceptedPlayer(list: readonly Correction[]): number | null {
  const c = list.find((x) => x.kind === "player_track" && x.status === "accepted");
  return c?.kind === "player_track" ? c.corrected_value.track_id : null;
}

const count = (shots: ShotEvent[], like: Record<ShotType, number>) => {
  const out = Object.fromEntries(Object.keys(like).map((k) => [k, 0])) as Record<ShotType, number>;
  for (const s of shots) out[s.shot_type] = (out[s.shot_type] ?? 0) + 1;
  return out;
};

/** The video result with accepted corrections on top. The saved result itself is never changed. */
export function applyCorrections(result: AnalysisResultV1, list: readonly Correction[]): AnalysisResultV1 {
  const accepted = list.filter((c) => c.status === "accepted");
  const shotFixes = accepted.some((c) => c.kind === "shot_label");
  const rallyFixes = accepted.flatMap((c) => (c.kind === "rally_boundary" ? [c] : []));
  if (!shotFixes && !rallyFixes.length) return result;
  const metrics = { ...result.metrics };

  const shotValue = metrics.shot_classification.value;
  if (shotFixes && shotValue) {
    const shots = shotValue.shots.flatMap((shot) => {
      const fix = shotCorrection(accepted, shot, "accepted");
      if (fix?.kind !== "shot_label") return [shot];
      if (fix.corrected_value.not_a_shot) return [];
      const type = CORRECTABLE_SHOTS.find((t) => t === fix.corrected_value.shot_type);
      return type ? [{ ...shot, shot_type: type, public_shot_type: type }] : [shot];
    });
    metrics.shot_classification = { ...metrics.shot_classification, value: {
      ...shotValue, shots, counts_by_type: count(shots, shotValue.counts_by_type),
      selected_player_counts_by_type: count(shots.filter((s) => s.by_selected_player), shotValue.selected_player_counts_by_type),
    } };
  }

  const rallyValue = metrics.rally_segmentation.value;
  if (rallyFixes.length && rallyValue) {
    const rallies = rallyValue.rallies.map((r) => {
      const fix = rallyFixes.find((c) => c.original_value.rally_index === r.rally_index);
      return fix ? { ...r, end_s: fix.corrected_value.end_s } : r;
    });
    const added = rallies.reduce((sum, r, i) => sum + r.end_s - rallyValue.rallies[i].end_s, 0);
    metrics.rally_segmentation = { ...metrics.rally_segmentation,
      value: { ...rallyValue, rallies, rally_time_s: Math.max(0, Math.round((rallyValue.rally_time_s + added) * 100) / 100) } };
  }
  return { ...result, metrics };
}

/**
 * The result to coach from. Null when the video followed someone the player says is not them:
 * its positions are then another person's, until the analysis is run again for the right player.
 */
export function coachableResult(result: AnalysisResultV1 | null, list: readonly Correction[]): AnalysisResultV1 | null {
  if (!result) return null;
  const me = acceptedPlayer(list);
  const followed = result.player_selection?.method === "track_id" ? result.player_selection.track_id : null;
  return me != null && followed != null && me !== followed ? null : applyCorrections(result, list);
}

const shotName = (type: string) => SHOT_INFO[publicShotType(type as ShotType)]?.name ?? "Hit";

/** One correction in plain words: what it is about, what the video said, and what the player says. */
export function describeCorrection(c: Correction, owner: string): { title: string; from: string; to: string; time: number | null } {
  if (c.kind === "player_track") return { title: owner === "You" ? "Which player you are" : `Which player is ${owner}`, time: null,
    from: c.original_value.track_id == null ? "Not picked" : `Player ${c.original_value.track_id}`, to: `Player ${c.corrected_value.track_id}` };
  if (c.kind === "shot_label") return { title: `Shot at ${formatClock(c.original_value.time_seconds)}`, time: c.original_value.time_seconds,
    from: shotName(c.original_value.shot_type), to: c.corrected_value.not_a_shot ? "Not a shot" : shotName(c.corrected_value.shot_type ?? "") };
  return { title: `End of rally ${c.original_value.rally_index + 1}`, time: Math.max(0, c.corrected_value.end_s - 2),
    from: formatTenths(c.original_value.end_s), to: formatTenths(c.corrected_value.end_s) };
}

/** 31.25 → "0:31.3": rally ends are corrected in fractions of a second. */
export function formatTenths(seconds: number): string {
  const t = Math.round(seconds * 10);
  return `${formatClock(Math.floor(t / 10))}.${t % 10}`;
}
