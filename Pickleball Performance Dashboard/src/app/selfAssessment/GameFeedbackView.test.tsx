import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionRow } from "../../lib/api/types";
import type { SelfAssessment } from "../../lib/api/selfAssessment";
import { buildFeedback } from "../../lib/coaching/feedback";
import { GameFeedbackView } from "./GameFeedbackView";

afterEach(cleanup);
const session = { id: "s1", title: "Tuesday match", session_context: "casual_match", play_format: "doubles", match_result: "win", match_score: "11-7, 11-9" } as SessionRow;
const feedback = buildFeedback({ track: "competition", trouble: ["dinking"] });

function show(checkIn: SelfAssessment | null = null) {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  const upserts: Record<string, unknown>[] = [];
  const sb = { from: () => ({ upsert: (row: Record<string, unknown>) => { upserts.push(row); return { select: () => ({ single: async () => ({ data: row, error: null }) }) }; } }) } as unknown as SupabaseClient;
  const onSaved = vi.fn();
  render(<GameFeedbackView sb={sb} session={session} feedback={feedback} checkIn={checkIn} capture={null} onSaved={onSaved} />);
  return { upserts, onSaved };
}

describe("game feedback", () => {
  it("shows the takeaway and plan before any check-in, then saves a check-in with no skill scores", async () => {
    const { upserts, onSaved } = show();
    expect(screen.getByText("Next, work on your dinking.")).toBeTruthy();
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(2);
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(screen.queryByRole("slider")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save check-in" }));
    expect(screen.getByText("Answer at least one question, or skip it for now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Some" }));
    for (const name of ["Dinking", "Serve", "Volleys & hands", "Footwork & ready position"]) fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.click(screen.getByRole("button", { name: "Save check-in" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(upserts[0]).toMatchObject({ session_id: "s1", unforced_errors: "some", games_played: 2, games_won: 2 });
    expect(upserts[0].trouble_skills).toHaveLength(3); // the fourth tap is ignored
    expect("ratings" in upserts[0]).toBe(false);
  });

  it("keeps old self-ratings as history", () => {
    show({ session_id: "s1", ratings: { serve: 4 }, games_played: null, games_won: null, unforced_errors: null, biggest_struggle: null, trouble_skills: [], updated_at: "" });
    expect(screen.getByText("Your old ratings")).toBeTruthy();
    expect(screen.getByText("Kept as history. Not used for goals.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check in" })).toBeNull();
  });
});
