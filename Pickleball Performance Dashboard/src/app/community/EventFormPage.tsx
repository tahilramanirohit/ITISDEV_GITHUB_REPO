import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cancelEvent, communityErrorText, getClub, getPlayDay, listClubMembers, saveEvent, type ClubMember, type PlayDay } from "../../lib/api/community";
import { firstName } from "../../lib/community/queue";
import { DANGER, INK, INK_2 } from "../theme";
import { Notice, PreferenceSwitch, PrimaryButton, fieldStyle, labelClass, labelStyle } from "../shell/primitives";
import { flatLine, flatRow } from "../shell/flat";
import { Quiet, SmallButton, Stepper, TextButton, count, dayLabel } from "./shared";
import { Cover, Gone, Head, Loading, Page, Photos, clock, eventName, field } from "./clubUi";
import { PeopleSheet } from "./eventParts";
import { Big } from "./scene";
import { Face, Panel } from "./courtUi";

const message = (e: unknown) => communityErrorText(e instanceof Error ? e.message : String(e));
const two = (n: number) => String(n).padStart(2, "0");
const dateOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const timeOf = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;
type ClubInfo = { id: string; name: string; home_court: string | null; cover: string; photo_path: string | null };
type Loaded = { club: ClubInfo; old: PlayDay | null; members: ClubMember[] };

/** Create an event in a club, or edit one. */
export default function EventFormPage({ sb, userId }: { sb: SupabaseClient; userId: string }) {
  const { clubId, dayId } = useParams();
  const [data, setData] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let active = true;
    setData(null); setProblem("");
    void (async () => {
      const old = dayId ? await getPlayDay(sb, dayId) : null;
      const club = await getClub(sb, old?.community_id ?? clubId ?? "");
      if (club.mine !== "creator" && club.mine !== "admin") throw new Error("community: only the club's creator and admins can do this");
      return { club, old, members: (await listClubMembers(sb, club.id)).filter((m) => m.status === "active") };
    })().then((d) => { if (active) setData(d); }).catch((e) => { if (active) setProblem(message(e)); });
    return () => { active = false; };
  }, [sb, clubId, dayId]);
  if (problem) return <Gone text={problem} back={dayId ? `#/play/${dayId}` : `#/clubs/${clubId}`} />;
  if (!data) return <Loading />;
  return <Photos sb={sb} ids={data.members.map((m) => m.player_id)}><EventForm key={dayId ?? clubId} sb={sb} me={userId} {...data} /></Photos>;
}

function EventForm({ sb, me, club, old, members }: Loaded & { sb: SupabaseClient; me: string }) {
  const go = useNavigate(), made = useRef(false);
  const [v, set] = useState(() => { const d = old ? new Date(old.starts_at) : new Date(Date.now() + 864e5); return {
    name: old?.name ?? "", date: dateOf(d), start: old ? timeOf(d) : "18:00", end: old ? old.ends_at ? timeOf(new Date(old.ends_at)) : "" : "21:00",
    place: old ? old.place ?? "" : club.home_court ?? "", courts: old?.court_count ?? 2, limit: old ? old.player_limit : 12 as number | null, queuemasters: old?.queuemasters ?? [] }; });
  const [bad, setBad] = useState<{ name?: string; date?: string; end?: string }>({}), [error, setError] = useState(""), [busy, setBusy] = useState(false), [pick, setPick] = useState(false);
  const put = (x: Partial<typeof v>) => { set((s) => ({ ...s, ...x })); setBad({}); };
  const going = old?.people.filter((p) => p.status === "going").length ?? 0, low = Math.max(2, going), owner = !old || old.can_pick;
  const starts = v.date && v.start ? new Date(`${v.date}T${v.start}`) : null;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (made.current) return;
    const b: typeof bad = {};
    if (!v.name.trim()) b.name = "Give the event a name.";
    if (!starts || Number.isNaN(starts.getTime())) b.date = "Pick a date and a start time.";
    if (v.end && v.start && v.end <= v.start) b.end = "Pick an end time after the start.";
    if (Object.keys(b).length) { setBad(b); document.getElementById(b.name ? "ev-name" : b.date ? "ev-date" : "ev-end")?.focus(); return; }
    made.current = true; setBusy(true); setError("");
    try {
      const id = await saveEvent(sb, club.id, old?.id ?? null, { ...v, name: v.name.trim(), place: v.place.trim(), queuemasters: owner ? v.queuemasters.map((q) => q.player_id) : null });
      go(`/play/${id}`, { replace: true });
    } catch (x) { made.current = false; setError(message(x)); setBusy(false); }
  }
  async function cancel() {
    if (!old || !window.confirm(`Cancel ${eventName(old)}? ${count(going, "person is", "people are")} going. The event disappears for everyone.`)) return;
    setBusy(true); setError("");
    try { await cancelEvent(sb, old.id); go(`/clubs/${club.id}`, { replace: true }); } catch (x) { setError(message(x)); setBusy(false); }
  }
  const err = (k: keyof typeof bad) => bad[k] && <span id={`bad-${k}`} role="alert" className="mt-1.5 block text-[15px] font-semibold" style={{ color: DANGER }}>{bad[k]}</span>;
  const input = (k: keyof typeof bad) => ({ id: `ev-${k}`, "aria-invalid": !!bad[k], "aria-describedby": bad[k] ? `bad-${k}` : undefined, className: field, style: { ...fieldStyle, ...(bad[k] && { border: `1px solid ${DANGER}` }) } });

  return <><form noValidate onSubmit={(e) => void save(e)}><Cover picture={club} hour={v.start ? Number(v.start.slice(0, 2)) + Number(v.start.slice(3, 5)) / 60 : undefined} height={350} back={old ? `#/play/${old.id}` : `#/clubs/${club.id}`} to={old ? eventName(old) : club.name}>
      <h1 className="text-[15px] font-semibold">{old ? "Edit event" : "Create an event"}</h1><Big size={56} className="mt-1 break-words" as="p">{v.name.trim() || "Your event"}</Big>{starts && !Number.isNaN(starts.getTime()) && <p className="mt-2 text-base font-semibold">{dayLabel(starts.toISOString())}{v.end ? ` to ${clock(`${v.date}T${v.end}`)}` : ""}</p>}</Cover><Page>
    <div className="space-y-4"><label className="block"><span className={labelClass} style={labelStyle}>Name</span><input value={v.name} maxLength={60} onChange={(e) => put({ name: e.target.value })} {...input("name")} />{err("name")}</label>
      <label className="block"><span className={labelClass} style={labelStyle}>Date</span><input type="date" min={old ? undefined : dateOf(new Date())} value={v.date} onChange={(e) => put({ date: e.target.value })} {...input("date")} />{err("date")}</label>
      <div><div className="grid grid-cols-2 gap-3"><label className="block min-w-0"><span className={labelClass} style={labelStyle}>Starts</span><input type="time" value={v.start} onChange={(e) => put({ start: e.target.value })} className={field} style={fieldStyle} /></label>
        <label className="block min-w-0"><span className={labelClass} style={labelStyle}>Ends</span><input type="time" value={v.end} onChange={(e) => put({ end: e.target.value })} {...input("end")} /></label></div>{err("end")}</div>
      <label className="block"><span className={labelClass} style={labelStyle}>Place (optional)</span><input value={v.place} maxLength={80} onChange={(e) => put({ place: e.target.value })} className={field} style={fieldStyle} /></label></div>
    <Panel className="space-y-3"><Stepper label="Courts" value={v.courts} min={1} max={20} onChange={(courts) => put({ courts })} />
      <PreferenceSwitch label="Limit players" detail="When it's full, people join a waitlist and move up if someone cancels." checked={!!v.limit} onChange={() => put({ limit: v.limit ? null : Math.max(12, low) })} />
      {!!v.limit && <><Stepper label="Players" value={v.limit} min={low} max={200} onChange={(limit) => put({ limit })} />{old && going >= 2 && v.limit === low && <Quiet>{going} people are already going, so it can't be lower.</Quiet>}</>}</Panel>
    <section aria-label="Queuemasters"><Head>Queuemasters</Head><Quiet>{owner ? "They run the queue during this event, and they can play too." : `Only ${old?.picker ? firstName(old.picker) : "the person who created this event"} can change them.`}</Quiet>
      <ul className="mt-2">{v.queuemasters.map((p) => <li key={p.player_id} className={flatRow} style={flatLine}><span className="flex min-w-0 items-center gap-3"><Face name={p.name} id={p.player_id} size={48} me={p.player_id === me} /><b className="truncate text-[17px]" style={{ color: INK }}>{p.name}</b></span>{owner && <SmallButton label={`Remove ${p.name} as queuemaster`} onClick={() => put({ queuemasters: v.queuemasters.filter((x) => x !== p) })}>Remove</SmallButton>}</li>)}</ul>
      {!v.queuemasters.length && <p className="text-[15px]" style={{ color: INK_2 }}>None yet. Admins can still run the queue.</p>}{owner && <div className="mt-3"><SmallButton onClick={() => setPick(true)}>Add a queuemaster</SmallButton></div>}</section>
    {error && <Notice tone="error">{error}</Notice>}
    <PrimaryButton type="submit" disabled={busy} className="w-full">{busy ? "Saving…" : old ? "Save event" : "Create event"}</PrimaryButton>
    {old && !old.games.length && <TextButton danger disabled={busy} onClick={() => void cancel()}>Cancel this event</TextButton>}</Page></form>
    {pick && <PeopleSheet title="Add queuemasters" verb="Add" me={me} people={members.filter((m) => !v.queuemasters.some((q) => q.player_id === m.player_id)).map((m) => ({ player_id: m.player_id, name: m.display_name, level: m.level }))} onClose={() => setPick(false)}
      onPick={(ps) => put({ queuemasters: [...v.queuemasters, ...ps.map((p) => ({ player_id: p.player_id, name: p.name }))] })} />}</>;
}
