import { describe, expect, it } from "vitest";
import type { AnalysisResultV1 } from "./contract";
import { acceptedPlayer, applyCorrections, coachableResult, describeCorrection, type Correction } from "./corrections";

const shot = (time_seconds: number, track: number | null, type: string, mine = false) =>
  ({ time_seconds, hitter_track_id: track, shot_type: type, public_shot_type: type, by_selected_player: mine, rally_index: 0 });
const result = { player_selection: { method: "track_id", track_id: 1 }, metrics: {
  shot_classification: { value: { shots: [shot(5, 1, "drive", true), shot(7, 3, "drive"), shot(9, null, "dink")],
    counts_by_type: { drive: 2, drop: 0, dink: 1 }, selected_player_counts_by_type: { drive: 1, drop: 0, dink: 0 } } },
  rally_segmentation: { value: { rallies: [{ rally_index: 0, start_s: 2, end_s: 12, shots: 3 }], rally_time_s: 10 } },
} } as unknown as AnalysisResultV1;
const fix = (over: Partial<Correction>): Correction => ({ id: "c", author_id: "k", author_name: "Kyle", mine: false, status: "accepted", created_at: "",
  kind: "shot_label", original_value: { time_seconds: 5, track_id: 1, shot_type: "drive" }, corrected_value: { shot_type: "drop" }, ...over } as Correction);
const shots = (r: AnalysisResultV1) => r.metrics.shot_classification.value!;

describe("video corrections", () => {
  it("only accepted corrections change the result, and the saved result stays as it was", () => {
    const before = structuredClone(result);
    expect(applyCorrections(result, [fix({ status: "proposed" }), fix({ status: "dismissed" })])).toBe(result);
    const out = shots(applyCorrections(result, [fix({})]));
    expect(out.shots[0].shot_type).toBe("drop");
    expect(out.counts_by_type).toEqual({ drive: 1, drop: 1, dink: 1 });
    expect(out.selected_player_counts_by_type).toEqual({ drive: 0, drop: 1, dink: 0 });
    expect(result).toEqual(before);
  });
  it("matches a shot by time and player, and can remove one that was not a shot", () => {
    const other = fix({ original_value: { time_seconds: 5, track_id: 3, shot_type: "drive" } } as Partial<Correction>);
    expect(shots(applyCorrections(result, [other])).shots[0].shot_type).toBe("drive");
    const none = fix({ original_value: { time_seconds: 9, track_id: null, shot_type: "dink" }, corrected_value: { not_a_shot: true } } as Partial<Correction>);
    expect(shots(applyCorrections(result, [none])).shots).toHaveLength(2);
    expect(shots(applyCorrections(result, [none])).counts_by_type.dink).toBe(0);
  });
  it("moves a rally's end and the total rally time", () => {
    const rally = fix({ kind: "rally_boundary", original_value: { rally_index: 0, start_s: 2, end_s: 12 }, corrected_value: { end_s: 10.5 } } as Partial<Correction>);
    expect(applyCorrections(result, [rally]).metrics.rally_segmentation.value).toEqual({ rallies: [{ rally_index: 0, start_s: 2, end_s: 10.5, shots: 3 }], rally_time_s: 8.5 });
    expect(describeCorrection(rally, "You")).toMatchObject({ title: "End of rally 1", from: "0:12.0", to: "0:10.5" });
  });
  it("does not coach from positions of someone the player says is not them", () => {
    const me = (track_id: number) => fix({ kind: "player_track", original_value: { track_id: 1 }, corrected_value: { track_id } } as Partial<Correction>);
    expect(acceptedPlayer([me(3)])).toBe(3);
    expect(coachableResult(result, [me(3)])).toBeNull();
    expect(coachableResult(result, [me(1)])).toBe(result);
  });
});
