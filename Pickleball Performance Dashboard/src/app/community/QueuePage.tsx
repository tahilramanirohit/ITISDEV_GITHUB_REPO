import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ChevronRight, GripVertical } from "lucide-react";
import { addToQueue, callGame, callOffGame, getPlayDay, moveGame, moveInQueue, reportScore, setGameFormat, setPlayDay, setQueueEntry, setQueueKind, startGame, swapPlayer, type PlayDay } from "../../lib/api/community";
import { LEVEL_LABELS } from "../../lib/api/buddy";
import { firstName, freeCourts, gameAs, gamesAhead, ordinal, sameKind, sideOf, suggestGame, twoMore, type GameFormat, type QueueEntry, type QueueGame } from "../../lib/community/queue";
import { ACTION, INK, INK_2, INK_3, LINE, SURFACE, SURFACE_2 } from "../theme";
import { Notice, PreferenceSwitch, PrimaryButton, labelClass, labelStyle, pressable } from "../shell/primitives";
import { flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { CompetitionRow } from "./CompetitionsSection";
import { ScoreForm } from "./ScoreForm";
import { GameSheet, OpenScores, applyDraft, skipText, swapIn, type Ids } from "./gameParts";
import { LinkButton, Quiet, SmallButton, Stepper, TextButton, count, gameText, kindText, useCourtAlert, useDo, useLive } from "./shared";
import { BackButton, Gone, Head, Loading, Page, Photos, eventName, listNames } from "./clubUi";
import { CheckIn, Finished, FormatSwitch, KindPicker, Place, Result, SwapSheet } from "./eventParts";
import { EndEvent } from "./EventPage";
import { Big, onYellow } from "./scene";
import { Court, Face, Faces, Panel } from "./courtUi";

type Sheet = { kind: "me" } | { kind: "entry" | "game"; id: string } | { kind: "next"; out: string } | { kind: "swap"; id: string; out: string } | null;
const ids = (l: readonly { player_id: string }[]) => l.map((p) => p.player_id);
const side = (g: QueueGame, s: "a" | "b") => g.players.filter((p) => p.side === s);
const big = "min-h-[58px] w-full text-[18px]";

/** The live queue of an event: your place or your game, and for whoever runs it, the next game and the whole line. */
export default function QueuePage({ sb, userId }: { sb: SupabaseClient; userId: string }) {
  const { dayId = "" } = useParams();
  const get = useCallback(() => getPlayDay(sb, dayId), [sb, dayId]);
  const { data: day, error, load } = useLive<PlayDay>(get);
  useCourtAlert(!!day?.games.some((g) => g.status === "called" && sideOf(g, userId)));
  if (!day) return error ? <Gone text={error} /> : <Loading />;
  if (day.status === "planned") return <Gone title="Not open yet" text="The queue starts when check-in opens." back={`#/play/${day.id}`} />;
  return <Photos sb={sb} ids={[...ids(day.people), ...ids(day.queue), ...day.games.flatMap((g) => ids(g.players))]}><Queue sb={sb} day={day} userId={userId} stale={error} reload={load} /></Photos>;
}

function Queue({ sb, day, userId, stale, reload }: { sb: SupabaseClient; day: PlayDay; userId: string; stale: string; reload: () => Promise<void> }) {
  const { busy, act, toast } = useDo(reload);
  const [sheet, setSheet] = useState<Sheet>(null), [draft, setDraft] = useState<Ids | null>(null), [skip, setSkip] = useState(0), [court, setCourt] = useState<number | null>(null);
  const run = day.can_run, over = day.status === "closed", line = day.queue, games = day.games, close = () => setSheet(null);
  const on = games.filter((g) => g.status === "called" || g.status === "playing"), my = on.find((g) => sideOf(g, userId));
  const reported = games.filter((g) => g.status === "reported"), done = games.filter((g) => g.status === "confirmed");
  const free = freeCourts(day.court_count, games), chosen = court && free.includes(court) ? court : free[0];
  const drafted = applyDraft(draft, line), next = over ? null : drafted ?? suggestGame(line, games, skip) ?? suggestGame(line, games);
  const inNext = next ? ids([...next.a, ...next.b]) : [];
  const place = line.findIndex((q) => q.player_id === userId), entry = line[place], ahead = gamesAhead(line, games, userId);
  const busyPlayers = new Set([...ids(line), ...on.flatMap((g) => ids(g.players))]);
  const me = day.people.find((p) => p.player_id === userId), inside = day.competitions.find((c) => c.kind === "round_robin" && c.status === "live" && c.joined), robins = day.competitions.filter((c) => c.kind === "round_robin" && c.status === "live");
  const canPlay = !over && !my && !entry && !inside && me?.status === "going";
  const going = day.people.filter((p) => p.status === "going"), others = run && canPlay ? going.filter((p) => p.player_id !== userId) : going, off = others.filter((p) => p.checked_in && !busyPlayers.has(p.player_id)), late = others.filter((p) => !p.checked_in && !busyPlayers.has(p.player_id));
  const nameOf = (id: string) => [...line, ...day.people, ...games.flatMap((g) => g.players)].find((p) => p.player_id === id)?.name ?? "Player";

  /** Changes the next game only. What each player asked for stays as it is. */
  const asFormat = (f: GameFormat) => gameAs(f, line, games, inNext);
  const setFormat = (f: GameFormat) => { const g = asFormat(f); if (g) setDraft({ a: ids(g.a), b: ids(g.b), format: f }); };
  const callNext = () => { if (!next || !chosen) return; const g = next; let id = "";
    void act(async () => { id = await callGame(sb, day.id, chosen, ids(g.a), ids(g.b), g.play_format); }, `Called to court ${chosen}`, () => callOffGame(sb, id)).then((ok) => { if (ok) { setDraft(null); setSkip(0); setCourt(null); } }); };
  const move = (q: QueueEntry, from: number, to: number) => act(() => moveInQueue(sb, q.id, to), `${firstName(q.name)} is now ${ordinal(to)}`, () => moveInQueue(sb, q.id, from));

  /** Every court at a glance. A free one can be picked for the next game, a busy one opens its game. */
  const courts = <div role="group" aria-label="Courts" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(day.court_count, 3)}, minmax(0,1fr))` }}>{Array.from({ length: day.court_count }, (_, i) => i + 1).map((k) => { const g = on.find((x) => x.court_no === k), sel = !g && k === chosen;
    return <button key={k} type="button" aria-pressed={g ? undefined : sel} aria-label={g ? `Court ${k}, ${g.status}. Open its game` : `Court ${k}, free`} onClick={() => (g ? setSheet({ kind: "game", id: g.id }) : setCourt(k))} className={`flex min-h-[56px] flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-[18px] px-4 py-2 text-left ${pressable}`} style={sel ? onYellow : { background: SURFACE, border: `1px solid ${LINE}`, color: INK }}>
      <Big size={28} className="whitespace-nowrap">Court {k}</Big><span className="text-[15px] font-semibold">{g ? g.status === "called" ? "Called" : "Playing" : "Free"}</span></button>; })}</div>;

  return <div>
    <div className="lights relative -mx-4 -mt-5 px-4 pb-14 pt-3 md:-mx-6 md:-mt-6 md:px-6 lg:-mx-10 lg:-mt-8 lg:px-10 desktop:mx-0! desktop:mt-0! desktop:rounded-[28px]"><div className="flex items-center justify-between gap-3"><BackButton href={`#/play/${day.id}`} to={eventName(day)} /><span className="min-w-0 truncate text-[15px] font-semibold">{run && !over ? `${count(line.length, "player")} in line` : eventName(day)}</span></div>
      {reported.some((g) => sideOf(g, userId)) && <div className="mt-4 space-y-3"><OpenScores sb={sb} games={reported} userId={userId} busy={busy} act={act} /></div>}
      {my ? yourGame(my) : over ? <Big as="h1" size={64} className="mt-5">This event is finished</Big> : run ? nextGame() : entry ? inLine(entry)
        : inside ? <div className="mt-5 space-y-4"><Big as="h1" size={56}>You're in {inside.name}</Big><Quiet>Your games come from its schedule, so you don't need the queue.</Quiet><LinkButton href={`#/competition/${inside.id}`}>See your next game</LinkButton></div>
        : <Big as="h1" size={64} className="mt-5">{canPlay ? me?.checked_in ? "Play again?" : "Check in to play" : "The queue"}</Big>}
      {canPlay && !run && <div className="mt-5"><CheckIn sb={sb} day={day} act={act} busy={busy} verb={me?.checked_in ? "Get back in line" : "Check in"} /></div>}
    </div>
    <Page>
      {stale && <Notice tone="warn">Could not refresh. Showing the last update. {stale}</Notice>}
      {!run && entry && <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><PrimaryButton tone="light" disabled={busy} className="flex-1 whitespace-nowrap" onClick={() => void act(() => setQueueEntry(sb, entry.id, entry.status === "held" ? "waiting" : "held"))}>{entry.status === "held" ? "I'm ready" : "Rest a bit"}</PrimaryButton><TextButton danger disabled={busy} onClick={() => { if (window.confirm("Leave the line? You lose your place.")) void act(() => setQueueEntry(sb, entry.id, "left"), "You left the line"); }}>Leave the line</TextButton>
        <p className="w-full text-[15px]" style={{ color: INK_2 }}>Keep this page open. PicklePro can't send phone notifications yet.</p></div>}
      {run && canPlay && <div className="flex items-center gap-4"><Face name={me.name} id={userId} size={52} me /><span className="min-w-0 flex-1"><b className="block text-[17px]" style={{ color: INK }}>Want to play too?</b><span className="text-[15px]" style={{ color: INK_2 }}>You can still run the queue.</span></span><SmallButton onClick={() => setSheet({ kind: "me" })}>Get in line</SmallButton></div>}
      {run && (my || (over && on.length > 0)) && <section aria-label="Courts"><Head>Courts</Head>{courts}{next && chosen && <div className="mt-3"><PrimaryButton className="w-full" tone="light" disabled={busy} onClick={callNext}>Call {listNames([...next.a, ...next.b])}</PrimaryButton></div>}</section>}
      {run && reported.filter((g) => !sideOf(g, userId)).map((g) => <button key={g.id} type="button" aria-label={`Settle court ${g.court_no}`} onClick={() => setSheet({ kind: "game", id: g.id })} className={`block w-full rounded-[24px] p-5 text-left ${pressable}`} style={onYellow}><span className="flex items-center justify-between gap-3"><b className="text-base">Court {g.court_no}, waiting for the other side to confirm</b><ChevronRight size={22} strokeWidth={2.6} aria-hidden="true" className="shrink-0" /></span><Result g={g} ring="#febc17" /></button>)}
      {robins.length > 0 && <section aria-label="Round robin now"><Head>Round robin now</Head><div className="space-y-3">{robins.map((c) => <CompetitionRow key={c.id} competition={c} />)}</div></section>}
      {!run && on.filter((g) => g !== my).map((g) => <section key={g.id} aria-label={`Court ${g.court_no}`} className="lights rounded-[28px] p-4"><div className="mb-1 flex items-baseline justify-between"><Big as="h2" size={30}>Court {g.court_no}</Big><span className="text-[15px] font-semibold">{g.status === "called" ? "Called" : "Playing"}</span></div><Court label={`Court ${g.court_no}`} size={g.play_format === "doubles" ? 2 : 1} a={side(g, "a")} b={side(g, "b")} /></section>)}
      {!over && <section aria-label="In line"><Head note={run && line.length > 1 ? "Drag to reorder" : String(line.length)}>In line</Head>{!line.length && <Quiet>Nobody is waiting right now. Players check in on their own phones.</Quiet>}{inNext.length > 0 && <p aria-hidden="true" className="-mt-1 mb-3 flex items-center gap-2 text-[15px]" style={{ color: INK_2 }}><span className="h-4 w-4 rounded-full" style={{ background: ACTION }} />Up next</p>}
        {run ? <Line line={line} inNext={inNext} me={userId} busy={busy} onMove={move} onOpen={(id) => setSheet({ kind: "entry", id })} /> : <ol>{line.map((q, i) => <li key={q.id} className="flex min-h-[72px] items-center gap-3 border-t" style={flatLine}><Place n={i + 1} up={inNext.includes(q.player_id)} /><Face name={q.name} id={q.player_id} size={48} me={q.player_id === userId} /><span className="min-w-0"><b className="block truncate text-[17px]" style={{ color: INK }}>{q.player_id === userId ? "You" : q.name}</b><span className="block text-[15px]" style={{ color: INK_2 }}>{q.status === "held" ? "Resting" : kindText(q)}</span></span>{inNext.includes(q.player_id) && <span className="sr-only">Up next</span>}</li>)}</ol>}</section>}
      {run && !over && off.length > 0 && <section aria-label="Checked in, not in line"><Head note={String(off.length)}>Taking a break</Head><ul>{off.map((p) => { const last = [...games].reverse().find((g) => sideOf(g, p.player_id)); return <li key={p.player_id} className={flatRow} style={flatLine}><span className="flex min-w-0 items-center gap-3"><Face name={p.name} id={p.player_id} size={48} me={p.player_id === userId} /><b className="truncate text-[17px]" style={{ color: INK }}>{p.player_id === userId ? "You" : p.name}</b></span>
        {/* Back in line for the kind of game they played last; a queuemaster can change it there. */}
        <SmallButton disabled={busy} label={`Add ${p.name} to the line`} onClick={() => { let id = ""; void act(async () => { id = await addToQueue(sb, day.id, p.player_id, last?.track ?? "practice", last?.play_format ?? "doubles"); }, `${firstName(p.name)} is back in line`, () => setQueueEntry(sb, id, "left")); }}>Add to line</SmallButton></li>; })}</ul></section>}
      {run && !over && late.length > 0 && <section aria-label="Not checked in"><Head note={String(late.length)}>Not here yet</Head><div className="flex items-center gap-4"><span className="opacity-60"><Faces people={late} size={48} ring="var(--pp-bg)" /></span><p className="text-[15px] leading-snug" style={{ color: INK_2 }}>{late.length > 3 ? "They" : listNames(late)} can join the line after checking in on their phone{late.length > 1 ? "s" : ""}.</p></div></section>}
      <Finished title="Finished" games={done} userId={userId} />
      {run && !over && <section aria-label="Event settings"><Panel><Stepper label="Courts" value={day.court_count} min={1} max={20} disabled={busy} onChange={(n) => void act(() => setPlayDay(sb, day.id, { courts: n }))} /></Panel><EndEvent sb={sb} day={day} busy={busy} act={act} /></section>}</Page>
    {sheetView()}{toast}</div>;

  function nextGame() {
    return <><Big as="h1" size={60} className="mt-3">{chosen ? `Court ${chosen} is free` : "All courts are busy"}</Big><div className="mt-4">{courts}</div>
      {next ? <section aria-label="Next game" className="mt-5"><div className="flex items-center justify-between gap-3"><div><Big as="h2" size={30}>{drafted ? "Your line-up" : "Next game"}</Big><p className="mt-0.5 text-[15px] font-semibold">{next.track === "competition" ? day.competitions.some((c) => c.kind === "leveling" && c.status === "live") ? "Leveling" : "Competition" : "Practice"}</p></div><FormatSwitch value={next.play_format} busy={busy} can={(f) => !!asFormat(f)} onChange={setFormat} /></div>
        {next.play_format === "singles" && !asFormat("doubles") && <p className="mt-2 text-[15px]" style={{ color: INK_2 }}>Doubles needs 4 people waiting for {next.track}.</p>}
        <div className="mt-2" key={inNext.join()}><Court label="Next game" me={userId} size={next.play_format === "doubles" ? 2 : 1} onPick={(out) => setSheet({ kind: "next", out })} a={next.a.map((p) => ({ ...p, detail: LEVEL_LABELS[p.level] }))} b={next.b.map((p) => ({ ...p, detail: LEVEL_LABELS[p.level] }))} /></div>
        <PrimaryButton disabled={busy || !chosen} className={`mt-4 ${big}`} onClick={callNext}>{!chosen ? "Waiting for a free court" : busy ? "Saving…" : `Call to court ${chosen}`}</PrimaryButton>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3">{suggestGame(line, games, skip + 1) && <TextButton onClick={() => { setDraft(null); setSkip(skip + 1); }}>Suggest another</TextButton>}{(skip > 0 || drafted) && <TextButton onClick={() => { setDraft(null); setSkip(0); }}>Back to first suggestion</TextButton>}</div></section>
        : <div className="mt-6 space-y-3"><p className="text-base leading-relaxed">{asFormat("singles") || asFormat("doubles") ? "Not enough people want the same kind of game." : "Not enough people are waiting. Singles needs 2 and doubles needs 4."}</p>{asFormat("singles") && <PrimaryButton className="w-full" onClick={() => setFormat("singles")}>Make it singles</PrimaryButton>}{asFormat("doubles") && <PrimaryButton tone="light" className="w-full" onClick={() => setFormat("doubles")}>Make it doubles</PrimaryButton>}</div>}</>;
  }
  function inLine(e: QueueEntry) {
    const held = e.status === "held", up = !held && ahead === 0, spot = line.filter((q) => q.status === "waiting" || q === e).indexOf(e) + 1;
    return <div className="pt-6 text-center">{held ? <h1><Big size={84} style={{ color: ACTION }}>Resting</Big></h1> : up ? <h1><Big size={48}>You're</Big><Big size={132} style={{ color: ACTION, lineHeight: 0.84 }}>Up next</Big></h1> : <h1 aria-label={`You're ${ordinal(spot)} in line`}><Big size={196} style={{ color: ACTION, lineHeight: 0.8 }}>{ordinal(spot)}</Big><Big size={44} className="mt-3">in line</Big></h1>}
      <p aria-live="polite" className="mt-3 text-[17px] font-semibold">{held ? "You keep your place, but nobody calls you until you're ready." : up ? "Stay close. You're in the next game." : ahead === null ? `Waiting for more players who want ${kindText(e).toLowerCase()}.` : `${count(ahead, "game")} before yours.`}</p>
      <div className="mt-6 flex items-center justify-center">{line.slice(Math.max(0, place - 4), place + 1).map((q, i) => <span key={q.id} style={{ marginLeft: i ? -8 : 0 }}><Face name={q.name} id={q.player_id} size={q === e ? 68 : 48} me={q === e} ring="#0e1a13" /></span>)}</div></div>;
  }
  function yourGame(g: QueueGame) {
    const own = sideOf(g, userId)!, partner = side(g, own).find((p) => p.player_id !== userId), called = g.status === "called";
    return <section aria-label="Your game" className="mt-5"><h1 role={called ? "status" : undefined}><Big size={34}>{called ? "It's your turn" : "You're playing"}</Big><Big size={92} style={{ color: ACTION }}>Court {g.court_no}</Big></h1>
      <p className="mt-3 text-[17px] font-semibold">{partner ? `You and ${firstName(partner.name)} against ` : "Against "}{listNames(side(g, own === "a" ? "b" : "a"))}</p><p className="mt-0.5 text-[15px]" style={{ color: INK_2 }}>{gameText(g, day.competitions)}</p>
      <div className="mt-4"><Court label="Your game" size={g.play_format === "doubles" ? 2 : 1} me={userId} a={side(g, "a")} b={side(g, "b")} /></div>
      <div className="mt-5 space-y-2">{called ? <><PrimaryButton disabled={busy} className={big} onClick={() => void act(() => startGame(sb, g.id))}>We're on court</PrimaryButton><div className="text-center"><TextButton disabled={busy} onClick={() => { if (window.confirm(skipText(g))) void act(() => callOffGame(sb, g.id)); }}>Skip my turn</TextButton></div></>
        : <ScoreForm key={g.id} game={g} mine={own} busy={busy} action="Send to the other side to confirm" onSave={(a, b) => void act(() => reportScore(sb, g.id, a, b), "Sent to the other side")} />}</div></section>;
  }

  function sheetView() {
    if (!sheet) return null;
    if (sheet.kind === "me") return <BottomSheet label="Get in line" onClose={close}>{(shut) => <div className="space-y-4 pb-2"><Big as="h2" size={36} style={{ color: INK }}>Which game do you want?</Big><CheckIn sb={sb} day={day} act={act} busy={busy} verb="Get in line" after={shut} /></div>}</BottomSheet>;
    if (sheet.kind === "entry") {
      const i = line.findIndex((q) => q.id === sheet.id), q = line[i];
      if (!q) return null;
      const f = firstName(q.name), to = (n: number) => void act(() => moveInQueue(sb, q.id, n)), first = i === 0, last = i === line.length - 1;
      return <BottomSheet label={q.name} onClose={close}>{(shut) => <div className="space-y-5 pb-2"><div className="flex items-center gap-4"><Face name={q.name} id={q.player_id} size={76} me={q.player_id === userId} /><div className="min-w-0"><Big as="h2" size={34} className="break-words" style={{ color: INK }}>{q.name}</Big><p aria-live="polite" className="text-[15px]" style={{ color: INK_2 }}>{ordinal(i + 1)} of {line.length} in line{q.status === "held" ? ", resting" : ""}</p></div></div>
        <div><p className={labelClass} style={labelStyle}>Game {f} wants</p><KindPicker track={q.track} format={q.play_format} busy={busy} onChange={(t, fm) => void act(() => setQueueKind(sb, q.id, t ?? q.track, fm))} /></div>
        <div><p className={labelClass} style={labelStyle}>Place in line</p><div className="grid grid-cols-2 gap-2"><SmallButton disabled={busy || first} onClick={() => to(1)}>To the front</SmallButton><SmallButton disabled={busy || last} onClick={() => to(line.length)}>To the end</SmallButton><SmallButton disabled={busy || first} onClick={() => to(i)}>Up one</SmallButton><SmallButton disabled={busy || last} onClick={() => to(i + 2)}>Down one</SmallButton></div></div>
        <PreferenceSwitch label="Resting" detail="Keeps their place, but they aren't picked for a game." checked={q.status === "held"} disabled={busy} onChange={() => void act(() => setQueueEntry(sb, q.id, q.status === "held" ? "waiting" : "held"))} />
        <TextButton danger disabled={busy} onClick={() => void act(() => setQueueEntry(sb, q.id, "left"), `${f} is out of the line`, async () => { await moveInQueue(sb, await addToQueue(sb, day.id, q.player_id, q.track, q.play_format), i + 1); }).then((ok) => { if (ok) shut(); })}>Take out of the line</TextButton><PrimaryButton className="w-full" onClick={shut}>Done</PrimaryButton></div>}</BottomSheet>;
    }
    if (sheet.kind === "next") {
      const all = next ? [...next.a, ...next.b] : [], out = all.find((p) => p.player_id === sheet.out);
      if (!next || !out) return null;
      // A line-up with its own format can take anyone who wants the same track.
      const format = drafted ? draft?.format : undefined;
      return <SwapSheet out={out} me={userId} busy={busy} onClose={close} trade={next.a.includes(out) ? next.b : next.a} empty="Nobody else in line wants this kind of game." bench={line.filter((q) => q.status === "waiting" && (format ? q.track === out.track : sameKind(q, out)) && !inNext.includes(q.player_id))}
        onPick={(p) => { setDraft(swapIn({ a: ids(next.a), b: ids(next.b), format }, out.player_id, p)); return true; }} />;
    }
    const g = games.find((x) => x.id === sheet.id);
    if (!g || g.status === "confirmed") return null;
    if (sheet.kind === "swap") {
      const out = g.players.find((p) => p.player_id === sheet.out);
      return out ? <SwapSheet out={out} me={userId} busy={busy} onClose={close} trade={g.players.filter((p) => p.side !== out.side)} empty={`Nobody in line wants a ${g.track} game right now.`} bench={line.filter((q) => q.track === g.track)}
        onPick={(p) => act(() => swapPlayer(sb, g.id, out.player_id, p), g.players.some((x) => x.player_id === p) ? "They traded sides" : `${firstName(nameOf(p))} is in for ${firstName(out.name)}`, () => swapPlayer(sb, g.id, p, out.player_id))} /> : null;
    }
    const two = twoMore(line, g.track), change = (f: GameFormat) => {
      const who = f === "doubles" ? two : [side(g, "a").at(-1)!, side(g, "b").at(-1)!];
      if (who) void act(() => setGameFormat(sb, g.id, f, ids(who)), f === "doubles" ? `Now doubles, with ${listNames(who)}` : `Now singles. ${listNames(who)} are first in line`, () => setGameFormat(sb, g.id, f === "doubles" ? "singles" : "doubles", ids(who)));
    };
    return <GameSheet key={g.id} sb={sb} game={g} kind={gameText(g, day.competitions)} busy={busy} act={act} userId={userId} onClose={close} onSwap={g.round_no ? undefined : (out) => setSheet({ kind: "swap", id: g.id, out })}>
      {!g.round_no && <div><div className="flex items-center justify-between gap-3"><b style={{ color: INK }}>Game</b><FormatSwitch value={g.play_format} busy={busy} can={(f) => f === "singles" || !!two} onChange={change} /></div>{g.play_format === "singles" && !two && <Quiet>Doubles needs 2 more people waiting for {g.track}.</Quiet>}</div>}
      {free.length > 0 && <div><p className={labelClass} style={labelStyle}>Move to another court</p><div className="flex flex-wrap gap-2">{free.map((n) => <SmallButton key={n} disabled={busy} onClick={() => { const was = g.court_no; void act(() => moveGame(sb, g.id, n), `Moved to court ${n}`, () => moveGame(sb, g.id, was)); }}>Court {n}</SmallButton>)}</div></div>}
    </GameSheet>;
  }
}

/** The line, reordered by dragging the handle. Arrow keys work on the handle, and tapping a row has buttons for the same moves. */
function Line({ line, inNext, me, busy, onMove, onOpen }: { line: readonly QueueEntry[]; inNext: readonly string[]; me: string; busy: boolean; onMove: (q: QueueEntry, from: number, to: number) => Promise<boolean>; onOpen: (id: string) => void }) {
  const [d, setD] = useState<{ i: number; dy: number; h: number; to: number; drop?: boolean } | null>(null), start = useRef<{ y: number; id: number } | null>(null);
  // Held still while someone drags and until the move is saved, so a refresh never pulls a row away.
  const [order, setOrder] = useState<readonly string[] | null>(null);
  const at = (id: string) => { const i = order?.indexOf(id) ?? 0; return i < 0 ? Infinity : i; };
  const items = order ? [...line].sort((x, y) => { const a = at(x.id), b = at(y.id); return a === b ? 0 : a - b; }) : line;
  const down = (ev: PointerEvent<HTMLButtonElement>, i: number) => { if (start.current || order || busy || !ev.isPrimary || ev.button) return; ev.currentTarget.setPointerCapture(ev.pointerId); start.current = { y: ev.clientY, id: ev.pointerId }; setOrder(line.map((q) => q.id)); setD({ i, dy: 0, to: i, h: ev.currentTarget.closest("li")!.offsetHeight }); };
  const drag = (ev: PointerEvent) => { if (!start.current || start.current.id !== ev.pointerId || !d) return; const raw = ev.clientY - start.current.y, lo = -d.i * d.h, hi = (items.length - 1 - d.i) * d.h, over = raw < lo ? raw - lo : raw > hi ? raw - hi : 0;
    const dy = raw - over + (over * d.h * 0.55) / (d.h + 0.55 * Math.abs(over)); setD({ ...d, dy, to: Math.max(0, Math.min(items.length - 1, Math.round(d.i + raw / d.h))) }); };
  const up = (ev: PointerEvent) => { if (!start.current || start.current.id !== ev.pointerId || !d) return; start.current = null; const from = d.i, to = ev.type === "pointercancel" ? from : d.to, q = items[from]; setD({ ...d, to, dy: (to - from) * d.h, drop: true });
    window.setTimeout(() => { setD(null); if (to === from || !q) return setOrder(null); const l = items.map((x) => x.id); l.splice(to, 0, l.splice(from, 1)[0]); setOrder(l); void onMove(q, from + 1, to + 1).finally(() => setOrder(null)); }, 170); };
  const keys = (ev: KeyboardEvent, i: number) => { if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return; ev.preventDefault(); const to = ev.key === "ArrowUp" ? i - 1 : i + 1; if (!busy && !order && to >= 0 && to < items.length) void onMove(items[i], i + 1, to + 1); };
  return <ol className="select-none">{items.map((q, i) => { const held = d?.i === i, shift = d && !held ? (d.i < i && i <= d.to ? -d.h : d.to <= i && i < d.i ? d.h : 0) : 0, place = held ? d!.to : i + (shift ? Math.sign(shift) : 0), up_ = inNext.includes(q.player_id);
    return <li key={q.id} className="flex min-h-[74px] items-center border-t" style={{ ...flatLine, position: "relative", zIndex: held ? 5 : undefined, transform: d ? `translateY(${held ? d.dy : shift}px)` : undefined, transition: d && (!held || d.drop) ? "transform 170ms cubic-bezier(.23,1,.32,1)" : undefined, ...(held && { background: SURFACE_2, borderColor: "transparent", borderRadius: 18, boxShadow: "0 10px 26px rgb(0 0 0/.35)" }) }}>
      <button type="button" aria-label={`Edit ${q.name}, ${ordinal(i + 1)} in line${up_ ? ", up next" : ""}`} onClick={() => onOpen(q.id)} className={`flex min-h-[72px] min-w-0 flex-1 items-center gap-3 text-left ${pressable}`}>
        <Place n={place + 1} up={up_} /><Face name={q.name} id={q.player_id} size={48} me={q.player_id === me} />
        <span className="min-w-0"><b className="block truncate text-[17px]" style={{ color: INK }}>{q.name}</b><span className="block text-[15px]" style={{ color: q.status === "held" ? INK_3 : INK_2 }}>{q.status === "held" ? "Resting" : kindText(q)}</span></span></button>
      <button type="button" aria-label={`Move ${q.name}. Use the up and down arrow keys, or drag`} onPointerDown={(ev) => down(ev, i)} onPointerMove={drag} onPointerUp={up} onPointerCancel={up} onKeyDown={(ev) => keys(ev, i)}
        className="grid h-12 w-12 shrink-0 cursor-grab touch-none place-items-center rounded-full active:cursor-grabbing" style={{ color: INK_2 }}><GripVertical size={22} aria-hidden="true" /></button></li>; })}</ol>;
}
