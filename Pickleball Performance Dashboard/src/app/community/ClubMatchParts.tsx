// Club against club: inviting a club, answering, picking each club's players, and the score between the clubs.
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Swords } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { answerClubMatch, findClubs, setLineup, startCompetition, type ClubCard, type ClubMatch, type Competition } from "../../lib/api/community";
import { LEVEL_LABELS } from "../../lib/api/buddy";
import { MAX_ROUNDS, fewestRounds, gamesPerRound, matchSchedule, matchScore } from "../../lib/community/clubMatch";
import { minutesNeeded } from "../../lib/community/roundRobin";
import { ACTION, INK, INK_2, INK_3, LINE, LINE_STRONG, ON_ACTION, PAGE_BG, SURFACE_2 } from "../theme";
import { PrimaryButton, fieldStyle, labelClass, labelStyle, numStyle, pressable } from "../shell/primitives";
import { FlatTitle, flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { Quiet, SmallButton, Stepper, TextButton, count, dayLabel, formatText } from "./shared";
import { field } from "./clubUi";
import { Face, Panel, Scoreline } from "./courtUi";
import { Big, onYellow } from "./scene";

type Act = (fn: () => Promise<unknown>) => Promise<boolean>;
type Side = "a" | "b";
export const clubName = (c: Competition, s: Side) => (s === "a" ? c.club : c.rival_name ?? "The other club");

/** Everything before the first game. */
export function ClubMatchSetup({ sb, c, userId, busy, act, failed }: { sb: SupabaseClient; c: Competition; userId: string; busy: boolean; act: Act; failed: React.ReactNode }) {
  const [picking, setPicking] = useState<Side | null>(null), [rounds, setRounds] = useState<number | null>(null);
  const mine = c.my_sides ?? [], away = mine.includes("b") && !mine.includes("a"), of = (s: Side) => c.entries.filter((e) => e.side === s);
  const a = of("a"), b = of("b"), size = c.play_format === "doubles" ? 2 : 1, yes = c.rival_answer === "accepted";
  const fewest = Math.min(MAX_ROUNDS, fewestRounds(a.length, b.length, c.play_format)), n = Math.max(fewest, rounds ?? Math.max(3, fewest));
  const key = JSON.stringify([a, b].map((l) => l.map((e) => [e.player_id, e.level])));
  const games = useMemo(() => matchSchedule(a, b, c.play_format, n), [key, c.play_format, n]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = (id: string) => c.entries.find((e) => e.player_id === id)!, ready = yes && gamesPerRound(a.length, b.length, c.play_format) > 0;
  const lineup = (s: Side) => { const list = of(s), can = mine.includes(s); return <section key={s} aria-label={`${clubName(c, s)} players`}><FlatTitle note={list.length ? count(list.length, "player") : undefined}>{clubName(c, s)}</FlatTitle>
    {list.length > 0 ? <ul>{list.map((e) => <li key={e.player_id} className={flatRow} style={flatLine}><span className="flex min-w-0 items-center gap-3"><Face name={e.name} id={e.player_id} me={e.player_id === userId} /><span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{e.name}{e.player_id === userId ? " (you)" : ""}</b><span className="block text-[15px]" style={{ color: INK_2 }}>{LEVEL_LABELS[e.level]}</span></span></span></li>)}</ul>
      : !can && <Quiet>Their admins have not picked the players yet.</Quiet>}
    {can && <div className="mt-2 space-y-2">{!list.length && <Quiet>Pick who plays for {clubName(c, s)}, from the members who are going.</Quiet>}<SmallButton disabled={busy} label={`Pick players for ${clubName(c, s)}`} onClick={() => setPicking(s)}>{list.length ? "Change players" : "Pick players"}</SmallButton></div>}</section>; };
  return <>
    {c.rival_answer === "waiting" && (away ? <Panel label="Invitation" className="space-y-4"><div><h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>{c.club} invites your club</h2>
        <Quiet>{formatText(c.play_format)}, {dayLabel(c.starts_at)}{c.place ? ` at ${c.place}` : ""}. If you accept, members of {c.rival_name} can see this event and come. You pick who plays.</Quiet></div>
        <PrimaryButton disabled={busy} className="w-full" onClick={() => void act(() => answerClubMatch(sb, c.id, true))}>{busy ? "Saving…" : "Accept"}</PrimaryButton>
        <PrimaryButton tone="light" disabled={busy} className="w-full" onClick={() => { if (window.confirm(`Decline the match against ${c.club}?`)) void act(() => answerClubMatch(sb, c.id, false)); }}>Decline</PrimaryButton></Panel>
      : <Panel><h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>Waiting for {c.rival_name}</h2><Quiet>An admin of that club sees the invitation in their Community tab. You can pick your own players now.</Quiet></Panel>)}
    {c.rival_answer === "declined" && <Panel><h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>{c.rival_name} can't play this one</h2><Quiet>{c.can_run ? "Cancel this match below, then you can invite another club." : "The match is off."}</Quiet></Panel>}
    {c.rival_answer !== "declined" && !(away && !yes) && <>
      {c.can_run && yes && <Panel label="Suggested games" className="space-y-4">{!ready ? <><h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>Almost ready</h2><Quiet>Each club needs at least {count(size, "player")}. Then PicklePro suggests even games.</Quiet></> : <>
        <div><h2 className="text-lg font-extrabold leading-tight" style={{ color: INK }}>Suggested games</h2><Quiet>One side from each club, with similar levels.</Quiet></div>
        <dl className="grid grid-cols-3 gap-2 text-center">{[[a.length + b.length, "players"], [games.length, games.length === 1 ? "game" : "games"], [`${minutesNeeded(games, c.court_count)}m`, "about"]].map(([v, l]) => <div key={l} className="flex flex-col-reverse rounded-[14px] px-1 py-3" style={{ background: SURFACE_2 }}><dt className="text-sm" style={{ color: INK_2 }}>{l}</dt><dd className="text-[28px] leading-none" style={{ ...numStyle, color: INK }}>{v}</dd></div>)}</dl>
        <Stepper label="Rounds" value={n} min={fewest} max={MAX_ROUNDS} onChange={setRounds} />
        <div className="border-t pt-4" style={flatLine}><p className="mb-2 text-[15px] font-bold" style={{ color: INK }}>First round</p><ul className="space-y-3">{games.filter((g) => g.round === 1).map((g) => <li key={g.a.join()}><Scoreline a={g.a.map(name)} b={g.b.map(name)} /></li>)}</ul></div>
        <PrimaryButton disabled={busy || c.day_status !== "open"} className="w-full" onClick={() => void act(() => startCompetition(sb, c.id, games))}>{busy ? "Starting…" : "Start the match"}</PrimaryButton>
        <Quiet>{c.day_status !== "open" ? "Open check-in for the event first." : "The players are set when you start. You can still swap people of the same club before each game."}</Quiet></>}</Panel>}
      {(away ? ["b", "a"] as const : ["a", "b"] as const).map(lineup)}</>}
    {yes && mine.includes("b") && <TextButton danger disabled={busy} onClick={() => { if (window.confirm(`Take ${c.rival_name} out of this match? You can't undo it.`)) void act(() => answerClubMatch(sb, c.id, false)); }}>Take our club out</TextButton>}
    {picking && <LineupSheet c={c} side={picking} busy={busy} failed={failed} onClose={() => setPicking(null)} onSave={(ids) => act(() => setLineup(sb, c.id, picking, ids))} />}</>;
}

/** Everyone who is going is picked to begin with, so most admins only have to save. */
function LineupSheet({ c, side, busy, failed, onSave, onClose }: { c: Competition; side: Side; busy: boolean; failed: React.ReactNode; onSave: (ids: string[]) => Promise<boolean>; onClose: () => void }) {
  const people = (c.bench ?? []).filter((p) => p.side === side && !c.entries.some((e) => e.player_id === p.player_id && e.side !== side));
  const [on, setOn] = useState<readonly string[]>(() => { const now = c.entries.filter((e) => e.side === side).map((e) => e.player_id); return now.length ? now : people.slice(0, 24).map((p) => p.player_id); });
  const chosen = people.filter((p) => on.includes(p.player_id)).map((p) => p.player_id);
  return <BottomSheet label={`Players of ${clubName(c, side)}`} onClose={onClose}>{(close) => <div className="space-y-4 pb-2"><h2 className="text-xl font-extrabold" style={{ color: INK }}>Who plays for {clubName(c, side)}?</h2>{failed}
    {people.length ? <><Quiet>Members who said they're going. Take out anyone who isn't playing.</Quiet><ul>{people.map((p) => { const sel = on.includes(p.player_id); return <li key={p.player_id}><button type="button" role="checkbox" aria-checked={sel} aria-label={p.name} onClick={() => setOn(sel ? on.filter((x) => x !== p.player_id) : [...on, p.player_id])} className={`${flatRow} ${pressable}`} style={flatLine}>
        <span className="flex min-w-0 items-center gap-3"><Face name={p.name} id={p.player_id} /><span className="min-w-0"><b className="block truncate" style={{ color: INK }}>{p.name}</b><span className="block text-[15px]" style={{ color: INK_2 }}>{LEVEL_LABELS[p.level]}</span></span></span>
        <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full" style={sel ? { background: ACTION, color: ON_ACTION } : { border: `2px solid ${LINE_STRONG}` }}>{sel && <Check size={17} strokeWidth={3.5} />}</span></button></li>; })}</ul>
      <PrimaryButton className="w-full" disabled={busy || chosen.length > 24} onClick={() => void onSave(chosen).then((ok) => { if (ok) close(); })}>{busy ? "Saving…" : chosen.length > 24 ? "Pick up to 24" : `Save ${count(chosen.length, "player")}`}</PrimaryButton></>
      : <><Quiet>Nobody from {clubName(c, side)} is going yet. Ask members to open the event and tap "I'm going".</Quiet><PrimaryButton className="w-full" onClick={close}>Done</PrimaryButton></>}</div>}</BottomSheet>;
}

/** Games won by each club. Equal games are decided on points. */
export function MatchBoard({ c }: { c: Competition }) {
  const s = matchScore(c.games), over = c.status === "finished", lead = s.a - s.b || (over ? s.pointsA - s.pointsB : 0), any = s.a + s.b > 0;
  const club = (side: Side, n: number, ahead: boolean) => <div className="min-w-0 text-center"><span className="block text-[64px] leading-none" style={numStyle}>{n}</span><b className={`mt-2 block break-words text-[15px] leading-tight ${ahead ? "font-extrabold" : "font-semibold"}`}>{clubName(c, side)}</b></div>;
  return <section aria-label="Score between the clubs" className="rounded-[26px] p-5" style={over ? { background: ACTION, color: ON_ACTION } : { background: "var(--pp-surface)", border: `1px solid ${LINE}`, color: INK }}>
    <h1 className="mb-4 text-balance text-center text-[1.6rem] font-extrabold leading-tight tracking-[-0.02em]">{over ? !any ? "No games were played" : lead ? `${clubName(c, lead > 0 ? "a" : "b")} won` : "It's a draw" : "Club against club"}</h1>
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-3">{club("a", s.a, lead > 0)}<span aria-hidden="true" className="pt-3 text-[40px] leading-none" style={numStyle}>–</span>{club("b", s.b, lead < 0)}</div>
    <p className="mt-4 text-center text-[15px] font-semibold">{over && any && s.a === s.b && lead ? `Games were equal. Points: ${s.pointsA} to ${s.pointsB}.` : "Games won"}</p></section>;
}

/** Yellow, because it needs an answer. */
export const MatchInvite = ({ m }: { m: ClubMatch }) => <a href={`#/competition/${m.id}`} className={`flex min-h-[84px] items-center gap-4 rounded-[24px] p-4 ${pressable}`} style={onYellow}><Swords size={34} strokeWidth={2.2} aria-hidden="true" className="shrink-0" /><span className="min-w-0 flex-1"><Big size={27} as="b" className="break-words">{m.other} invites your club</Big><span className="mt-1 block text-[15px] font-semibold">{formatText(m.play_format)}, {dayLabel(m.starts_at)}</span></span><ChevronRight size={24} strokeWidth={2.6} aria-hidden="true" className="shrink-0" /></a>;

/** One match in a club's list, seen from that club. */
export function MatchRow({ m }: { m: ClubMatch }) {
  const [us, them] = m.side === "a" ? [m.won_a, m.won_b] : [m.won_b, m.won_a], played = m.status !== "signup";
  const state = m.rival_answer === "waiting" ? "Waiting for their answer" : m.rival_answer === "declined" ? "They declined" : m.status === "live" ? "Playing now" : m.status === "finished" ? "Finished" : "Picking players";
  return <a href={`#/competition/${m.id}`} className={`flex min-h-[72px] items-center gap-3 rounded-[18px] px-4 py-3 ${pressable}`} style={{ background: "var(--pp-surface)", border: `1px solid ${LINE}` }}>
    <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-full" style={m.status === "live" ? onYellow : { background: SURFACE_2, color: INK }}><Swords size={20} strokeWidth={2.25} /></span>
    <span className="min-w-0 flex-1"><b className="block break-words text-base leading-snug" style={{ color: INK }}>Against {m.other}</b><span className="block text-sm leading-snug" style={{ color: INK_2 }}>{state} · {dayLabel(m.starts_at)}</span></span>
    {played ? <span className="shrink-0 text-[26px] leading-none" style={{ ...numStyle, color: INK }}>{us}–{them}</span> : <ChevronRight size={20} aria-hidden="true" className="shrink-0" style={{ color: INK_3 }} />}</a>;
}

/** Pick the club to invite. */
export function ClubPicker({ sb, own, value, onChange }: { sb: SupabaseClient; own: string; value: string; onChange: (id: string) => void }) {
  const [q, setQ] = useState(""), [clubs, setClubs] = useState<ClubCard[] | null>(null);
  useEffect(() => {
    let on = true;
    const t = window.setTimeout(() => { findClubs(sb, q.trim()).then((l) => { if (on) setClubs(l.filter((c) => c.id !== own)); }).catch(() => { if (on) setClubs([]); }); }, q ? 250 : 0);
    return () => { on = false; window.clearTimeout(t); };
  }, [sb, q, own]);
  return <div><label className="block"><span className={labelClass} style={labelStyle}>Club to invite</span><input type="search" placeholder="Name, place or code" value={q} maxLength={80} autoComplete="off" onChange={(e) => setQ(e.target.value)} className={field} style={{ ...fieldStyle, background: PAGE_BG }} /></label>
    {clubs && <div role="radiogroup" aria-label="Clubs" className="mt-2 max-h-[300px] overflow-y-auto overscroll-contain">{clubs.slice(0, 20).map((c) => { const sel = value === c.id; return <button key={c.id} type="button" role="radio" aria-checked={sel} onClick={() => onChange(c.id)} className={`${flatRow} ${pressable}`} style={flatLine}><span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{c.name}</b><span className="block truncate text-[15px]" style={{ color: INK_2 }}>{[c.home_court, count(c.members, "member")].filter(Boolean).join(" · ")}</span></span>
      <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full" style={sel ? { background: ACTION, color: ON_ACTION } : { border: `2px solid ${LINE_STRONG}` }}>{sel && <Check size={17} strokeWidth={3.5} />}</span></button>; })}{!clubs.length && <Quiet>No other club found.</Quiet>}</div>}</div>;
}
