import { useCallback, useEffect, useRef, useState } from "react";
import { MapPin, Search } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { communityErrorText, findClubs, type ClubCard } from "../../lib/api/community";
import { INK, INK_2 } from "../theme";
import { Chip, Notice, fieldStyle, labelClass, labelStyle, pressable } from "../shell/primitives";
import { BackLink, Quiet, SmallButton, count, useDo } from "./shared";
import { Loading, Photos, Privacy, SHADE, field } from "./clubUi";
import { Art, Big } from "./scene";
import { Panel } from "./courtUi";
import { JoinButton } from "./JoinButton";

const KINDS = [["all", "All"], ["open", "Open"], ["private", "Private"]] as const;
/** Every club, searchable by name, place or code. */
export default function FindClubsPage({ sb }: { sb: SupabaseClient }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "open" | "private">("all");
  const [clubs, setClubs] = useState<ClubCard[] | null>(null);
  const [problem, setProblem] = useState("");
  const run = useRef(0);
  const load = useCallback(async () => {
    const mine = ++run.current;
    try { const list = await findClubs(sb, q.trim()); if (mine === run.current) { setClubs(list); setProblem(""); } }
    catch (e) { if (mine === run.current) setProblem(communityErrorText(e instanceof Error ? e.message : String(e))); }
  }, [sb, q]);
  // Waits for a pause in typing.
  useEffect(() => { const t = window.setTimeout(() => void load(), q ? 250 : 0); return () => window.clearTimeout(t); }, [load, q]);
  const { busy, act, toast } = useDo(load);
  const found = clubs?.filter((c) => kind === "all" || c.is_open === (kind === "open"));
  return <Photos sb={sb} ids={[]}><div className="space-y-5"><div><BackLink href="#/players">Community</BackLink><Big as="h1" size={52} className="mt-1" style={{ color: INK }}>Find a club</Big></div>
    <label className="block"><span className={labelClass} style={labelStyle}>Club name, place or code</span><span className="relative block"><Search size={20} aria-hidden="true" className="absolute left-4 top-4" style={{ color: INK_2 }} />
      <input type="search" value={q} maxLength={80} autoComplete="off" onChange={(e) => setQ(e.target.value)} className={`${field} rounded-full! pl-12!`} style={fieldStyle} /></span></label>
    <div role="group" aria-label="Show" className="flex flex-wrap gap-2">{KINDS.map(([v, l]) => <Chip key={v} selected={kind === v} onClick={() => setKind(v)}>{l}</Chip>)}</div>
    {problem && <Notice tone="warn">{problem}</Notice>}
    {!found ? !problem && <Loading /> : <ul aria-live="polite" className="grid gap-4 md:grid-cols-2">{found.map((c) => <li key={c.id} className="relative overflow-hidden rounded-[28px] text-white"><a href={`#/clubs/${c.id}`} className={`relative flex min-h-[264px] ${pressable}`}><Art cover={c.cover} photo={c.photo_path} /><span className="absolute inset-0" style={{ background: SHADE }} />
        <span className="relative mt-auto block w-full min-w-0 p-5 pr-[142px]"><Big size={40} as="b" className="break-words">{c.name}</Big>{c.home_court && <span className="mt-2 flex items-center gap-1.5 text-[15px] font-semibold"><MapPin size={15} strokeWidth={2.4} aria-hidden="true" className="shrink-0" />{c.home_court}</span>}<span className="mt-1 flex flex-wrap items-center gap-x-3 text-[15px] font-semibold"><Privacy open={c.is_open} /><span>{count(c.members, "member")}</span></span></span></a>
      <span className="absolute bottom-5 right-5"><JoinButton sb={sb} c={c} act={act} busy={busy} /></span></li>)}</ul>}
    {found?.length === 0 && <Panel className="space-y-3"><b className="text-lg" style={{ color: INK }}>{q || kind !== "all" ? "No club matches that" : "No clubs yet"}</b><Quiet>{q || kind !== "all" ? "Check the spelling, or ask your club's admin for its code." : "Create the first one from the Community tab."}</Quiet>{(q || kind !== "all") && <SmallButton onClick={() => { setQ(""); setKind("all"); }}>Show all clubs</SmallButton>}</Panel>}{toast}</div></Photos>;
}
