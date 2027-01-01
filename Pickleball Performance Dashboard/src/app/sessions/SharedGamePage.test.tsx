import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import SharedGamePage from "./SharedGamePage";
import { RateTeammates } from "../community/RateTeammates";
import { listClubVideos } from "../../lib/api/community";
import { CorrectionReview } from "../analysis/Corrections";
import type { Correction } from "../../lib/analysis/corrections";

afterEach(cleanup);
const game = { session: { id: "s1", title: "Club game", session_date: "2026-12-20", session_context: "casual_match", play_format: "doubles",
  match_result: "win", match_score: "11-7", owner_id: "a", owner_name: "Ana Cruz" }, players: [{ role: "opponent", display_name: "Carlo" }], result: null, video_path: null };
function open(updated: boolean) {
  const rpc = vi.fn(async (fn: string) => fn === "shared_game" ? { data: game, error: null }
    : fn === "session_corrections" ? updated ? { data: [], error: null } : { data: null, error: { message: "schema cache" } }
    : { data: fn === "session_peer_ratings" ? [] : null, error: null });
  render(<MemoryRouter initialEntries={["/shared-game/s1"]}><Routes><Route path="/shared-game/:sessionId" element={<SharedGamePage sb={{ rpc } as unknown as SupabaseClient} />} /></Routes></MemoryRouter>);
  return rpc;
}

describe("a game you played in", () => {
  it("lets an opponent rate the player who logged it", async () => {
    const rpc = open(true);
    fireEvent.click(await screen.findByRole("button", { name: "Dinking" }));
    fireEvent.keyDown(screen.getByRole("slider", { name: /^Dinking rating/ }), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("button", { name: "Send feedback to Ana" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("rate_shared_skill", { p_session_id: "s1", p_skill: "dinking", p_rating: 1 }));
  });
  it("still opens, without rating, before database update 19", async () => {
    open(false);
    expect(await screen.findByRole("heading", { name: "Club game" })).toBeTruthy();
    expect(screen.queryByText("How did Ana play?")).toBeNull();
  });
});

describe("a club game's video, without a tag", () => {
  const show = (extra: object) => { const rpc = vi.fn(async (fn: string) => ({ data: fn === "shared_game" ? { ...game, ...extra } : [], error: null }));
    render(<MemoryRouter initialEntries={["/shared-game/s1"]}><Routes><Route path="/shared-game/:sessionId" element={<SharedGamePage sb={{ rpc } as unknown as SupabaseClient} />} /></Routes></MemoryRouter>); };
  it("goes back to your own copy of the game and has nothing to remove", async () => {
    show({ tagged: false, my_session_id: "mine" });
    expect((await screen.findByRole("link", { name: "Your game" })).getAttribute("href")).toBe("#/sessions/mine");
    expect(screen.getByText("Ana's video")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove from my Sessions" })).toBeNull();
  });
  it("keeps the remove button for a game you were tagged in", async () => {
    show({ tagged: true, my_session_id: null });
    expect(await screen.findByRole("button", { name: "Remove from my Sessions" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sessions" })).toBeTruthy();
  });
});

describe("the people from a club game", () => {
  const teammates = [{ player_id: "a", name: "Ana Cruz", same_side: true, session_id: "s1" }, { player_id: "b", name: "Ben Diaz", same_side: false, session_id: "s2" }];
  it("links only the videos you may open", async () => {
    const sb = { rpc: vi.fn(async () => ({ data: teammates, error: null })) } as unknown as SupabaseClient;
    render(<RateTeammates sb={sb} pairingId="g" videos={[{ player_id: "a", name: "Ana Cruz", session_id: "s1" }]} />);
    expect((await screen.findByRole("link", { name: "Watch Ana's video" })).getAttribute("href")).toBe("#/shared-game/s1");
    expect(screen.queryByRole("link", { name: "Watch Ben's video" })).toBeNull();
  });
  it("finds no videos before database update 25", async () => {
    expect(await listClubVideos({ rpc: async () => ({ data: null, error: { message: "schema cache" } }) } as unknown as SupabaseClient, "g")).toEqual([]);
  });
});

describe("corrections for the owner", () => {
  const c = { id: "c1", author_id: "k", author_name: "Carlo Reyes", mine: false, status: "proposed", created_at: "", kind: "shot_label",
    original_value: { time_seconds: 24.13, track_id: 3, shot_type: "drive" }, corrected_value: { shot_type: "drop" } } as Correction;
  it("shows both values and changes nothing until answered", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null })); const changed = vi.fn(); const watch = vi.fn();
    render(<CorrectionReview sb={{ rpc } as unknown as SupabaseClient} corrections={[c]} onChanged={changed} onWatch={watch} />);
    const box = within(screen.getByRole("region", { name: "Video corrections" }));
    expect(box.getByText("Shot at 0:24")).toBeTruthy();
    expect(box.getByText(/Video said Drive/).textContent).toContain("Drop");
    fireEvent.click(box.getByRole("button", { name: "Watch at 0:24" }));
    expect(watch).toHaveBeenCalledWith(23.13);
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(box.getByRole("button", { name: "Use Carlo's correction: Shot at 0:24" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("respond_correction", { p_id: "c1", p_accept: true }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });
});
