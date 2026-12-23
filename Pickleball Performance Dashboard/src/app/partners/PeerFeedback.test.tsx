import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PeerFeedback } from "./PeerFeedback";
import type { PeerRating } from "../../lib/coaching/peerFeedback";

afterEach(cleanup);

const KYLE = { id: "l1", status: "active", direction: "sent", other_id: "k", other_name: "Kyle" };
function fakeSb(shares: Record<string, unknown>[] = [], notes: Record<string, unknown>[] = [], partners: Record<string, unknown>[] = [KYLE]) {
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    if (fn === "my_partners") return { data: partners, error: null };
    if (fn === "session_peer_notes") return { data: notes, error: null };
    if (fn === "share_session") {
      shares.splice(0, shares.length, { partner_id: args?.p_partner_id, focus_skills: args?.p_focus_skills, with_video: args?.p_with_video });
      return { data: null, error: null };
    }
    if (fn === "unshare_session") { shares.splice(0); return { data: null, error: null }; }
    return { data: null, error: { message: `unexpected ${fn}` } };
  });
  const from = vi.fn(() => ({ select: () => ({ eq: async () => ({ data: shares, error: null }) }) }));
  return { sb: { rpc, from } as unknown as SupabaseClient, rpc };
}

const kyle = (skill: PeerRating["skill"], rating: number): PeerRating =>
  ({ author_id: "k", author_name: "Kyle", skill, rating, updated_at: "2026-11-05T10:00:00Z" });

describe("Peer feedback (owner)", () => {
  it("asks about up to 3 skills, preselects the goal and keeps private fields private", async () => {
    const { sb, rpc } = fakeSb();
    render(<PeerFeedback sb={sb} sessionId="s1" sessionTitle="Saturday open play" hasVideo selfRatings={null} peerRatings={[]} goalSkills={["dinking", "third_shot"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for feedback" }));
    const sheet = screen.getByRole("dialog", { name: "Ask for feedback" });
    expect(within(sheet).getByText("Ask Kyle for feedback")).toBeTruthy();
    expect(within(sheet).getByText("On Saturday open play")).toBeTruthy();
    const skills = within(sheet).getByRole("group", { name: "Skills to look at" });
    expect(within(skills).getAllByRole("button")[0].textContent).toBe("Dinking");
    expect(within(skills).getByRole("button", { name: "Dinking" }).getAttribute("aria-pressed")).toBe("true");
    // More than one: Serve and Return are added to Dinking; a 4th cannot be picked until one is removed.
    fireEvent.click(within(skills).getByRole("button", { name: "Serve" }));
    fireEvent.click(within(skills).getByRole("button", { name: "Return of serve" }));
    expect(within(skills).getByRole("button", { name: "Dinking" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(sheet).getByText("3 of 3")).toBeTruthy();
    expect((within(skills).getByRole("button", { name: "Volleys & hands" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(skills).getByRole("button", { name: "Dinking" })); // tap again to remove
    expect(within(skills).getByRole("button", { name: "Dinking" }).getAttribute("aria-pressed")).toBe("false");
    expect((within(skills).getByRole("button", { name: "Volleys & hands" }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(sheet).getByText("Your check-in, journal and plan stay private.")).toBeTruthy();
    expect(within(sheet).getByRole("switch", { name: "Share the video" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(sheet).getByRole("button", { name: "Send to Kyle" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("share_session",
      { p_session_id: "s1", p_partner_id: "k", p_focus_skills: ["serve", "return"], p_with_video: true }));
    expect(await screen.findByText(/Sent to Kyle/)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Shared with" })).toBeTruthy();
  });

  it("Ask someone else: nobody is picked for them, even the buddy they played with", async () => {
    const { sb, rpc } = fakeSb([], [], [KYLE, { id: "l2", status: "active", direction: "sent", other_id: "c", other_name: "Carla" }]);
    render(<PeerFeedback sb={sb} sessionId="s1" hasVideo selfRatings={null} peerRatings={[]} goalSkills={["dinking"]}
      playedWith={{ id: "k", name: "Kyle" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask someone else" }));
    const sheet = screen.getByRole("dialog", { name: "Ask for feedback" });
    const who = within(sheet).getByRole("group", { name: "Who" });
    expect(within(who).getAllByRole("button").map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
    expect((within(sheet).getByRole("button", { name: "Pick who to ask" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(who).getByRole("button", { name: "Carla" }));
    expect(within(sheet).getByText("Ask Carla for feedback")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Send to Carla" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("share_session", expect.objectContaining({ p_partner_id: "c" })));
  });

  it("sends ratings only and hides the video switch when there is no video", async () => {
    const { sb, rpc } = fakeSb();
    render(<PeerFeedback sb={sb} sessionId="s1" hasVideo={false} selfRatings={null} peerRatings={[]} goalSkills={["consistency"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for feedback" }));
    const sheet = screen.getByRole("dialog", { name: "Ask for feedback" });
    expect(within(sheet).queryByRole("switch")).toBeNull();
    expect(within(sheet).getByText("1 of 3")).toBeTruthy(); // one shot is enough to send
    fireEvent.click(within(sheet).getByRole("button", { name: "Send to Kyle" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("share_session",
      { p_session_id: "s1", p_partner_id: "k", p_focus_skills: ["consistency"], p_with_video: false }));
  });

  it("shows You vs Kyle per skill and Kyle's notes grouped by skill, jumping to a note's moment", async () => {
    const onWatch = vi.fn();
    const { sb } = fakeSb([{ partner_id: "k", focus_skills: ["dinking", "serve"], with_video: true }], [
      { id: "n1", author_id: "k", author_name: "Kyle", mine: false, video_time_s: 134, body: "Paddle up before the dink", skill: "dinking",
        created_at: "", updated_at: "" },
      // The owner's own comment on the video is not partner feedback.
      { id: "n2", author_id: "me", author_name: "Rohit", mine: true, video_time_s: 135, body: "I feel late here", skill: null,
        created_at: "", updated_at: "" },
    ]);
    render(<PeerFeedback sb={sb} sessionId="s1" hasVideo selfRatings={{ dinking: 4, serve: 3 }} peerRatings={[kyle("dinking", 2), kyle("serve", 3)]}
      goalSkills={[]} onWatch={onWatch} />);
    const list = await screen.findByRole("list", { name: "Kyle's ratings" });
    expect(within(list).getByText("Kyle rated this 2 lower than you")).toBeTruthy();
    expect(within(list).getByText("You agree")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Watch at 2:14" }));
    expect(onWatch).toHaveBeenCalledWith(134);
    expect(screen.queryByText("Feedback from Rohit")).toBeNull();
    expect(screen.queryByText("I feel late here")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop sharing with Kyle" }));
    expect(await screen.findByText("Stopped sharing with Kyle.")).toBeTruthy();
  });

  it("before the game is rated, shows feedback already received but not the ask cards", async () => {
    const { sb } = fakeSb();
    const view = render(<PeerFeedback sb={sb} sessionId="s1" hasVideo selfRatings={null} peerRatings={[kyle("dinking", 3)]} goalSkills={["dinking"]}
      playedWith={{ id: "k", name: "Kyle" }} showAsk={false} />);
    expect(await screen.findByText("Feedback from Kyle")).toBeTruthy();
    expect(screen.queryByText("Get a partner's view")).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask for feedback" })).toBeNull();
    expect(screen.queryByText(/You played with Kyle/)).toBeNull();
    // A session already shared stays listed, so it can still be stopped.
    view.unmount();
    render(<PeerFeedback sb={fakeSb([{ partner_id: "k", focus_skills: ["dinking"], with_video: true }]).sb} sessionId="s1" hasVideo
      selfRatings={null} peerRatings={[]} goalSkills={["dinking"]} showAsk={false} />);
    expect(await screen.findByRole("button", { name: "Stop sharing with Kyle" })).toBeTruthy();
  });

  it("opens the Ask sheet for the partner picked on their Players card", async () => {
    const { sb } = fakeSb();
    render(<PeerFeedback sb={sb} sessionId="s1" hasVideo selfRatings={null} peerRatings={[]} goalSkills={["dinking"]} askFor="k" />);
    const sheet = await screen.findByRole("dialog", { name: "Ask for feedback" });
    expect(within(sheet).getByText("Ask Kyle for feedback")).toBeTruthy();
  });

  it("after a buddy session, offers to ask that buddy, or to invite them as a partner first", async () => {
    const { sb } = fakeSb();
    const view = render(<PeerFeedback sb={sb} sessionId="s1" hasVideo selfRatings={null} peerRatings={[]} goalSkills={["dinking"]}
      playedWith={{ id: "k", name: "Kyle" }} />);
    // One ask, not two cards: the partner's view card offers the buddy you played with first.
    fireEvent.click(await screen.findByRole("button", { name: "Ask Kyle about your dinking" }));
    expect(screen.queryByText(/You played with Kyle/)).toBeNull();
    expect(screen.getByRole("dialog", { name: "Ask for feedback" })).toBeTruthy();
    view.unmount();

    const rpc = vi.fn(async (fn: string) => {
      if (fn === "my_partners") return { data: [], error: null };
      if (fn === "session_peer_notes") return { data: [], error: null };
      if (fn === "invite_buddy_as_partner") return { data: "l9", error: null };
      return { data: null, error: { message: `unexpected ${fn}` } };
    });
    const from = vi.fn(() => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }));
    render(<PeerFeedback sb={{ rpc, from } as unknown as SupabaseClient} sessionId="s1" hasVideo={false} selfRatings={null} peerRatings={[]}
      goalSkills={[]} playedWith={{ id: "j", name: "Jun" }} />);
    expect(await screen.findByText(/You and Jun are buddies. Partner for video feedback first/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Partner with Jun for video feedback" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("invite_buddy_as_partner", { p_player: "j" }));
    expect(await screen.findByText(/Video partner invite sent to Jun/)).toBeTruthy();
  });
});
