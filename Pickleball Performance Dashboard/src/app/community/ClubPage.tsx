import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  communityErrorText, createPlayDay, decideLevel, formatClubCode, leaveCommunity, listClubLevels, listClubMembers, listMyCommunities, renewCommunityCode, setClubMember,
  type Club, type ClubMember, type LevelProgress,
} from "../../lib/api/community";
import { BUDDY_LEVELS, LEVEL_LABELS, isoDate } from "../../lib/api/buddy";
import { ChevronRight } from "lucide-react";
import { ACCENT_INK, INK, INK_2, INK_3, ON_STRONG, STRONG } from "../theme";
import { Chip, Notice, PrimaryButton, fieldStyle, labelClass, labelStyle, pressable } from "../shell/primitives";
import { FlatRow, FlatTitle, Statement, flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { CompetitionRow } from "./CompetitionsSection";
import { Face, LevelSteps, Panel, Wins } from "./courtUi";
import { BackLink, LinkButton, Quiet, SmallButton, Stepper, TextButton, count, dayLabel, useAct } from "./shared";

const DAY_STATUS = { open: "Check-in is open", planned: "Not open yet", closed: "Finished" } as const;

/** One club: its play days and members. Organizers also add play days, set levels and share the join code. */
export default function ClubPage({ sb, userId }: { sb: SupabaseClient; userId: string }) {
  const { clubId = "" } = useParams();
  const navigate = useNavigate();
  const [club, setClub] = useState<Club | null | undefined>(undefined);
  const [members, setMembers] = useState<ClubMember[]>([]);
  const [levels, setLevels] = useState<LevelProgress[]>([]);
  const [problem, setProblem] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const load = useCallback(async () => {
    try {
      const mine = (await listMyCommunities(sb))?.find((c) => c.id === clubId) ?? null;
      const [people, progress] = mine ? await Promise.all([listClubMembers(sb, clubId), listClubLevels(sb, clubId)]) : [[], []];
      setMembers(people); setLevels(progress);
      setClub(mine);
      setProblem("");
    } catch (e) { setProblem(communityErrorText(e instanceof Error ? e.message : String(e))); }
  }, [sb, clubId]);
  useEffect(() => { void load(); }, [load]);
  const { busy, error, act } = useAct(load);

  if (problem && !club) return <><BackLink href="#/players">Community</BackLink><Notice tone="warn">{problem}</Notice></>;
  if (club === undefined) return <p className="text-sm" style={{ color: INK_2 }}>Loading…</p>;
  if (!club) return <><BackLink href="#/players">Community</BackLink><Notice tone="warn">You are not in this club.</Notice></>;
  const organizer = club.role === "organizer";
  const active = members.filter((m) => m.status === "active");
  const removed = members.filter((m) => m.status === "removed");
  const member = members.find((m) => m.player_id === picked);
  const mine = levels.find((l) => l.player_id === userId);
  const toDecide = organizer ? levels.filter((l) => l.suggested_level) : [];
  const upcoming = club.days.filter((d) => d.status !== "closed");
  const robins = club.days.flatMap((d) => (d.competitions ?? []).filter((c) => c.kind === "round_robin").map((c) => ({ ...c, starts_at: d.starts_at })));
  const past = club.days.filter((d) => d.status === "closed");

  return <div className="space-y-7">
    <div>
      <BackLink href="#/players">Community</BackLink>
      <Statement as="h1">{club.name}</Statement>
      <p className="mt-2 text-base" style={{ color: INK_2 }}>{[club.home_court, count(club.members, "member")].filter(Boolean).join(" · ")}</p>
    </div>
    {error && <Notice tone="error">{error}</Notice>}

    {toDecide.length > 0 && <section aria-label="Levels to decide" className="space-y-3">
      <FlatTitle note={String(toDecide.length)}>Levels to decide</FlatTitle>
      {toDecide.map((l) => { const to = l.suggested_level!, up = BUDDY_LEVELS.indexOf(to) > BUDDY_LEVELS.indexOf(l.level); return <Panel key={l.player_id} className="space-y-4">
        <div className="flex items-center gap-3"><Face name={l.display_name} size={48} /><div className="min-w-0"><b className="block text-lg leading-tight" style={{ color: INK }}>{l.display_name}</b><span className="text-[15px]" style={{ color: INK_2 }}>Won {l.won} of the last 5</span></div></div>
        <Wins games={l.games} won={l.won} />
        <LevelSteps level={l.level} to={to} />
        <div className="space-y-2"><PrimaryButton disabled={busy} className="w-full" style={{ background: STRONG, color: ON_STRONG, borderColor: STRONG }} aria-label={`Move ${l.display_name} to ${LEVEL_LABELS[to]}`} onClick={() => void act(() => decideLevel(sb, club.id, l.player_id, true))}>Move {up ? "up" : "down"} to {LEVEL_LABELS[to]}</PrimaryButton>
          <PrimaryButton tone="light" disabled={busy} className="w-full" aria-label={`Keep ${l.display_name} at ${LEVEL_LABELS[l.level]}`} onClick={() => void act(() => decideLevel(sb, club.id, l.player_id, false))}>Keep at {LEVEL_LABELS[l.level]}</PrimaryButton></div>
      </Panel>; })}
      <p className="text-sm" style={{ color: INK_2 }}>Beating a lower level or losing to a higher one doesn't count.</p>
    </section>}

    <section aria-label="Play days" className="space-y-3">
      <FlatTitle>{upcoming.length ? "Next play day" : "Play days"}</FlatTitle>
      {upcoming.slice(0, 1).map((d) => <Panel key={d.id} className="space-y-4">
        <div><p className="flex items-center gap-2 text-[15px] font-bold" style={{ color: d.status === "open" ? ACCENT_INK : INK_2 }}>{d.status === "open" && <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: "var(--pp-green)" }} />}{DAY_STATUS[d.status]}</p>
          <p className="mt-1 text-2xl font-extrabold leading-tight tracking-[-0.02em]" style={{ color: INK }}>{dayLabel(d.starts_at)}</p>
          <Quiet>{[count(d.court_count, "court"), d.status === "open" && `${d.checked_in} checked in`].filter(Boolean).join(" · ")}</Quiet></div>
        <LinkButton href={`#/play/${d.id}`}>{d.my_status === "called" ? "Go to your court" : d.status === "open" ? (organizer || d.is_queuemaster ? "Run the day" : d.my_status ? "See your place" : "Check in") : "Open the play day"}</LinkButton></Panel>)}
      {upcoming.slice(1).map((d) => <FlatRow key={d.id} title={dayLabel(d.starts_at)} detail={`${DAY_STATUS[d.status]} · ${count(d.court_count, "court")}`} href={`#/play/${d.id}`} />)}
      {!upcoming.length && <Quiet>{organizer ? "Nothing planned yet." : "Nothing planned yet. Your organizer adds play days."}</Quiet>}
      {organizer && (planning ? <PlanForm busy={busy} onCancel={() => setPlanning(false)}
        onSave={async (date, time, courts) => { if (await act(() => createPlayDay(sb, club.id, date, time, courts))) setPlanning(false); }} />
        : <PrimaryButton tone={upcoming.length ? "light" : "dark"} className="w-full" onClick={() => setPlanning(true)}>Add a play day</PrimaryButton>)}
    </section>

    <section aria-label="Your level"><FlatTitle>Your level here</FlatTitle><Panel className="space-y-4">
      <LevelSteps level={club.level} />
      {mine ? <div className="space-y-2 border-t pt-4" style={flatLine}><div className="flex items-center justify-between gap-3"><b className="text-base" style={{ color: INK }}>Leveling games</b><Wins games={mine.games} won={mine.won} /></div>
        <Quiet>{mine.suggested_level ? "Your organizer decides if your level changes." : `${count(5 - mine.games, "more game")} until your level review.`}</Quiet></div> : <Quiet>Your organizer sets it. It's used to suggest even games.</Quiet>}
    </Panel></section>

    {robins.length > 0 && <section aria-label="Round robins">
      <FlatTitle>Round robins</FlatTitle>
      <div className="space-y-3">{robins.map((c) => <CompetitionRow key={c.id} competition={c} when={dayLabel(c.starts_at)} />)}</div>
    </section>}

    {organizer && club.join_code && <Panel label="Join code">
      <h2 className="text-lg font-extrabold" style={{ color: INK }}>Join code</h2>
      <p className="mt-1 text-[2rem] font-extrabold leading-tight tracking-[0.06em] tabular-nums" style={{ color: INK }}>{formatClubCode(club.join_code)}</p>
      <Quiet>Anyone with this code can join. Share it only with your players.</Quiet>
      <TextButton disabled={busy} onClick={() => { if (window.confirm("Make a new code? The old one stops working. Members stay.")) void act(() => renewCommunityCode(sb, club.id)); }}>Make a new code</TextButton>
    </Panel>}

    <section aria-label="Members">
      <FlatTitle note={String(active.length)}>Members</FlatTitle>
      <ul>
        {active.map((m) => {
          const who = <span className="flex min-w-0 items-center gap-3"><Face name={m.display_name} me={m.player_id === userId} /><span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{m.display_name}{m.player_id === userId ? " (you)" : ""}</b>
            <span className="block text-[15px]" style={{ color: INK_2 }}>{LEVEL_LABELS[m.level]}{m.role === "organizer" ? " · Organizer" : ""}</span></span></span>;
          return <li key={m.player_id}>{organizer ? <button type="button" aria-label={`Edit ${m.display_name}`} onClick={() => setPicked(m.player_id)} className={`${flatRow} ${pressable}`} style={flatLine}>{who}<ChevronRight size={20} aria-hidden="true" className="shrink-0" style={{ color: INK_3 }} /></button>
            : <div className={flatRow} style={flatLine}>{who}</div>}</li>;
        })}
        {removed.map((m) => <li key={m.player_id} className={flatRow} style={flatLine}>
          <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK_2 }}>{m.display_name}</b><span className="block text-[15px]" style={{ color: INK_2 }}>Removed</span></span>
          <SmallButton disabled={busy} label={`Let ${m.display_name} back in`} onClick={() => void act(() => setClubMember(sb, club.id, m.player_id, { status: "active" }))}>Let back in</SmallButton>
        </li>)}
      </ul>
    </section>

    {past.length > 0 && <section aria-label="Finished play days">
      <FlatTitle>Last 14 days</FlatTitle>
      {past.map((d) => <FlatRow key={d.id} title={dayLabel(d.starts_at)} detail={d.my_games ? `You played ${count(d.my_games, "game")}` : "Finished"} href={`#/play/${d.id}`} />)}
    </section>}

    <TextButton danger disabled={busy} onClick={() => {
      const last = club.members === 1;
      if (window.confirm(last ? `You are the last member. Leaving deletes ${club.name}. Games in your Sessions stay.` : `Leave ${club.name}? Games in your Sessions stay.`)) {
        void act(async () => { await leaveCommunity(sb, club.id); navigate("/players"); });
      }
    }}>Leave this club</TextButton>

    {member && <BottomSheet label={member.display_name} onClose={() => setPicked(null)}>{(close) => <div className="space-y-4 pb-2">
      <h2 className="text-xl font-extrabold" style={{ color: INK }}>{member.display_name}</h2>
      {error && <Notice tone="error">{error}</Notice>}
      <div><p className={labelClass} style={labelStyle}>Level in this club</p>
        <div className="flex flex-wrap gap-2">{BUDDY_LEVELS.map((l) => <Chip key={l} disabled={busy} selected={member.level === l}
          onClick={() => void act(() => setClubMember(sb, club.id, member.player_id, { level: l }))}>{LEVEL_LABELS[l]}</Chip>)}</div>
        <p className="mt-2 text-sm" style={{ color: INK_2 }}>Used to suggest even games. It does not change their profile.</p></div>
      {member.player_id !== userId && <div className="flex flex-col items-start">
        <TextButton disabled={busy} onClick={() => void act(() => setClubMember(sb, club.id, member.player_id, { role: member.role === "organizer" ? "member" : "organizer" }))}>
          {member.role === "organizer" ? "Stop being an organizer" : "Make an organizer"}</TextButton>
        <TextButton danger disabled={busy} onClick={() => { if (window.confirm(`Remove ${member.display_name} from the club?`)) void act(() => setClubMember(sb, club.id, member.player_id, { status: "removed" })).then((ok) => { if (ok) close(); }); }}>Remove from the club</TextButton>
      </div>}
      <PrimaryButton className="w-full" onClick={close}>Done</PrimaryButton>
    </div>}</BottomSheet>}
  </div>;
}

function PlanForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (date: string, time: string, courts: number) => void; onCancel: () => void }) {
  const [date, setDate] = useState(() => isoDate(new Date()));
  const [time, setTime] = useState("18:00");
  const [courts, setCourts] = useState(2);
  const field = "min-h-[52px] w-full min-w-0 rounded-[14px] px-3 text-base";
  return <form className="mt-3 space-y-4" aria-label="Add a play day" onSubmit={(e: FormEvent) => { e.preventDefault(); onSave(date, time, courts); }}>
    <div className="grid grid-cols-2 gap-3">
      <label className="block min-w-0"><span className={labelClass} style={labelStyle}>Date</span>
        <input type="date" required min={isoDate(new Date())} value={date} onChange={(e) => setDate(e.target.value)} className={field} style={fieldStyle} /></label>
      <label className="block min-w-0"><span className={labelClass} style={labelStyle}>Start</span>
        <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} className={field} style={fieldStyle} /></label>
    </div>
    <Stepper label="Courts" value={courts} min={1} max={20} onChange={setCourts} />
    <PrimaryButton type="submit" disabled={busy} className="w-full">{busy ? "Saving…" : "Save play day"}</PrimaryButton>
    <TextButton onClick={onCancel}>Cancel</TextButton>
  </form>;
}
