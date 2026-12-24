import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createCommunity, joinCommunity, listMyCommunities, previewCommunity, type Club, type ClubDay, type ClubPreview } from "../../lib/api/community";
import { LEVEL_LABELS } from "../../lib/api/buddy";
import { ACTION, ACTION_EDGE, INK, INK_2, ON_ACTION } from "../theme";
import { Card, Notice, PrimaryButton, fieldStyle, labelClass, labelStyle, pressable } from "../shell/primitives";
import { FlatRow } from "../shell/flat";
import { Quiet, TextButton, count, dayLabel, useAct } from "./shared";

/** What the main button of a play day says, and the line above it. */
function dayText(d: ClubDay): { line: string; button: string } {
  const line = `${count(d.court_count, "court")}${d.status === "open" ? ` · ${d.checked_in} checked in` : ""}`;
  if (d.my_status === "called") return { line: "Your court is ready", button: "Go to your game" };
  if (d.my_status === "playing") return { line: "You are on court", button: "Open your game" };
  if (d.my_status) return { line: `${line} · you are in the queue`, button: "See your place" };
  if (d.status === "open") return { line, button: d.is_queuemaster ? "Run the queue" : "Check in" };
  return { line: `${line} · check-in is not open yet`, button: "See the play day" };
}

/**
 * The player's clubs at the top of the Community tab. Shows nothing before database update 20,
 * so partners, Find and Shared keep working as before.
 */
export function ClubsSection({ sb, adult, onConfirmAge }: { sb: SupabaseClient; adult: boolean; onConfirmAge: () => void }) {
  const navigate = useNavigate();
  const [clubs, setClubs] = useState<Club[] | null | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => setClubs(await listMyCommunities(sb)), [sb]);
  useEffect(() => { void load(); }, [load]);
  if (!clubs) return null;

  if (!adult && !clubs.length) return <Card>
    <h2 className="text-xl font-extrabold" style={{ color: INK }}>Find your community</h2>
    <Quiet>Join your club to check in, get in the queue and play. Clubs are for players 18 and older.</Quiet>
    <PrimaryButton tone="light" className="mt-3 w-full" onClick={onConfirmAge}>Confirm your age</PrimaryButton>
  </Card>;

  return <section aria-label="Your clubs" className="space-y-4">
    {clubs.map((c) => {
      const next = c.days.find((d) => d.status !== "closed");
      const text = next && dayText(next);
      return <Card key={c.id}>
        <h2 className="break-words text-xl font-extrabold leading-tight" style={{ color: INK }}>{c.name}</h2>
        <Quiet>{count(c.members, "member")} · you are {LEVEL_LABELS[c.level]} here</Quiet>
        {next && text ? <>
          <p className="mt-3 text-base font-bold" style={{ color: INK }}>{dayLabel(next.starts_at)}</p>
          <Quiet>{text.line}</Quiet>
          <a href={`#/play/${next.id}`} className={`mt-3 flex min-h-[52px] items-center justify-center rounded-full px-6 text-base font-extrabold ${pressable}`}
            style={{ background: ACTION, color: ON_ACTION, border: `1px solid ${ACTION_EDGE}` }}>{text.button}</a>
        </> : <p className="mt-3 text-base" style={{ color: INK_2 }}>{c.role === "organizer" ? "No play day planned. Add one from the club page." : "No play day planned yet."}</p>}
        <div className="mt-3"><FlatRow title="Club page" detail={c.role === "organizer" ? "Play days, members and join code" : "Play days and members"} href={`#/clubs/${c.id}`} /></div>
      </Card>;
    })}
    {clubs.length > 0 && !adding ? <TextButton onClick={() => setAdding(true)}>Join or create another club</TextButton>
      : <JoinOrCreate sb={sb} first={!clubs.length} onDone={(id) => { void load(); setAdding(false); navigate(`/clubs/${id}`); }} />}
  </section>;
}

function JoinOrCreate({ sb, first, onDone }: { sb: SupabaseClient; first: boolean; onDone: (id: string) => void }) {
  const [code, setCode] = useState("");
  const [found, setFound] = useState<ClubPreview | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [court, setCourt] = useState("");
  const { busy, error, act, clear } = useAct(useCallback(async () => {}, []));
  const input = "min-h-[52px] w-full min-w-0 rounded-[14px] px-4 text-base";

  function check(e: FormEvent) {
    e.preventDefault();
    void act(async () => setFound(await previewCommunity(sb, code)));
  }
  function create(e: FormEvent) {
    e.preventDefault();
    void act(async () => onDone(await createCommunity(sb, name, court)));
  }

  return <Card>
    <h2 className="text-xl font-extrabold" style={{ color: INK }}>{creating ? "Create a community" : first ? "Find your community" : "Join another club"}</h2>
    {creating ? <form onSubmit={create} className="mt-2 space-y-3">
      <Quiet>You become its organizer. You set the courts, invite members, and PicklePro runs the queue.</Quiet>
      <label className="block"><span className={labelClass} style={labelStyle}>Club or group name</span>
        <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={input} style={fieldStyle} /></label>
      <label className="block"><span className={labelClass} style={labelStyle}>Home court (optional)</span>
        <input maxLength={80} value={court} onChange={(e) => setCourt(e.target.value)} className={input} style={fieldStyle} /></label>
      {error && <Notice tone="error">{error}</Notice>}
      <PrimaryButton type="submit" disabled={busy || !name.trim()} className="w-full">{busy ? "Creating…" : "Create community"}</PrimaryButton>
      <TextButton onClick={() => { setCreating(false); clear(); }}>I have a code instead</TextButton>
    </form> : found ? <div className="mt-2 space-y-3">
      <div><p className="break-words text-lg font-bold" style={{ color: INK }}>{found.name}</p>
        <Quiet>{count(found.members, "member")}{found.home_court ? ` · ${found.home_court}` : ""}</Quiet></div>
      <Quiet>{found.joined ? "You are already in this club." : "Members see your name and level. Games you play in the queue are added to your Sessions once the score is confirmed. The club never sees your videos, journal or goals."}</Quiet>
      {error && <Notice tone="error">{error}</Notice>}
      {!found.joined && <PrimaryButton disabled={busy} className="w-full" onClick={() => void act(async () => onDone(await joinCommunity(sb, code)))}>{busy ? "Joining…" : "Join club"}</PrimaryButton>}
      <TextButton onClick={() => { setFound(null); clear(); }}>Use another code</TextButton>
    </div> : <form onSubmit={check} className="mt-2 space-y-3">
      <Quiet>Join the club you already play with. Ask the organizer for the code.</Quiet>
      <label className="block"><span className={labelClass} style={labelStyle}>Club code</span>
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={12} placeholder="KLC7-M4QX" autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off"
          className={`${input} font-bold tracking-[0.08em]`} style={fieldStyle} /></label>
      {error && <Notice tone="error">{error}</Notice>}
      <PrimaryButton type="submit" disabled={busy || code.replace(/[^A-Z0-9]/g, "").length < 8} className="w-full">{busy ? "Checking…" : "Find club"}</PrimaryButton>
      <TextButton onClick={() => { setCreating(true); clear(); }}>Create a community</TextButton>
    </form>}
  </Card>;
}

