import { useCallback, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ChevronRight, MapPin, Pencil, Plus } from "lucide-react";
import {
  decideLevel, formatClubCode, getClub, handOverClub, leaveCommunity, listClubDays, listClubLevels, listClubMembers, listClubRequests, listEvents, renewCommunityCode, setClubMember,
  listClubLadder, listClubMatches, type Club, type ClubDay, type ClubMatch, type LadderPlace, type ClubMember, type ClubRequest, type EventCard, type LevelProgress,
} from "../../lib/api/community";
import { BUDDY_LEVELS, LEVEL_LABELS } from "../../lib/api/buddy";
import { firstName } from "../../lib/community/queue";
import { INK, INK_2, ON_STRONG, STRONG } from "../theme";
import { Chip, Notice, PreferenceSwitch, PrimaryButton, fieldStyle, labelClass, labelStyle, pressable } from "../shell/primitives";
import { FlatRow, flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { CompetitionRow } from "./CompetitionsSection";
import { ClubLadder } from "./LadderParts";
import { MatchInvite, MatchRow } from "./ClubMatchParts";
import { JoinButton } from "./JoinButton";
import { Face, Faces, LevelSteps, Panel, Wins } from "./courtUi";
import { Cover, GlassLink, Gone, Head, Loading, Outline, Page, Person, Photos, Poster, Privacy, field, people } from "./clubUi";
import { Big, onYellow } from "./scene";
import { Quiet, SmallButton, TextButton, count, dayLabel, useDo, useLive, type Do } from "./shared";

type Data = { club: Club; events: EventCard[]; members: ClubMember[]; levels: LevelProgress[]; ladder: LadderPlace[]; matches: ClubMatch[]; requests: ClubRequest[]; days: ClubDay[] };
const RANK = { creator: 0, admin: 1, member: 2 } as const;
const ROLE = { creator: "Creator", admin: "Admin", member: "" } as const;

/** One club: its events and members. Admins also edit it, answer requests, and set levels. */
export default function ClubPage({ sb, userId }: { sb: SupabaseClient; userId: string }) {
  const { clubId = "" } = useParams();
  const navigate = useNavigate();
  const get = useCallback(async (): Promise<Data> => {
    const club = await getClub(sb, clubId);
    const inside = !!club.mine && club.mine !== "requested", admin = club.mine === "creator" || club.mine === "admin";
    const [events, members, levels, days, requests, ladder, matches] = await Promise.all([inside || club.is_open ? listEvents(sb, clubId) : [], inside ? listClubMembers(sb, clubId) : [],
      inside ? listClubLevels(sb, clubId) : [], inside ? listClubDays(sb, clubId) : [], admin && club.requests ? listClubRequests(sb, clubId) : [], inside ? listClubLadder(sb, clubId) : [], inside ? listClubMatches(sb, clubId) : []]);
    return { club, events, members, levels, days, requests, ladder, matches };
  }, [sb, clubId]);
  const { data, error, load } = useLive(get);
  const { busy, act, toast } = useDo(load);
  const [who, setWho] = useState("");
  const [note, setNote] = useState("");

  if (!data) return error ? <Gone text={error} /> : <Loading />;
  const { club, events, levels, days, requests, ladder } = data, invites = data.matches.filter((m) => m.rival_answer === "waiting" && m.side === "b"), matches = data.matches.filter((m) => !invites.includes(m));
  const role = club.mine === "requested" ? null : club.mine, admin = role === "creator" || role === "admin";
  const roleOf = (m: ClubMember) => m.player_id === club.creator_id ? "creator" as const : m.role === "organizer" ? "admin" as const : "member" as const;
  const active = data.members.filter((m) => m.status === "active").sort((a, b) => RANK[roleOf(a)] - RANK[roleOf(b)]);
  const removed = data.members.filter((m) => m.status === "removed");
  const member = active.find((m) => m.player_id === who);
  const mine = levels.find((l) => l.player_id === userId);
  const toDecide = admin ? levels.filter((l) => l.suggested_level) : [];
  const robins = days.flatMap((d) => (d.competitions ?? []).filter((c) => c.kind === "round_robin" || c.kind === "ladder").map((c) => ({ ...c, starts_at: d.starts_at })));
  const past = days.filter((d) => d.status === "closed");
  const asFaces = active.map((m) => ({ player_id: m.player_id, name: m.display_name }));

  return <Photos sb={sb} ids={[...active.map((m) => m.player_id), ...requests.map((r) => r.player_id), ...events.flatMap((e) => e.faces.map((f) => f.player_id))]}><div>
    <Cover picture={club} height={420} back="#/players" to="Community" ball action={admin && <GlassLink href={`#/clubs/${club.id}/edit`} icon={Pencil}>Edit club</GlassLink>}>
      <Big as="h1" size={64} className="break-words">{club.name}</Big><p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-base font-semibold"><Privacy open={club.is_open} />{club.home_court && <span className="inline-flex items-center gap-1.5"><MapPin size={16} strokeWidth={2.4} aria-hidden="true" className="shrink-0" />{club.home_court}</span>}</p>
      <div className="mt-4 flex items-center gap-3"><Faces people={asFaces} size={38} total={club.members} /><span className="text-[15px] font-semibold">{count(club.members, "member")}</span></div></Cover>
    <Page>
      {error && <Notice tone="warn">Could not refresh. Showing the last update. {error}</Notice>}
      {!role && <section aria-label="Join this club" className="space-y-4">{club.mine === "requested" ? <><Big as="h2" size={30} style={{ color: INK }}>Your request is waiting</Big><Quiet>An admin has to accept you. You'll see the club's events once you're in.</Quiet></>
        : <><Quiet>{club.is_open ? "Anyone can join this club right away." : "This club is private. An admin has to accept you before you can see its events and members."} Members see your name, photo and level, never your videos, journal or goals.</Quiet>
          {!club.is_open && <label className="block"><span className={labelClass} style={labelStyle}>Note to the admins (optional)</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className={field} style={fieldStyle} /></label>}</>}
        <JoinButton sb={sb} c={club} act={act} busy={busy} wide note={note.trim()} /></section>}
      {admin && club.requests > 0 && <a href={`#/clubs/${club.id}/requests`} className={`flex min-h-[84px] items-center gap-4 rounded-[24px] p-4 ${pressable}`} style={onYellow}><Faces people={requests.map((r) => ({ player_id: r.player_id, name: r.display_name }))} size={48} max={3} ring="#febc17" /><span className="min-w-0 flex-1"><Big size={27} as="b">{count(club.requests, "person wants", "people want")} in</Big><span className="mt-1 block text-[15px] font-semibold">Accept or decline</span></span><ChevronRight size={24} strokeWidth={2.6} aria-hidden="true" /></a>}
      {invites.map((m) => <MatchInvite key={m.id} m={m} />)}
      {toDecide.length > 0 && <Levels sb={sb} club={club.id} list={toDecide} busy={busy} act={act} />}
      {club.about && <p className="whitespace-pre-line break-words text-[17px] leading-relaxed" style={{ color: INK }}>{club.about}</p>}
      {(role || club.is_open) && <section aria-label="Events"><Head>What's on</Head>{events.length ? <ul className="space-y-3">{events.map((e) => <li key={e.id}><Poster e={e} club={false} /></li>)}</ul> : <Quiet>{admin ? "Nothing planned yet. Add the first event." : "Nothing planned yet. Admins add the events."}</Quiet>}
        {admin && <div className="mt-3"><Outline href={`#/clubs/${club.id}/event`} icon={Plus}>Create an event</Outline></div>}</section>}
      {role && <section aria-label="Members"><Head note={String(active.length)}>Members</Head><ul className={people}>{active.map((m) => { const r = roleOf(m), me = m.player_id === userId;
        return <Person key={m.player_id} id={m.player_id} name={m.display_name} me={me} strong={r !== "member"} note={ROLE[r] || LEVEL_LABELS[m.level]} onClick={admin ? () => setWho(m.player_id) : undefined} label={`Manage ${m.display_name}`} />; })}</ul>
        {admin && <p className="mt-4 text-[15px]" style={{ color: INK_2 }}>Tap a member to manage them.</p>}
        {removed.length > 0 && <ul className="mt-4">{removed.map((m) => <li key={m.player_id} className={flatRow} style={flatLine}><span className="flex min-w-0 items-center gap-3"><Face name={m.display_name} id={m.player_id} /><span className="min-w-0"><b className="block truncate text-base" style={{ color: INK_2 }}>{m.display_name}</b><span className="block text-[15px]" style={{ color: INK_2 }}>Removed</span></span></span>
          <SmallButton disabled={busy} label={`Let ${m.display_name} back in`} onClick={() => void act(() => setClubMember(sb, club.id, m.player_id, { status: "active" }), `${firstName(m.display_name)} is back in`)}>Let back in</SmallButton></li>)}</ul>}</section>}
      {role && club.level && <section aria-label="Your level"><Head>Your level here</Head><Panel className="space-y-4">
        <LevelSteps level={club.level} />
        {mine ? <div className="space-y-2 border-t pt-4" style={flatLine}><div className="flex items-center justify-between gap-3"><b className="text-base" style={{ color: INK }}>Leveling games</b><Wins games={mine.games} won={mine.won} /></div>
          <Quiet>{mine.suggested_level ? "An admin decides if your level changes." : `${count(5 - mine.games, "more game")} until your level review.`}</Quiet></div> : <Quiet>Club admins set it. It's used to suggest even games.</Quiet>}
      </Panel></section>}
      <ClubLadder rows={ladder} userId={userId} />
      {matches.length > 0 && <section aria-label="Club matches"><Head>Club matches</Head><div className="space-y-3">{matches.map((m) => <MatchRow key={m.id} m={m} />)}</div></section>}
      {robins.length > 0 && <section aria-label="Competitions"><Head>Competitions</Head><div className="space-y-3">{robins.map((c) => <CompetitionRow key={c.id} competition={c} when={dayLabel(c.starts_at)} />)}</div></section>}
      {past.length > 0 && <section aria-label="Finished events"><Head>Last 14 days</Head>{past.map((d) => <FlatRow key={d.id} title={dayLabel(d.starts_at)} detail={d.my_games ? `You played ${count(d.my_games, "game")}` : "Finished"} href={`#/play/${d.id}`} />)}</section>}
      {admin && club.join_code && <Panel label="Club code"><h2 className="text-lg font-extrabold" style={{ color: INK }}>Club code</h2>
        <Big size={44} className="my-2 tracking-[0.04em]!" style={{ color: INK }}>{formatClubCode(club.join_code)}</Big>
        <Quiet>{club.is_open ? "People can type it in Find a club to get here, then join." : "It only helps people find this club. You still accept each person."}</Quiet>
        <TextButton disabled={busy} onClick={() => { if (window.confirm("Make a new code? The old one stops working. Members stay.")) void act(() => renewCommunityCode(sb, club.id), "New code made"); }}>Make a new code</TextButton></Panel>}
      {role && (role !== "creator" || active.length === 1) ? <TextButton danger disabled={busy} onClick={() => {
        if (window.confirm(active.length === 1 ? `You are the last member. Leaving deletes ${club.name}. Games in your Sessions stay.` : `Leave ${club.name}? ${club.is_open ? "You can join again at any time." : "To come back, you'll need to be accepted again."}`)) void act(async () => { await leaveCommunity(sb, club.id); navigate("/players"); });
      }}>Leave this club</TextButton> : role && <p className="text-[15px]" style={{ color: INK_2 }}>To leave, hand the club to an admin first: tap an admin above.</p>}</Page>
    {member && <MemberSheet sb={sb} club={club} m={member} role={roleOf(member)} self={member.player_id === userId} busy={busy} act={act} onClose={() => setWho("")} />}{toast}</div></Photos>;
}

/** What an admin can change about a member. Only the creator picks admins and hands the club over. */
function MemberSheet({ sb, club, m, role, self, busy, act, onClose }: { sb: SupabaseClient; club: Club; m: ClubMember; role: keyof typeof ROLE; self: boolean; busy: boolean; act: Do; onClose: () => void }) {
  const boss = club.mine === "creator", f = firstName(m.display_name);
  return <BottomSheet label={m.display_name} onClose={onClose}>{(close) => <div className="space-y-4 pb-2"><div className="flex items-center gap-4"><Face name={m.display_name} id={m.player_id} size={76} me={self} /><div className="min-w-0"><Big as="h2" size={34} className="break-words" style={{ color: INK }}>{m.display_name}</Big><p className="mt-1 text-[15px]" style={{ color: INK_2 }}>{ROLE[role] || "Member"}</p></div></div>
    <div><p className={labelClass} style={labelStyle}>Level in this club</p><div className="flex flex-wrap gap-2">{BUDDY_LEVELS.map((l) => <Chip key={l} disabled={busy} selected={m.level === l} onClick={() => void act(() => setClubMember(sb, club.id, m.player_id, { level: l }))}>{LEVEL_LABELS[l]}</Chip>)}</div>
      <p className="mt-2 text-sm" style={{ color: INK_2 }}>Used to suggest even games. It does not change their profile.</p></div>
    {!self && role !== "creator" && (boss ? <PreferenceSwitch label="Admin" detail="Can edit the club, accept members and create events." checked={role === "admin"} disabled={busy} onChange={() => void act(() => setClubMember(sb, club.id, m.player_id, { role: role === "admin" ? "member" : "organizer" }))} /> : <Quiet>Only the club creator can change who is an admin.</Quiet>)}
    {boss && role === "admin" && <TextButton disabled={busy} onClick={() => { if (window.confirm(`Hand the club to ${m.display_name}? They become the creator and you become an admin. Only they can undo this.`)) void act(() => handOverClub(sb, club.id, m.player_id), `${f} is the creator now`).then((ok) => { if (ok) close(); }); }}>Hand over the club</TextButton>}
    {!self && (role === "member" || (boss && role === "admin")) && <div><TextButton danger disabled={busy} onClick={() => { if (window.confirm(`Remove ${m.display_name} from the club? They also leave its coming events.`)) void act(() => setClubMember(sb, club.id, m.player_id, { status: "removed" }), `${f} removed`).then((ok) => { if (ok) close(); }); }}>Remove from the club</TextButton></div>}
    <PrimaryButton className="w-full" onClick={close}>Done</PrimaryButton></div>}</BottomSheet>;
}

function Levels({ sb, club, list, busy, act }: { sb: SupabaseClient; club: string; list: LevelProgress[]; busy: boolean; act: Do }) {
  return <section aria-label="Levels to decide" className="space-y-3"><Head note={String(list.length)}>Levels to decide</Head>
    {list.map((l) => { const to = l.suggested_level!, up = BUDDY_LEVELS.indexOf(to) > BUDDY_LEVELS.indexOf(l.level), decide = (yes: boolean) => void act(() => decideLevel(sb, club, l.player_id, yes), `${firstName(l.display_name)} ${yes ? `moved to ${LEVEL_LABELS[to]}` : `stays at ${LEVEL_LABELS[l.level]}`}`);
      return <Panel key={l.player_id} className="space-y-4">
        <div className="flex items-center gap-3"><Face name={l.display_name} id={l.player_id} size={52} /><div className="min-w-0"><b className="block text-lg leading-tight" style={{ color: INK }}>{l.display_name}</b><span className="text-[15px]" style={{ color: INK_2 }}>Won {l.won} of the last 5</span></div></div>
        <Wins games={l.games} won={l.won} /><LevelSteps level={l.level} to={to} />
        <div className="space-y-2"><PrimaryButton disabled={busy} className="w-full" style={{ background: STRONG, color: ON_STRONG, borderColor: STRONG }} aria-label={`Move ${l.display_name} to ${LEVEL_LABELS[to]}`} onClick={() => decide(true)}>Move {up ? "up" : "down"} to {LEVEL_LABELS[to]}</PrimaryButton>
          <PrimaryButton tone="light" disabled={busy} className="w-full" aria-label={`Keep ${l.display_name} at ${LEVEL_LABELS[l.level]}`} onClick={() => decide(false)}>Keep at {LEVEL_LABELS[l.level]}</PrimaryButton></div>
      </Panel>; })}
    <p className="text-sm" style={{ color: INK_2 }}>Beating a lower level or losing to a higher one doesn't count.</p></section>;
}
