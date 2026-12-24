import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  communityErrorText, createPlayDay, decideLevel, formatClubCode, leaveCommunity, listClubLevels, listClubMembers, listMyCommunities, renewCommunityCode, setClubMember,
  type Club, type ClubMember, type LevelProgress,
} from "../../lib/api/community";
import { BUDDY_LEVELS, LEVEL_LABELS, isoDate } from "../../lib/api/buddy";
import { INK, INK_2 } from "../theme";
import { Card, Chip, Notice, PrimaryButton, fieldStyle, labelClass, labelStyle } from "../shell/primitives";
import { FlatRow, FlatTitle, Statement, flatLine, flatRow } from "../shell/flat";
import { BottomSheet } from "../shell/BottomSheet";
import { CompetitionRow } from "./CompetitionsSection";
import { BackLink, Quiet, SmallButton, Stepper, TextButton, count, dayLabel, useAct } from "./shared";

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
      <p className="mt-2 text-base" style={{ color: INK_2 }}>{[count(club.members, "member"), club.home_court, `you are ${LEVEL_LABELS[club.level]} here`].filter(Boolean).join(" · ")}</p>
      {mine && <p className="mt-1 text-[15px]" style={{ color: INK_2 }}>{mine.suggested_level ? `Leveling games: won ${mine.won} of your last 5. Your organizer decides if your level changes.` : `Leveling games: won ${mine.won} of ${mine.games}. Your level is looked at after 5.`}</p>}
    </div>
    {error && <Notice tone="error">{error}</Notice>}

    {toDecide.length > 0 && <section aria-label="Levels to decide">
      <FlatTitle note={String(toDecide.length)}>Levels to decide</FlatTitle>
      <Quiet>From each player's last 5 leveling games. Beating a lower level or losing to a higher one doesn't count.</Quiet>
      <ul className="mt-2">{toDecide.map((l) => <li key={l.player_id} className="space-y-2 border-t py-3" style={flatLine}>
        <p className="text-[15px]" style={{ color: INK_2 }}><b className="block text-base" style={{ color: INK }}>{l.display_name}</b>Won {l.won} of 5 · {LEVEL_LABELS[l.level]} to <b style={{ color: INK }}>{LEVEL_LABELS[l.suggested_level!]}</b></p>
        <div className="flex flex-wrap gap-2">
          <SmallButton disabled={busy} label={`Move ${l.display_name} to ${LEVEL_LABELS[l.suggested_level!]}`} onClick={() => void act(() => decideLevel(sb, club.id, l.player_id, true))}>Move to {LEVEL_LABELS[l.suggested_level!]}</SmallButton>
          <SmallButton disabled={busy} label={`Keep ${l.display_name} at ${LEVEL_LABELS[l.level]}`} onClick={() => void act(() => decideLevel(sb, club.id, l.player_id, false))}>Keep level</SmallButton></div>
      </li>)}</ul>
    </section>}

    <section aria-label="Play days">
      <FlatTitle>Play days</FlatTitle>
      {upcoming.map((d) => <FlatRow key={d.id} title={dayLabel(d.starts_at)} detail={`${DAY_STATUS[d.status]} · ${count(d.court_count, "court")}`} href={`#/play/${d.id}`} />)}
      {!upcoming.length && <Quiet>{organizer ? "Nothing planned yet." : "Nothing planned yet. Your organizer adds play days."}</Quiet>}
      {organizer && (planning ? <PlanForm busy={busy} onCancel={() => setPlanning(false)}
        onSave={async (date, time, courts) => { if (await act(() => createPlayDay(sb, club.id, date, time, courts))) setPlanning(false); }} />
        : <PrimaryButton className="mt-3 w-full" onClick={() => setPlanning(true)}>Add a play day</PrimaryButton>)}
    </section>

    {robins.length > 0 && <section aria-label="Round robins">
      <FlatTitle>Round robins</FlatTitle>
      {robins.map((c) => <CompetitionRow key={c.id} competition={c} when={dayLabel(c.starts_at)} />)}
    </section>}

    {organizer && club.join_code && <Card>
      <h2 className="text-lg font-extrabold" style={{ color: INK }}>Join code</h2>
      <p className="mt-1 text-[2rem] font-extrabold leading-tight tracking-[0.06em] tabular-nums" style={{ color: INK }}>{formatClubCode(club.join_code)}</p>
      <Quiet>Anyone with this code can join. Share it only with your players.</Quiet>
      <TextButton disabled={busy} onClick={() => { if (window.confirm("Make a new code? The old one stops working. Members stay.")) void act(() => renewCommunityCode(sb, club.id)); }}>Make a new code</TextButton>
    </Card>}

    <section aria-label="Members">
      <FlatTitle note={String(active.length)}>Members</FlatTitle>
      <ul>
        {active.map((m) => <li key={m.player_id} className={flatRow} style={flatLine}>
          <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{m.display_name}{m.player_id === userId ? " (you)" : ""}</b>
            <span className="block text-[15px]" style={{ color: INK_2 }}>{LEVEL_LABELS[m.level]}{m.role === "organizer" ? " · Organizer" : ""}</span></span>
          {organizer && <SmallButton label={`Edit ${m.display_name}`} onClick={() => setPicked(m.player_id)}>Edit</SmallButton>}
        </li>)}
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
