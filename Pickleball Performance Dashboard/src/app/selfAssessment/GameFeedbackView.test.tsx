import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { SessionRow } from "../../lib/api/types";
import type { SelfAssessment } from "../../lib/api/selfAssessment";
import { buildFeedback } from "../../lib/coaching/feedback";
import { GameFeedbackView } from "./GameFeedbackView";

afterEach(cleanup);
const session = { id: "s1", title: "Tuesday match", session_context: "casual_match", play_format: "doubles", match_result: "win", match_score: "11-7, 11-9" } as SessionRow;
const feedback = buildFeedback({ track: "competition", goals: ["dinking"] });
const show = (old: SelfAssessment | null = null) => render(<GameFeedbackView session={session} feedback={feedback} old={old} />);

describe("game feedback", () => {
  it("shows the takeaway and plan without asking the player to fill anything in", () => {
    show();
    expect(screen.getByText("Next, work on your dinking.")).toBeTruthy();
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(2);
    expect(screen.queryByText(/How did it go|gave you trouble/)).toBeNull();
    expect(screen.queryByText("Your old ratings")).toBeNull();
  });

  it("keeps old self-ratings as history", () => {
    show({ session_id: "s1", ratings: { serve: 4 }, games_played: null, games_won: null, unforced_errors: null, biggest_struggle: null, trouble_skills: [], updated_at: "" });
    expect(screen.getByText("Your old ratings")).toBeTruthy();
    expect(screen.getByText("Kept as history. Not used for goals.")).toBeTruthy();
  });
});
