import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { Camera, Check, Globe, Lock } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { communityErrorText, createCommunity, deleteClub, editClub, getClub, type Club } from "../../lib/api/community";
import { deleteClubPhoto, uploadClubPhoto } from "../../lib/api/profilePhoto";
import { ACTION, ACTION_SOFT, DANGER, INK, INK_2, LINE, LINE_STRONG, ON_ACTION, SURFACE } from "../theme";
import { Notice, PrimaryButton, fieldStyle, labelClass, labelStyle, pressable } from "../shell/primitives";
import { TextButton, count } from "./shared";
import { Cover, Gone, Loading, Page, Photos, field, glass, glassButton } from "./clubUi";
import { Art, Big, PLACES, onYellow } from "./scene";

const message = (e: unknown) => communityErrorText(e instanceof Error ? e.message : String(e));

/** Create a club, or edit one: its photo, name, and whether it is open or private. */
export default function ClubFormPage({ sb }: { sb: SupabaseClient }) {
  const { clubId } = useParams();
  const [club, setClub] = useState<Club | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let active = true;
    setClub(null);
    if (clubId) getClub(sb, clubId).then((c) => { if (active) setClub(c); }).catch((e) => { if (active) setProblem(message(e)); });
    return () => { active = false; };
  }, [sb, clubId]);
  if (problem) return <Gone text={problem} />;
  if (clubId && !club) return <Loading />;
  if (club && club.mine !== "creator" && club.mine !== "admin") return <Gone text="Only the creator and admins can edit the club." back={`#/clubs/${club.id}`} />;
  return <Photos sb={sb} ids={[]}><ClubForm key={clubId ?? "new"} sb={sb} old={club} /></Photos>;
}

function ClubForm({ sb, old }: { sb: SupabaseClient; old: Club | null }) {
  const go = useNavigate(), file = useRef<HTMLInputElement>(null);
  const [v, set] = useState({ name: old?.name ?? "", place: old?.home_court ?? "", about: old?.about ?? "", cover: old?.cover ?? "night", photo_path: old?.photo_path ?? null as string | null, is_open: old?.is_open ?? false });
  const [picked, setPicked] = useState<{ file: File; url: string } | null>(null);
  const [bad, setBad] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  // A new club is created before its photo can be uploaded, so trying again never makes a second one.
  const made = useRef(old?.id ?? "");
  useEffect(() => { window.scrollTo(0, 0); }, []); // this page is ready at once, so it would keep the last page's scroll
  useEffect(() => () => { if (picked) URL.revokeObjectURL(picked.url); }, [picked]);
  const put = (x: Partial<typeof v>) => set((s) => ({ ...s, ...x }));
  const scene = !picked && !v.photo_path ? v.cover : "";

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!v.name.trim()) { setBad("Give the club a name."); document.getElementById("club-name")?.focus(); return; }
    setBusy(true); setError("");
    let uploaded = "";
    try {
      made.current ||= await createCommunity(sb, v.name.trim(), v.place.trim());
      if (picked) uploaded = await uploadClubPhoto(sb, made.current, picked.file);
      await editClub(sb, made.current, { ...v, photo_path: uploaded || v.photo_path });
      if (old?.photo_path && old.photo_path !== (uploaded || v.photo_path)) void deleteClubPhoto(sb, old.photo_path);
      go(`/clubs/${made.current}`, { replace: true });
    } catch (x) {
      if (uploaded) void deleteClubPhoto(sb, uploaded);
      setError(message(x)); setBusy(false);
    }
  }
  async function remove() {
    if (!old || !window.confirm(`Delete ${old.name}? Its events, queue and members list are deleted for everyone. Games already in people's Sessions stay.`)) return;
    setBusy(true); setError("");
    try { if (old.photo_path) await deleteClubPhoto(sb, old.photo_path); await deleteClub(sb, old.id); go("/players", { replace: true }); }
    catch (x) { setError(message(x)); setBusy(false); }
  }
  const option = (open: boolean, title: string, detail: string) => { const on = v.is_open === open, I = open ? Globe : Lock; return <button type="button" role="radio" aria-checked={on} onClick={() => put({ is_open: open })} className={`flex w-full items-start gap-3 rounded-[20px] p-4 text-left ${pressable}`} style={{ background: on ? ACTION_SOFT : SURFACE, border: `2px solid ${on ? ACTION : LINE}` }}>
    <I size={22} aria-hidden="true" className="mt-0.5 shrink-0" /><span className="min-w-0 flex-1"><b className="block text-[17px]" style={{ color: INK }}>{title}</b><span className="text-[15px] leading-snug" style={{ color: INK_2 }}>{detail}</span></span>
    <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full" style={on ? { background: ACTION, color: ON_ACTION } : { border: `2px solid ${LINE_STRONG}` }}>{on && <Check size={15} strokeWidth={3.5} />}</span></button>; };

  return <form noValidate onSubmit={(e) => void save(e)}><Cover picture={v} local={picked?.url} height={330} back={old ? `#/clubs/${old.id}` : "#/players"} to={old ? old.name : "Community"} action={<button type="button" onClick={() => file.current?.click()} className={glassButton} style={glass}><Camera size={18} aria-hidden="true" />Choose a photo</button>}>
      <h1 className="text-[15px] font-semibold">{old ? "Edit club" : "Create a club"}</h1><Big size={54} className="mt-1 break-words" as="p">{v.name.trim() || "Your club"}</Big></Cover><Page>
    <section aria-label="Club photo"><input ref={file} type="file" accept="image/*" className="hidden" aria-label="Club photo file" onChange={(e) => { const f = e.target.files?.[0]; if (f) setPicked({ file: f, url: URL.createObjectURL(f) }); e.target.value = ""; }} />
      <p className={labelClass} style={labelStyle}>Your own photo, or a court</p><div role="group" aria-label="Courts to pick from" className="grid grid-cols-4 gap-3">{Object.entries(PLACES).map(([k, p]) => <button key={k} type="button" aria-label={p.label} aria-pressed={scene === k} onClick={() => { setPicked(null); put({ cover: k, photo_path: null }); }} className={`relative aspect-square overflow-hidden rounded-[20px] ${pressable}`} style={{ outline: scene === k ? `3px solid ${ACTION}` : undefined, outlineOffset: 3 }}><Art cover={k} />{scene === k && <span className="absolute bottom-1.5 right-1.5 grid h-6 w-6 place-items-center rounded-full" style={onYellow}><Check size={15} strokeWidth={3.5} aria-hidden="true" /></span>}</button>)}</div></section>
    <div className="space-y-4"><label className="block"><span className={labelClass} style={labelStyle}>Name</span><input id="club-name" value={v.name} maxLength={80} aria-invalid={!!bad} aria-describedby={bad ? "club-bad" : undefined} onChange={(e) => { put({ name: e.target.value }); setBad(""); }} className={field} style={{ ...fieldStyle, ...(bad && { border: `1px solid ${DANGER}` }) }} />{bad && <span id="club-bad" role="alert" className="mt-1.5 block text-[15px] font-semibold" style={{ color: DANGER }}>{bad}</span>}</label>
      <label className="block"><span className={labelClass} style={labelStyle}>Where you usually play (optional)</span><input value={v.place} maxLength={80} onChange={(e) => put({ place: e.target.value })} className={field} style={fieldStyle} /></label>
      <label className="block"><span className={labelClass} style={labelStyle}>About the club (optional)</span><textarea rows={3} value={v.about} maxLength={300} onChange={(e) => put({ about: e.target.value })} className={`${field} py-3`} style={fieldStyle} /></label></div>
    <section><h2 id="who-joins" className="pb-2 text-lg font-extrabold" style={{ color: INK }}>Who can join</h2><div role="radiogroup" aria-labelledby="who-joins" className="space-y-3">{option(true, "Open", "Anyone can join right away.")}{option(false, "Private", "People ask to join. An admin accepts them first.")}</div>
      {old && v.is_open && !old.is_open && old.requests > 0 && <div className="mt-3"><Notice>{count(old.requests, "person is", "people are")} waiting. Saving as open lets them in.</Notice></div>}</section>
    {error && <Notice tone="error">{error}</Notice>}
    <PrimaryButton type="submit" disabled={busy} className="w-full">{busy ? "Saving…" : old ? "Save club" : "Create club"}</PrimaryButton>
    {old?.mine === "creator" && <TextButton danger disabled={busy} onClick={() => void remove()}>Delete this club</TextButton>}</Page></form>;
}
