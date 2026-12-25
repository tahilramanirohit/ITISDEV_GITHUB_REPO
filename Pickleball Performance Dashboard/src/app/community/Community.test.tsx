import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClubCard, PlayDay } from "../../lib/api/community";
import { ClubsSection } from "./ClubsSection";
import EventFormPage from "./EventFormPage";
import EventPage from "./EventPage";
import FindClubsPage from "./FindClubsPage";
import QueuePage from "./QueuePage";
import RequestsPage from "./RequestsPage";
import CompetitionPage from "./CompetitionPage";
import ClubPage from "./ClubPage";

afterEach(cleanup);

const q = (id: string, name: string, extra = {}) => ({ id: `e-${id}`, player_id: id, name, level: "intermediate", track: "competition", play_format: "singles", status: "waiting", games_waited: 1, ...extra });
const g = (extra = {}) => ({ id: "g1", court_no: 2, track: "competition", play_format: "singles", status: "called", score_a: null, score_b: null, reported_side: null,
  players: [{ player_id: "me", name: "Kim Uy", side: "a", level: "novice", session_id: null }, { player_id: "b", name: "Ben Go", side: "b", level: "novice", session_id: null }], ...extra });
const person = (id: string, name: string, extra = {}) => ({ player_id: id, name, level: "novice", status: "going", checked_in: true, guest: false, ...extra });
const base = { id: "d1", community_id: "c1", club: "Kitchen Line", cover: "night", photo_path: null, name: "Thursday open play", place: "Pasig", starts_at: new Date().toISOString(), ends_at: null, player_limit: null, court_count: 2, status: "open",
  my_status: "going", is_open: false, level: "novice", is_member: true, is_organizer: false, can_run: false, queuemasters: [], can_pick: false, picker: "Ana", guest_code: null, people: [person("me", "Kim Uy")], queue: [], games: [], competitions: [] };

function show(day: object, page: "queue" | "event" = "queue", answers: Record<string, unknown> = {}) {
  const rpc = vi.fn(async (fn: string) => ({ data: fn === "play_day" ? { ...base, ...day } as unknown as PlayDay : fn in answers ? answers[fn] : fn === "community_people" ? [] : null, error: null }));
  const sb = { rpc } as unknown as SupabaseClient;
  render(<MemoryRouter initialEntries={[page === "queue" ? "/play/d1/queue" : "/play/d1"]}><Routes><Route path="/play/:dayId" element={<EventPage sb={sb} userId="me" />} /><Route path="/play/:dayId/queue" element={<QueuePage sb={sb} userId="me" />} /></Routes></MemoryRouter>);
  return rpc;
}

describe("the queue: the player", () => {
  it("picks practice or competition before joining the queue", async () => {
    const rpc = show({});
    const join = await screen.findByRole("button", { name: "Pick a kind of game" }) as HTMLButtonElement;
    expect(join.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Practice" }));
    fireEvent.click(screen.getByRole("button", { name: "Get back in line" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("join_queue", { p_day: "d1", p_track: "practice", p_format: "doubles" }));
    expect(screen.queryByRole("button", { name: /Court 1/ })).toBeNull(); // players don't see the queuemaster's controls
  });
  it("shows the place in line and the games ahead", async () => {
    show({ queue: [q("a", "Ana"), q("b", "Ben"), q("me", "Kim"), q("c", "Cy")] });
    expect(await screen.findByRole("heading", { name: "You're 3rd in line" })).toBeTruthy();
    expect(screen.getByText("1 game before yours.")).toBeTruthy();
  });
  it("calls the player to a court, then takes the score with their own side first", async () => {
    show({ games: [g()] });
    expect(await screen.findByText("It's your turn")).toBeTruthy();
    cleanup();
    const rpc = show({ games: [g({ status: "playing", players: g().players.map((p) => ({ ...p, side: p.side === "a" ? "b" : "a" })) })] });
    const boxes = await screen.findAllByRole("textbox");
    expect(boxes[0].closest("label")!.textContent).toContain("Kim");
    fireEvent.change(boxes[0], { target: { value: "11" } });
    fireEvent.change(boxes[1], { target: { value: "11" } });
    fireEvent.click(screen.getByRole("button", { name: /Send to the other side/ }));
    expect(screen.getByRole("alert").textContent).toMatch(/has a winner/);
    fireEvent.change(boxes[1], { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: /Send to the other side/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("report_score", { p_pairing: "g1", p_score_a: 7, p_score_b: 11 })); // Kim is side b
  });
  it("lets only the other side confirm a score", async () => {
    show({ games: [g({ status: "reported", score_a: 11, score_b: 7, reported_side: "a" })] });
    expect(await screen.findByText("Score sent")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Yes, confirm" })).toBeNull();
    cleanup();
    const rpc = show({ games: [g({ status: "reported", score_a: 11, score_b: 7, reported_side: "b" })] });
    fireEvent.click(await screen.findByRole("button", { name: "Yes, confirm" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("confirm_score", { p_pairing: "g1" }));
  });
});

describe("the queue: the queuemaster", () => {
  const day = { can_run: true, queuemasters: [{ player_id: "me", name: "Kim Uy" }], queue: [q("a", "Ana"), q("b", "Ben"), q("c", "Cy")] };
  it("can change the suggestion before calling it, and take the call back", async () => {
    const rpc = show(day, "queue", { call_pairing: "g9" });
    expect(await screen.findByText("Court 1 is free")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Swap Ben" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Swap with Cy" }));
    expect(await screen.findByText("Your line-up")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Call to court 1" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("call_pairing", { p_day: "d1", p_court: 1, p_side_a: ["a"], p_side_b: ["c"], p_format: "singles" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("call_off_pairing", { p_pairing: "g9" }));
  });
  it("changes the next game from singles to doubles", async () => {
    const rpc = show({ ...day, queue: [...day.queue, q("d", "Di")] });
    fireEvent.click(await screen.findByRole("button", { name: "Doubles" }));
    fireEvent.click(await screen.findByRole("button", { name: "Call to court 1" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("call_pairing", expect.objectContaining({ p_format: "doubles", p_side_a: [expect.any(String), expect.any(String)] })));
  });
  it("changes a game on court to singles, and what a waiting player wants", async () => {
    const four = ["a", "e", "f", "h"].map((id, i) => ({ player_id: id, name: ["Ana", "Eve", "Fay", "Hal"][i], side: i < 2 ? "a" : "b", level: "novice", session_id: null }));
    const rpc = show({ ...day, queue: [q("c", "Cy")], games: [g({ play_format: "doubles", players: four })] });
    fireEvent.click(await screen.findByRole("button", { name: /^Court 2, called/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Singles" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("set_pairing_format", { p_pairing: "g1", p_format: "singles", p_players: ["e", "h"] }));
    cleanup();
    const again = show(day);
    fireEvent.click(await screen.findByRole("button", { name: /^Edit Cy/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Practice" }));
    await waitFor(() => expect(again).toHaveBeenCalledWith("set_queue_kind", { p_entry: "e-c", p_track: "practice", p_format: "singles" }));
  });
  it("can play too, but the other side still confirms that score", async () => {
    show({ ...day, games: [g({ status: "reported", score_a: 11, score_b: 7, reported_side: "a" })] });
    expect(await screen.findByText("Score sent")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Settle/ })).toBeNull();
    cleanup();
    const rpc = show(day);
    fireEvent.click(await screen.findByRole("button", { name: "Get in line" }));
    const sheet = within(screen.getByRole("dialog"));
    fireEvent.click(sheet.getByRole("button", { name: "Competition" }));
    fireEvent.click(sheet.getByRole("button", { name: "Get in line" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("join_queue", { p_day: "d1", p_track: "competition", p_format: "doubles" }));
  });
  it("adds only people who checked in", async () => {
    const rpc = show({ ...day, people: [person("x", "Xia Yu"), person("y", "Yan Po", { checked_in: false })] });
    fireEvent.click(await screen.findByRole("button", { name: "Add Xia Yu to the line" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("add_to_queue", { p_day: "d1", p_player: "x", p_track: "practice", p_format: "doubles" }));
    expect(screen.queryByRole("button", { name: "Add Yan Po to the line" })).toBeNull();
    expect(screen.getByText(/Yan can join the line after checking in/)).toBeTruthy();
  });
  it("moves players in the line", async () => {
    const rpc = show(day);
    fireEvent.click(await screen.findByRole("button", { name: /^Edit Cy/ }));
    fireEvent.click(screen.getByRole("button", { name: "To the front" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("move_in_queue", { p_entry: "e-c", p_place: 1 }));
    fireEvent.keyDown(screen.getByRole("button", { name: /^Move Ana/ }), { key: "ArrowDown" });
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("move_in_queue", { p_entry: "e-a", p_place: 2 }));
  });
});

describe("friendly competitions", () => {
  const people = ["me", "b", "c", "d"].map((id, i) => ({ player_id: id, name: ["Kim Uy", "Ben Go", "Cy Tan", "Di Ong"][i], level: "novice", status: "active" }));
  const m = (id: string, round: number, a: string, b: string, extra = {}) => ({ id, court_no: null, track: "competition", play_format: "singles", status: "scheduled", score_a: null, score_b: null, reported_side: null, round_no: round, competition_id: "r1",
    players: [a, b].map((p, i) => ({ player_id: p, name: people.find((x) => x.player_id === p)!.name, side: i ? "b" : "a", level: "novice", session_id: null })), ...extra });
  const robin = { id: "r1", kind: "round_robin", name: "December round robin", play_format: "singles", status: "signup", community_id: "c1", club: "Kitchen Line", day_id: "d1", day_status: "open",
    starts_at: new Date().toISOString(), court_count: 2, can_run: false, busy_courts: [], busy: [], entries: people, games: [] };
  function open(c: object) {
    const rpc = vi.fn(async (fn: string) => ({ data: fn === "competition" ? { ...robin, ...c } : null, error: null }));
    render(<MemoryRouter initialEntries={["/competition/r1"]}><Routes><Route path="/competition/:competitionId" element={<CompetitionPage sb={{ rpc } as unknown as SupabaseClient} userId="me" />} /></Routes></MemoryRouter>);
    return rpc;
  }
  it("lets a player sign up, without the organizer's controls", async () => {
    const rpc = open({ entries: people.slice(1) });
    fireEvent.click(await screen.findByRole("button", { name: "Sign up" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("join_competition", { p_competition: "r1" }));
    expect(screen.queryByText("Suggested schedule")).toBeNull();
  });
  it("starts with a schedule where everyone plays everyone", async () => {
    const rpc = open({ can_run: true });
    fireEvent.click(await screen.findByRole("button", { name: "Start the round robin" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("start_competition", { p_competition: "r1", p_games: expect.any(Array) }));
    const sent = (rpc.mock.calls.find(([fn]) => fn === "start_competition") as unknown as [string, { p_games: unknown[] }])[1].p_games;
    expect(sent).toHaveLength(6);
  });
  it("shows a player the next game and the standings from confirmed scores", async () => {
    open({ status: "live", games: [m("1", 1, "me", "b", { status: "confirmed", court_no: 1, score_a: 11, score_b: 5 }), m("2", 1, "c", "d", { status: "reported", court_no: 2, score_a: 11, score_b: 2, reported_side: "a" }), m("3", 2, "b", "c"), m("4", 2, "d", "me")] });
    expect((await screen.findByRole("region", { name: "Your next game" })).textContent).toMatch(/Round 2.*About 1 game before it.*Di.*You/);
    const rows = within(screen.getByRole("region", { name: "Standings" })).getAllByRole("listitem").map((r) => r.textContent);
    expect(rows[0]).toMatch(/^1KU?Kim Uy \(you\)1 won, 0 lost1–0\+6$/);
    expect(rows[1]).toMatch(/^2BG?Ben Go0 won, 1 lost0–1−6$/);
    expect(screen.queryByText("Next game")).toBeNull();
  });
  it("the queuemaster calls a game whose players are free", async () => {
    const rpc = open({ status: "live", can_run: true, entries: people.map((p) => ({ ...p, player_id: p.player_id === "me" ? "a" : p.player_id })), busy: ["b", "c"], busy_courts: [1],
      games: [m("1", 1, "b", "c", { status: "playing", court_no: 1 }), m("2", 2, "b", "d"), m("3", 3, "d", "me")] });
    fireEvent.click(await screen.findByRole("button", { name: "Call to court 2" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("call_match", { p_pairing: "3", p_court: 2 }));
  });
  it("starts a ladder with the suggested order and partners for the night", async () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({ player_id: `p${i}`, name: `Player ${i}`, level: "novice", status: "active", place: 8 - i }));
    const rpc = open({ kind: "ladder", name: "Ladder", play_format: "doubles", can_run: true, entries: eight });
    fireEvent.click(await screen.findByRole("button", { name: "Same partner all night" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Player 7" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Player 6" }));
    fireEvent.click(screen.getByRole("button", { name: "Start the ladder" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("start_ladder", { p_competition: "r1", p_mode: "locked", p_order: ["p6", "p0", "p7", "p1", "p5", "p2", "p4", "p3"] }));
  });
  it("shows whoever runs the ladder the next round, winners and losers moved", async () => {
    const order = ["b", "me", "d", "c"].map((id, i) => ({ ...people.find((p) => p.player_id === id)!, position: i + 1 }));
    const rpc = open({ kind: "ladder", name: "Ladder", can_run: true, status: "live", round_done: 1, entries: order, games: [m("1", 1, "me", "b", { status: "confirmed", court_no: 1, score_a: 5, score_b: 11 })] });
    fireEvent.click(await screen.findByRole("button", { name: "Start round 2" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("start_ladder_round", { p_competition: "r1", p_round: 2, p_games: [{ round: 2, a: ["b"], b: ["me"] }, { round: 2, a: ["d"], b: ["c"] }] }));
    expect(within(screen.getByRole("region", { name: "Tonight's order" })).getAllByRole("listitem")[0].textContent).toMatch(/Ben Go/);
  });
  const match = { kind: "club_match", name: "Kitchen Line vs Baseline Crew", rival_id: "c2", rival_name: "Baseline Crew", rival_answer: "waiting", entries: [], bench: [], my_sides: [] };
  it("asks an admin of the invited club for an answer", async () => {
    const rpc = open({ ...match, my_sides: ["b"] });
    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("answer_club_match", { p_competition: "r1", p_accept: true }));
    expect(screen.queryByRole("button", { name: /Pick players/ })).toBeNull();
  });
  it("an admin picks only their own club, with everyone who is going picked first", async () => {
    const rpc = open({ ...match, rival_answer: "accepted", my_sides: ["a"], bench: people.slice(0, 2).map((p) => ({ ...p, side: "a" })) });
    fireEvent.click(await screen.findByRole("button", { name: "Pick players for Kitchen Line" }));
    expect(screen.queryByRole("button", { name: "Pick players for Baseline Crew" })).toBeNull();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Ben Go" }));
    fireEvent.click(screen.getByRole("button", { name: "Save 1 player" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("set_club_lineup", { p_competition: "r1", p_side: "a", p_players: ["me"] }));
  });
  it("shows which club won", async () => {
    open({ ...match, rival_answer: "accepted", status: "finished", entries: people.map((p, i) => ({ ...p, side: i < 2 ? "a" : "b" })), games: [m("1", 1, "me", "c", { status: "confirmed", court_no: 1, score_a: 11, score_b: 5 }), m("2", 1, "b", "d", { status: "confirmed", court_no: 2, score_a: 10, score_b: 12 })] });
    expect(await screen.findByRole("heading", { name: "Kitchen Line won" })).toBeTruthy();
    expect(screen.getByText("Games were equal. Points: 21 to 17.")).toBeTruthy();
  });
  it("sends a player in a live round robin there instead of the queue", async () => {
    show({ competitions: [{ id: "r1", kind: "round_robin", name: "December round robin", play_format: "singles", status: "live", players: 4, joined: true }] }, "event");
    expect((await screen.findByRole("link", { name: "See your next game" })).getAttribute("href")).toBe("#/competition/r1");
    expect(screen.queryByRole("button", { name: "Pick a kind of game" })).toBeNull();
  });
  it("only an admin turns leveling games on", async () => {
    const rpc = show({ can_run: true, is_organizer: true }, "event");
    fireEvent.click(await screen.findByRole("switch", { name: "Leveling games" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("create_competition", { p_day: "d1", p_kind: "leveling", p_name: null, p_format: null }));
    cleanup();
    show({ can_run: true }, "event");
    await screen.findByRole("link", { name: "Run the queue" });
    expect(screen.queryByRole("switch")).toBeNull();
  });
  it("the organizer decides a suggested level", async () => {
    const rpc = vi.fn(async (fn: string) => ({ error: null, data: fn === "club" ? club({ mine: "admin", level: "novice", creator_id: "a", join_code: "ABCDEFGH" }) : fn === "club_levels" ? [{ player_id: "b", display_name: "Ben Go", level: "novice", games: 5, won: 4, suggested_level: "intermediate" }] : [] }));
    render(<MemoryRouter initialEntries={["/clubs/c1"]}><Routes><Route path="/clubs/:clubId" element={<ClubPage sb={{ rpc } as unknown as SupabaseClient} userId="me" />} /></Routes></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Move Ben Go to Intermediate" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("decide_level", { p_community: "c1", p_player: "b", p_accept: true }));
  });
});

const club = (extra: object = {}) => ({ id: "c1", name: "Kitchen Line", home_court: "Pasig", about: null, cover: "kitchen", photo_path: null, is_open: false, members: 38, mine: null, requests: 0, level: null, creator_id: null, join_code: null, ...extra }) as ClubCard;

describe("events", () => {
  it("says you're going, and puts you on the waitlist when it is full", async () => {
    const rpc = show({ status: "planned", my_status: "invited", people: [], player_limit: 2 }, "event", { go_to_event: "going" });
    fireEvent.click(await screen.findByRole("button", { name: "I'm going" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("go_to_event", { p_day: "d1", p_code: null }));
    cleanup();
    show({ my_status: null, player_limit: 2, people: [person("a", "Ana"), person("b", "Ben")] }, "event", { go_to_event: "waitlist" });
    fireEvent.click(await screen.findByRole("button", { name: "Join the waitlist" }));
    expect(await screen.findByText("You're on the waitlist")).toBeTruthy();
  });
  it("lets a guest ask to come with the link, and shows others only how to join", async () => {
    const preview = { ...base, my_status: null, going: 3, link_ok: true };
    const open = (data: object, code: string) => {
      const rpc = vi.fn(async (fn: string) => fn === "play_day" ? { data: null, error: { message: "community: only people at this event can do that" } } : { data: fn === "event_preview" ? data : "asked", error: null });
      render(<MemoryRouter initialEntries={[`/play/d1${code}`]}><Routes><Route path="/play/:dayId" element={<EventPage sb={{ rpc } as unknown as SupabaseClient} userId="me" />} /></Routes></MemoryRouter>);
      return rpc;
    };
    const rpc = open(preview, "?guest=abc");
    fireEvent.click(await screen.findByRole("button", { name: "Ask to come" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("go_to_event", { p_day: "d1", p_code: "abc" }));
    cleanup();
    open({ ...preview, is_open: true, link_ok: false }, "");
    expect((await screen.findByRole("link", { name: "See Kitchen Line" })).getAttribute("href")).toBe("#/clubs/c1");
    expect(screen.queryByRole("button", { name: "I'm going" })).toBeNull();
  });
  it("lets an admin edit the event, but only its creator change the queuemasters", async () => {
    const edit = (can_pick: boolean) => {
      const rpc = vi.fn(async (fn: string) => ({ error: null, data: fn === "play_day" ? { ...base, is_organizer: true, can_pick, queuemasters: [{ player_id: "b", name: "Ben Go" }] } : fn === "club" ? club({ mine: "admin" }) : fn === "save_event" ? "d1" : [] }));
      render(<MemoryRouter initialEntries={["/play/d1/edit"]}><Routes><Route path="/play/:dayId/edit" element={<EventFormPage sb={{ rpc } as unknown as SupabaseClient} userId="me" />} /><Route path="*" element={<p>saved</p>} /></Routes></MemoryRouter>);
      return rpc;
    };
    const rpc = edit(false);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save event" }));
    expect(screen.getByRole("alert").textContent).toBe("Give the event a name.");
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Friday social" } });
    expect(screen.queryByRole("button", { name: "Add a queuemaster" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save event" }));
    await screen.findByText("saved");
    expect(rpc).toHaveBeenCalledWith("save_event", expect.objectContaining({ p_community: "c1", p_day: "d1", p_name: "Friday social", p_queuemasters: null }));
    cleanup();
    edit(true);
    fireEvent.click(await screen.findByRole("button", { name: "Remove Ben Go as queuemaster" }));
    expect(screen.getByText(/None yet/)).toBeTruthy();
  });
});

describe("clubs", () => {
  const section = (rpc: unknown, adult = true) => render(<MemoryRouter><ClubsSection sb={{ rpc } as unknown as SupabaseClient} adult={adult} onConfirmAge={() => {}} /></MemoryRouter>);
  it("stays hidden before the database update", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: "Could not find the function public.club_list in the schema cache" } }));
    const { container } = section(rpc);
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
  it("asks for the age confirmation before clubs", async () => {
    section(vi.fn(async () => ({ data: [], error: null })), false);
    expect(await screen.findByRole("button", { name: "Confirm your age" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Find a club" })).toBeNull();
  });
  it("joins an open club right away and only asks a private one", async () => {
    const rpc = vi.fn(async (fn: string) => ({ data: fn === "club_list" ? [club(), club({ id: "c2", name: "Sunrise Dinkers", is_open: true })] : "joined", error: null }));
    render(<MemoryRouter><FindClubsPage sb={{ rpc } as unknown as SupabaseClient} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Join Sunrise Dinkers" }));
    expect(await screen.findByText("You joined Sunrise Dinkers")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Request to join Kitchen Line" }));
    expect(await screen.findByText("Request sent to Kitchen Line")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Private" }));
    expect(screen.queryByText("Sunrise Dinkers")).toBeNull();
  });
  it("answers one request at a time, and can undo it", async () => {
    const asks = [{ player_id: "b", display_name: "Ben Go", level: "novice", note: "Hi", event_id: null, event_name: null, starts_at: null }, { player_id: "d", display_name: "Di Ong", level: "novice", note: null, event_id: "d1", event_name: "Friday social", starts_at: base.starts_at }];
    const rpc = vi.fn(async (fn: string) => ({ data: fn === "club" ? club({ mine: "admin", requests: 2 }) : fn === "club_requests" ? asks : [], error: null }));
    render(<MemoryRouter initialEntries={["/clubs/c1/requests"]}><Routes><Route path="/clubs/:clubId/requests" element={<RequestsPage sb={{ rpc } as unknown as SupabaseClient} />} /></Routes></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Accept Ben Go" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("answer_join_request", { p_community: "c1", p_player: "b", p_answer: "accept" }));
    fireEvent.click(await screen.findByRole("button", { name: "Decline Di Ong" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("answer_event_request", { p_day: "d1", p_player: "d", p_answer: "decline" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("answer_event_request", { p_day: "d1", p_player: "d", p_answer: "undo" }));
  });
  it("only the creator makes admins", async () => {
    const people = [{ player_id: "me", display_name: "Kim Uy", role: "organizer", level: "novice", status: "active" }, { player_id: "b", display_name: "Ben Go", role: "member", level: "novice", status: "active" }];
    const open = (mine: string) => { const rpc = vi.fn(async (fn: string) => ({ error: null, data: fn === "club" ? club({ mine, level: "novice", creator_id: mine === "creator" ? "me" : "z" } as object) : fn === "community_people" ? people : [] }));
      render(<MemoryRouter initialEntries={["/clubs/c1"]}><Routes><Route path="/clubs/:clubId" element={<ClubPage sb={{ rpc } as unknown as SupabaseClient} userId="me" />} /></Routes></MemoryRouter>); return rpc; };
    const rpc = open("creator");
    fireEvent.click(await screen.findByRole("button", { name: "Manage Ben Go" }));
    fireEvent.click(screen.getByRole("switch", { name: "Admin" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("set_community_member", expect.objectContaining({ p_player: "b", p_role: "organizer" })));
    cleanup();
    open("admin");
    fireEvent.click(await screen.findByRole("button", { name: "Manage Ben Go" }));
    expect(screen.queryByRole("switch", { name: "Admin" })).toBeNull();
  });
});
