import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CalendarDays, Check, ChevronRight, Link2, MapPin, Pencil, UserPlus } from "lucide-react";
import { getPlayDay, goToEvent, inviteToEvent, leaveEvent, listClubMembers, previewEvent, setEventLink, setPlayDay, type ClubMember, type EventPerson, type EventPreview, type PlayDay } from "../../lib/api/community";
import { LEVEL_LABELS } from "../../lib/api/buddy";
import { firstName, ordinal, sideOf } from "../../lib/community/queue";
import { ACCENT_INK, INK, INK_2, SURFACE_2 } from "../theme";
import { Notice, PreferenceSwitch, PrimaryButton, pressable } from "../shell/primitives";
import { BottomSheet } from "../shell/BottomSheet";
import { CompetitionRow, CompetitionsSection } from "./CompetitionsSection";
import { LinkButton, Quiet, TextButton, count, useCourtAlert, useDo, useLive, type Do } from "./shared";
import { Cover, GlassLink, Gone, Head, Loading, Page, Person, Photos, eventName, hourOf, listNames, outline, outlineStyle, people as grid, whenText } from "./clubUi";
import { CheckIn, Finished, PeopleSheet, Ticket } from "./eventParts";
import { Big, onYellow } from "./scene";
import { Face, Faces, OpenSpot } from "./courtUi";

const T = ({ children }: { children: ReactNode }) => <Big as="h2" size={38}>{children}</Big>;
const P = ({ children }: { children: ReactNode }) => <p className="text-[15px] font-medium leading-relaxed">{children}</p>;
const darkClass = `flex min-h-[54px] w-full items-center justify-center rounded-full text-[17px] font-extrabold ${pressable}`, darkStyle = { background: "#16271e", color: "#fff" };
const Dark = ({ children, busy, onClick }: { children: ReactNode; busy: boolean; onClick: () => void }) => <button type="button" disabled={busy} onClick={onClick} className={darkClass} style={darkStyle}>{children}</button>;
const Under = ({ children, busy, onClick }: { children: ReactNode; busy: boolean; onClick: () => void }) => <button type="button" disabled={busy} onClick={onClick} className={`min-h-[44px] text-[15px] font-bold underline underline-offset-4 ${pressable}`}>{children}</button>;

type Seen = { day: PlayDay; preview?: undefined } | { day?: undefined; preview: EventPreview };

/** One event: who is coming, your place in it, and what you can do next. */
export default function EventPage({ sb, userId }: { sb: SupabaseClient; userId: string }) {
  const { dayId = "" } = useParams();
  const code = useSearchParams()[0].get("guest");
  const get = useCallback(async (): Promise<Seen> => {
    try { return { day: await getPlayDay(sb, dayId) }; }
    // Not in the club and not a guest yet: a shorter view, when the link or an open club allows it.
    catch (e) { try { return { preview: await previewEvent(sb, dayId, code) }; } catch { throw e; } }
  }, [sb, dayId, code]);
  const { data, error, load } = useLive(get);
  const { busy, act, say, toast } = useDo(load);
  const day = data?.day;
  useCourtAlert(!!day?.games.some((g) => g.status === "called" && sideOf(g, userId)));
  if (!data) return error ? <Gone text={error} /> : <Loading />;

  const come = () => { let got = ""; void act(async () => { got = await goToEvent(sb, dayId, code); }).then((ok) => { if (ok) say(got === "asked" ? "Request sent" : got === "waitlist" ? "You're on the waitlist" : "You're going"); }); };
  if (!day) return <Photos sb={sb} ids={[]}><Preview e={data.preview!} busy={busy} onCome={come} onCancel={() => void act(() => leaveEvent(sb, dayId), "Request cancelled")} />{toast}</Photos>;
  return <Photos sb={sb} ids={[...day.people.map((p) => p.player_id), ...day.queuemasters.map((p) => p.player_id), ...day.games.flatMap((g) => g.players.map((p) => p.player_id))]}>
    <Event sb={sb} day={day} userId={userId} error={error} busy={busy} act={act} say={say} onCome={come} />{toast}</Photos>;
}

function EventCover({ e, back, to, action }: { e: EventPreview | PlayDay; back: string; to: string; action?: ReactNode }) {
  return <Cover picture={e} hour={hourOf(e.starts_at)} height={440} back={back} to={to} ball action={action}>
    <Big as="h1" size={72} className="break-words">{eventName(e)}</Big><div className="mt-4 space-y-1.5 text-base font-semibold"><p className="flex items-center gap-2.5"><CalendarDays size={18} strokeWidth={2.4} aria-hidden="true" className="shrink-0" />{whenText(e)}</p>{e.place && <p className="flex items-center gap-2.5"><MapPin size={18} strokeWidth={2.4} aria-hidden="true" className="shrink-0" />{e.place}</p>}</div></Cover>;
}

/** For people who are not in the club: come as a guest, or join the club first. */
function Preview({ e, busy, onCome, onCancel }: { e: EventPreview; busy: boolean; onCome: () => void; onCancel: () => void }) {
  const club = <a href={`#/clubs/${e.community_id}`} className={darkClass} style={darkStyle}>See {e.club}</a>;
  return <div><EventCover e={e} back={`#/clubs/${e.community_id}`} to={e.club} /><Page>
    {e.status === "closed" ? <Ticket stub={<T>This event is finished</T>}>{club}</Ticket>
      : e.my_status === "asked" ? <Ticket stub={<><T>Waiting for an answer</T><P>An admin of {e.club} has to accept you for this event.</P></>}><Under busy={busy} onClick={onCancel}>Cancel request</Under></Ticket>
      : e.my_status === "declined" ? <Ticket stub={<><T>Your request was declined</T><P>Ask an admin of {e.club} if you think that's a mistake.</P></>}>{club}</Ticket>
      : e.link_ok ? <Ticket stub={<><T>Come as a guest</T><P>{e.is_open ? "You can join this event without joining the club." : "This club is private, so an admin accepts guests first. You don't have to join the club."}</P></>}>
        <Dark busy={busy} onClick={onCome}>{!e.is_open ? "Ask to come" : e.player_limit && e.going >= e.player_limit ? "Join the waitlist" : "I'm going"}</Dark></Ticket>
      : <Ticket stub={<><T>Want to come?</T><P>Join the club first, or ask an admin for the event's guest link.</P></>}>{club}</Ticket>}
    <p className="text-[17px] font-semibold" style={{ color: INK }}>{count(e.going, "person is", "people are")} going{e.player_limit ? `, out of ${e.player_limit}` : ""}.</p>
    <Quiet>People at the event see your name, photo and level, never your videos, journal or goals.</Quiet></Page></div>;
}

function Event({ sb, day, userId, error, busy, act, say, onCome }: { sb: SupabaseClient; day: PlayDay; userId: string; error: string; busy: boolean; act: Do; say: (t: string) => void; onCome: () => void }) {
  const [invite, setInvite] = useState(false), [who, setWho] = useState("");
  const of = (s: EventPerson["status"]) => day.people.filter((p) => p.status === s);
  const going = of("going"), waitlist = of("waitlist"), invited = of("invited"), asked = of("asked");
  const me = day.people.find((p) => p.player_id === userId), admin = day.is_organizer, run = day.can_run, queue = `#/play/${day.id}/queue`;
  const full = !!day.player_limit && going.length >= day.player_limit, open = day.player_limit ? Math.max(0, day.player_limit - going.length) : 0;
  const mine = day.games.filter((g) => sideOf(g, userId)), live = mine.find((g) => g.status === "called" || g.status === "playing"), toConfirm = mine.some((g) => g.status === "reported" && g.reported_side !== sideOf(g, userId));
  const place = day.queue.findIndex((q) => q.player_id === userId), robins = day.competitions.filter((c) => c.kind === "round_robin"), inside = robins.find((c) => c.status === "live" && c.joined);
  const person = day.people.find((p) => p.player_id === who);

  // The ticket says where you stand. Top: your place. Below the tear: what you can do.
  const ticket = (): [ReactNode, ReactNode?] => {
    const see = (text: string) => <a href={queue} className={darkClass} style={darkStyle}>{text}</a>;
    if (toConfirm) return [<T>Is the score right?</T>, see("Check the score")];
    if (live) return [<T>{live.status === "called" ? `Go to court ${live.court_no}` : `You're on court ${live.court_no}`}</T>, see("See your game")];
    if (day.status === "closed") return [<T>This event is finished</T>, day.games.length ? see("See the games") : undefined];
    if (day.my_status === "waitlist") return [<><T>{ordinal(waitlist.findIndex((p) => p.player_id === userId) + 1)} on the waitlist</T><P>You move up automatically when someone cancels.</P></>, <Under busy={busy} onClick={() => { if (window.confirm("Leave the waitlist? You lose your place.")) void act(() => leaveEvent(sb, day.id), "You left the waitlist"); }}>Leave the waitlist</Under>];
    if (day.my_status !== "going") return [<T>{full ? "This event is full" : day.my_status === "invited" ? "You're invited" : "Are you going?"}</T>, <Dark busy={busy} onClick={onCome}>{full ? "Join the waitlist" : "I'm going"}</Dark>];
    const out = <Under busy={busy} onClick={() => void act(() => leaveEvent(sb, day.id), "You're no longer going", full ? undefined : () => goToEvent(sb, day.id))}>I can't make it</Under>;
    if (day.status === "planned") return [<><T>You're going</T><P>Check-in opens on the day.</P></>, out];
    if (inside) return [<><T>You're in {inside.name}</T><P>Your games come from its schedule, so you don't need the queue.</P></>, <a href={`#/competition/${inside.id}`} className={darkClass} style={darkStyle}>See your next game</a>];
    if (place >= 0) return [<T>{day.queue[place].status === "held" ? "You're resting" : `You're ${ordinal(place + 1)} in line`}</T>, see("See the queue")];
    return [<><T>{me?.checked_in ? "Play again?" : "You're here? Check in"}</T><P>{run ? "You can play and still run the queue. Pick the game you want." : "Pick the game you want."}</P></>, <div className="space-y-2"><CheckIn sb={sb} day={day} act={act} busy={busy} verb={me?.checked_in ? "Get back in line" : "Check in"} />{!me?.checked_in && <div className="text-center">{out}</div>}</div>];
  };
  const [stub, rest] = ticket();
  const about = (p: EventPerson) => p.guest ? "Guest" : LEVEL_LABELS[p.level];
  const faces = (ps: readonly EventPerson[], note: (p: EventPerson, i: number) => string, extra = 0) => <ul className={grid}>{ps.map((p, i) => <Person key={p.player_id} id={p.player_id} name={p.name} me={p.player_id === userId} ok={p.checked_in} note={note(p, i)} onClick={admin && day.status !== "closed" && p.player_id !== userId ? () => setWho(p.player_id) : undefined} label={`${p.name}${p.checked_in ? ", checked in" : ""}. Manage`} />)}
    {Array.from({ length: Math.min(extra, 8) }, (_, i) => <li key={i} aria-hidden="true" className="grid content-start justify-items-center"><OpenSpot size={64} /><span className="mt-2.5 text-[15px] leading-tight" style={{ color: INK_2 }}>Open</span></li>)}</ul>;

  return <div><EventCover e={day} back={day.is_member ? `#/clubs/${day.community_id}` : "#/players"} to={day.is_member ? day.club : "Community"} action={admin && day.status !== "closed" && <GlassLink href={`#/play/${day.id}/edit`} icon={Pencil}>Edit event</GlassLink>} />
    <Page>
      {error && <Notice tone="warn">Could not refresh. Showing the last update. {error}</Notice>}
      {run && day.status === "open" && <LinkButton href={queue}>Run the queue</LinkButton>}
      {run && day.status === "planned" && <PrimaryButton className="w-full" disabled={busy} onClick={() => void act(() => setPlayDay(sb, day.id, { status: "open" }), "Check-in is open")}>Open check-in</PrimaryButton>}
      <Ticket stub={stub}>{rest}</Ticket>
      {asked.length > 0 && day.status !== "closed" && <a href={`#/clubs/${day.community_id}/requests`} className={`flex min-h-[76px] items-center gap-4 rounded-[24px] p-4 ${pressable}`} style={onYellow}><Faces people={asked} size={44} max={3} ring="#febc17" /><Big size={26} as="b" className="flex-1">{count(asked.length, "guest wants", "guests want")} to come</Big><ChevronRight size={24} strokeWidth={2.6} aria-hidden="true" /></a>}
      {!run && day.status === "open" && place < 0 && !live && <a href={queue} className={outline} style={outlineStyle}>See the queue</a>}
      {(going.length > 0 || day.status !== "closed") && <section aria-label="Going"><Head note={day.player_limit ? `${going.length} of ${day.player_limit}` : String(going.length)}>Who's in</Head>{!going.length && !open && <Quiet>Nobody yet. Be the first.</Quiet>}{faces(going, about, day.status === "closed" ? 0 : open)}{open > 8 && day.status !== "closed" && <p className="mt-4 text-[15px]" style={{ color: INK_2 }}>{open} spots open in all.</p>}
        {(going.some((p) => p.checked_in) || (admin && day.status !== "closed" && day.people.length > 1)) && <p className="mt-5 flex items-center gap-2 text-[15px]" style={{ color: INK_2 }}>{going.some((p) => p.checked_in) && <><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full" style={{ background: "var(--pp-green-fill)", color: "var(--pp-on-green)" }}><Check size={14} strokeWidth={3.5} aria-hidden="true" /></span>Checked in.</>}{admin && day.status !== "closed" && <span>Tap a person to manage them.</span>}</p>}
        {admin && day.status !== "closed" && <button type="button" onClick={() => setInvite(true)} className={`mt-5 ${outline}`} style={outlineStyle}><UserPlus size={20} strokeWidth={2.4} aria-hidden="true" />Invite people</button>}</section>}
      {waitlist.length > 0 && <section aria-label="Waitlist"><Head note={String(waitlist.length)}>Waitlist</Head>{faces(waitlist, (_, i) => `${ordinal(i + 1)} up`)}</section>}
      {invited.length > 0 && day.status !== "closed" && <section aria-label="Invited"><Head note={String(invited.length)}>Invited</Head>{faces(invited, () => "No answer")}</section>}
      <Finished title="Your games" games={mine.filter((g) => g.status === "confirmed")} userId={userId} />
      {day.is_member && (run && day.status !== "closed" ? <>{robins.some((c) => c.status === "live") && <section aria-label="Round robin now"><Head>Round robin now</Head><div className="space-y-3">{robins.filter((c) => c.status === "live").map((c) => <CompetitionRow key={c.id} competition={c} />)}</div></section>}<CompetitionsSection sb={sb} day={day} busy={busy} act={act} /></>
        : robins.some((c) => c !== inside) && <section aria-label="Round robins"><Head>Round robins</Head><div className="space-y-3">{robins.filter((c) => c !== inside).map((c) => <CompetitionRow key={c.id} competition={c} />)}</div></section>)}
      <section aria-label="Queuemasters"><Head>Queuemasters</Head>{day.queuemasters.length ? <ul className="flex flex-wrap gap-x-6 gap-y-3">{day.queuemasters.map((p) => <li key={p.player_id} className="flex items-center gap-3 text-[17px] font-bold" style={{ color: INK }}><Face name={p.name} id={p.player_id} size={52} me={p.player_id === userId} />{p.player_id === userId ? "You" : p.name}</li>)}</ul> : <Quiet>None yet, so the admins run the queue.</Quiet>}
        {day.status !== "closed" && admin && (day.can_pick ? <a href={`#/play/${day.id}/edit`} className={`mt-2 inline-flex min-h-[44px] items-center text-[15px] font-bold ${pressable}`} style={{ color: ACCENT_INK }}>Change queuemasters</a> : day.picker && <p className="mt-3 text-[15px]" style={{ color: INK_2 }}>Only {firstName(day.picker)} can pick them for this event.</p>)}</section>
      {run && day.status === "open" && <EndEvent sb={sb} day={day} busy={busy} act={act} />}</Page>
    {person && <BottomSheet label={person.name} onClose={() => setWho("")}>{(close) => <div className="space-y-5 pb-2"><div className="flex items-center gap-4"><Face name={person.name} id={person.player_id} size={76} /><div className="min-w-0"><Big as="h2" size={34} className="break-words" style={{ color: INK }}>{person.name}</Big><p className="mt-1 text-[15px]" style={{ color: INK_2 }}>{about(person)}{person.checked_in ? ", checked in" : person.status === "invited" ? ", invited" : person.status === "waitlist" ? ", on the waitlist" : ""}</p></div></div>
      <TextButton danger disabled={busy} label={`Remove ${person.name} from the event`} onClick={() => { if (window.confirm(`Remove ${person.name} from this event?`)) void act(() => leaveEvent(sb, day.id, person.player_id), `${firstName(person.name)} removed`).then((ok) => { if (ok) close(); }); }}>{person.status === "invited" ? "Take back the invite" : "Remove from this event"}</TextButton><PrimaryButton className="w-full" onClick={close}>Done</PrimaryButton></div>}</BottomSheet>}
    {invite && <InviteSheet sb={sb} day={day} me={userId} busy={busy} act={act} say={say} onClose={() => setInvite(false)} />}</div>;
}

export const EndEvent = ({ sb, day, busy, act }: { sb: SupabaseClient; day: PlayDay; busy: boolean; act: Do }) => <TextButton danger disabled={busy} onClick={() => { if (window.confirm("End this event? The line is cleared. Games on court can still finish.")) void act(() => setPlayDay(sb, day.id, { status: "closed" }), "The event is finished"); }}>End the event</TextButton>;

/** Members get an invite inside PicklePro. The guest link is for everyone else. */
function InviteSheet({ sb, day, me, busy, act, say, onClose }: { sb: SupabaseClient; day: PlayDay; me: string; busy: boolean; act: Do; say: (t: string) => void; onClose: () => void }) {
  const [members, setMembers] = useState<ClubMember[] | null>(null);
  useEffect(() => { let on = true; listClubMembers(sb, day.community_id).then((m) => { if (on) setMembers(m.filter((x) => x.status === "active")); }).catch(() => { if (on) setMembers([]); }); return () => { on = false; }; }, [sb, day.community_id]);
  async function copy() {
    const url = `${location.origin}${location.pathname}#/play/${day.id}?guest=${day.guest_code}`;
    try { await navigator.clipboard.writeText(url); say("Guest link copied"); } catch { window.prompt("Copy this link", url); }
  }
  if (!members) return null;
  return <PeopleSheet title="Invite people" verb="Invite" me={me} onClose={onClose} people={members.filter((m) => !day.people.some((p) => p.player_id === m.player_id)).map((m) => ({ player_id: m.player_id, name: m.display_name, level: m.level }))}
    onPick={(ps) => void act(() => inviteToEvent(sb, day.id, ps.map((p) => p.player_id)), `${ps.length > 3 ? count(ps.length, "person", "people") : listNames(ps)} invited`)}
    top={<div className="rounded-[20px] px-4 pb-3" style={{ background: SURFACE_2 }}><PreferenceSwitch label="Guest link" detail={day.is_open ? "Lets people outside the club join this event." : "Lets people outside the club ask to come. You accept them."} checked={!!day.guest_code} disabled={busy} onChange={() => { if (!day.guest_code || window.confirm("Turn off the guest link? The one you shared stops working.")) void act(() => setEventLink(sb, day.id, !day.guest_code)); }} />
      {day.guest_code && <button type="button" onClick={() => void copy()} className={`inline-flex min-h-[44px] items-center gap-2 text-[15px] font-bold ${pressable}`} style={{ color: ACCENT_INK }}><Link2 size={18} aria-hidden="true" />Copy guest link</button>}</div>} />;
}
