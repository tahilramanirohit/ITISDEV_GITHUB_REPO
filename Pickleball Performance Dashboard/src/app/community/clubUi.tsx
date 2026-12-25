// The look shared by the club, event and queue pages: full-width covers, posters and tiles, people as faces.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowLeft, Globe, Lock, type LucideIcon } from "lucide-react";
import type { ClubCard, EventCard } from "../../lib/api/community";
import { listPlayerPhotos } from "../../lib/api/playerPhotos";
import { firstName, ordinal } from "../../lib/community/queue";
import { ACCENT_INK, INK, INK_2, LINE_STRONG, PAGE_BG } from "../theme";
import { pressable } from "../shell/primitives";
import { PlayerPhotos } from "../players/parts";
import { LinkButton, Quiet, count, dayLabel } from "./shared";
import { Art, Ball, Big, onYellow } from "./scene";
import { Face, Faces } from "./courtUi";

export const field = "min-h-[52px] w-full min-w-0 rounded-[14px] px-3 text-base";
export const YELLOW_ON_PHOTO = "#ffd15c";

/** Loads the profile photos of everyone on the page, for the faces inside. */
export function Photos({ sb, ids, children }: { sb: SupabaseClient; ids: readonly string[]; children: ReactNode }) {
  const [paths, setPaths] = useState<ReadonlyMap<string, string>>(new Map());
  const key = [...new Set(ids)].sort().join();
  useEffect(() => {
    let active = true;
    if (key) void listPlayerPhotos(sb, key.split(",")).then((m) => { if (active) setPaths(m); });
    return () => { active = false; };
  }, [sb, key]);
  return <PlayerPhotos.Provider value={useMemo(() => ({ sb, paths }), [sb, paths])}>{children}</PlayerPhotos.Provider>;
}

/* ── Covers: the picture runs edge to edge and the page slides up over it ── */
export const hourOf = (iso: string) => { const d = new Date(iso); return d.getHours() + d.getMinutes() / 60; };
export const SHADE = "linear-gradient(to top, rgb(7 15 10/.94) 0%, rgb(7 15 10/.78) 34%, rgb(7 15 10/.22) 66%, rgb(7 15 10/.1) 100%)";
export const glass: CSSProperties = { background: "rgb(9 18 12/.62)", color: "#fff", backdropFilter: "blur(14px) saturate(160%)", WebkitBackdropFilter: "blur(14px) saturate(160%)", border: "1px solid rgb(255 255 255/.18)" };
/** Cancels the page's own padding, so a cover reaches the edges. */
export const bleed = "-mx-4 -mt-5 md:-mx-6 md:-mt-6 lg:-mx-10 lg:-mt-8 desktop:mx-0! desktop:mt-0! desktop:rounded-[28px]";
export const BackButton = ({ href, to }: { href: string; to: string }) => <a href={href} aria-label={`Back to ${to}`} className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${pressable}`} style={glass}><ArrowLeft size={22} strokeWidth={2.4} aria-hidden="true" /></a>;
export const glassButton = `inline-flex min-h-[44px] items-center gap-2 rounded-full pl-3.5 pr-4 text-[15px] font-bold ${pressable}`;
export const GlassLink = ({ href, icon: I, children }: { href: string; icon: LucideIcon; children: ReactNode }) => <a href={href} className={glassButton} style={glass}><I size={17} aria-hidden="true" />{children}</a>;

type Picture = { cover: string; photo_path: string | null };
export function Cover({ picture, local, hour, height, back, to, action, ball = false, children }: {
  picture: Picture; /** A photo that is not uploaded yet. */ local?: string; hour?: number; height: number; back: string; to: string; action?: ReactNode; ball?: boolean; children: ReactNode;
}) {
  return <div className={`relative overflow-hidden text-white ${bleed}`} style={{ minHeight: height }}>
    <Art cover={picture.cover} photo={picture.photo_path} hour={hour} local={local} />
    <div className="absolute inset-0" style={{ background: SHADE }} />{ball && <span className="absolute right-[12%] top-[24%]"><Ball size={56} className="serve" /></span>}
    <div className="relative flex flex-col justify-between gap-16 px-4 pb-12 pt-3 md:px-6" style={{ minHeight: height }}><div className="flex items-center justify-between gap-3"><BackButton href={back} to={to} />{action}</div><div className="min-w-0">{children}</div></div></div>;
}
/** The page under a cover, lifted over its edge. */
export const Page = ({ children }: { children: ReactNode }) => <div className="relative -mx-4 -mt-7 space-y-8 rounded-t-[28px] px-4 pt-6 md:-mx-6 md:px-6" style={{ background: PAGE_BG }}>{children}</div>;
export const Head = ({ children, note }: { children: ReactNode; note?: ReactNode }) => <div className="flex items-baseline justify-between gap-3 pb-3"><Big as="h2" size={30} style={{ color: INK }}>{children}</Big>{note != null && <span className="shrink-0 text-[15px] font-semibold" style={{ color: INK_2 }}>{note}</span>}</div>;
export const Privacy = ({ open }: { open: boolean }) => { const I = open ? Globe : Lock; return <span className="inline-flex items-center gap-1.5 whitespace-nowrap align-bottom"><I size={15} strokeWidth={2.4} aria-hidden="true" />{open ? "Open" : "Private"}</span>; };
export const outline = `flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full px-4 text-base font-extrabold ${pressable}`;
export const outlineStyle: CSSProperties = { border: `1px solid ${LINE_STRONG}`, color: INK };
export const Outline = ({ href, icon: I, children }: { href: string; icon: LucideIcon; children: ReactNode }) => <a href={href} className={outline} style={outlineStyle}><I size={20} strokeWidth={2.4} aria-hidden="true" />{children}</a>;

/** For a page that is gone, or not for this person. */
export const Gone = ({ text, back = "#/players", title = "Not available" }: { text: string; back?: string; title?: string }) => <div className="space-y-4"><Big as="h1" size={52} style={{ color: INK }}>{title}</Big><Quiet>{text}</Quiet><LinkButton href={back}>Go back</LinkButton></div>;
export const Loading = () => <p className="text-sm" style={{ color: INK_2 }}>Loading…</p>;

/* ── Events and clubs as pictures ── */
/** Play days from before events had names are open play. */
export const eventName = (e: { name: string | null }) => e.name ?? "Open play";
export const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export const whenText = (e: { starts_at: string; ends_at: string | null }) => `${dayLabel(e.starts_at)}${e.ends_at ? ` to ${clock(e.ends_at)}` : ""}`;
/** Where you stand with an event, in a few words. */
export function partText(e: EventCard): string {
  if (e.is_queuemaster) return "You're a queuemaster";
  switch (e.my_status) {
    case "going": return "You're going";
    case "waitlist": return `${ordinal(Number(e.waitlist_place))} on the waitlist`;
    case "invited": return "You're invited";
    case "asked": return "Waiting for an answer";
    default: return "";
  }
}
const seats = (e: EventCard) => !e.player_limit ? `${e.going} going` : e.going >= e.player_limit ? `Full, ${e.waiting} waiting` : `${count(e.player_limit - e.going, "spot")} left`;

/** An event as a poster. The sky is the sky at its start time. */
export function Poster({ e, big = false, club = true }: { e: EventCard; big?: boolean; club?: boolean }) {
  const part = partText(e), d = new Date(e.starts_at);
  return <a href={`#/play/${e.id}`} className={`relative flex overflow-hidden rounded-[28px] text-white ${pressable}`} style={{ minHeight: big ? 420 : 196 }}>
    <Art cover={e.cover} photo={e.photo_path} hour={hourOf(e.starts_at)} /><span className="absolute inset-0" style={{ background: SHADE }} />{big && <span className="absolute right-[11%] top-[16%]"><Ball size={54} className="serve" /></span>}
    <span className="relative flex w-full min-w-0 flex-col justify-between gap-6 p-5"><span className="flex items-start justify-between gap-3"><span className="min-w-0 text-[15px] font-bold" style={{ textShadow: "0 1px 8px rgb(0 0 0/.6)" }}>{club && e.club}</span>
        {!big && <span className="shrink-0 rounded-[14px] px-3 pb-2 pt-1.5 text-center" style={{ background: "#f6efd9", color: "#121a15" }}><span className="block text-[13px] font-bold leading-tight">{d.toLocaleDateString(undefined, { weekday: "short" })}</span><Big size={30}>{d.getDate()}</Big></span>}</span>
      <span className="block min-w-0"><Big size={big ? 64 : 38} as="b" className="break-words">{eventName(e)}</Big><span className={`mt-3 block font-semibold ${big ? "text-[17px]" : "text-[15px]"}`}>{big ? whenText(e) : dayLabel(e.starts_at)}</span>
        <span className="mt-3 flex items-center justify-between gap-3"><Faces people={e.faces} total={e.going} max={big ? 5 : 4} size={big ? 38 : 32} /><span className="ml-auto text-right text-[15px] font-bold" style={{ color: part ? YELLOW_ON_PHOTO : "#fff" }}>{part || seats(e)}</span></span>
        {big && <span className="mt-5 flex min-h-[54px] items-center justify-center rounded-full text-[17px] font-extrabold" style={onYellow}>{e.status === "open" && e.my_status === "going" && !e.checked_in ? "Check in" : "See the event"}</span>}</span></span></a>;
}
/** A club as a tile. */
export function ClubTile({ c }: { c: ClubCard }) {
  const note = c.mine === "requested" ? "Request sent" : c.requests ? `${count(c.requests, "request")} to answer` : "";
  return <a href={`#/clubs/${c.id}`} className={`relative flex min-h-[212px] min-w-0 overflow-hidden rounded-[24px] text-white ${pressable}`}><Art cover={c.cover} photo={c.photo_path} /><span className="absolute inset-0" style={{ background: SHADE }} />
    <span className="relative mt-auto block w-full min-w-0 p-4"><Big size={29} as="b" className="break-words">{c.name}</Big><span className="mt-1.5 block text-[15px] font-semibold" style={{ color: note ? YELLOW_ON_PHOTO : "#fff" }}>{note || count(c.members, "member")}</span></span></a>;
}

/* ── People ── */
export const people = "grid grid-cols-4 gap-x-2 gap-y-5 md:grid-cols-6";
/** One person in a grid of faces. */
export function Person({ id, name, me = false, note, ok, strong, onClick, label, disabled }: { id: string; name: string; me?: boolean; note: string; ok?: boolean; strong?: boolean; onClick?: () => void; label?: string; disabled?: boolean }) {
  const inner = <><Face name={name} id={id} size={64} me={me} ok={ok} /><span className="mt-2.5 block w-full truncate text-[15px] font-bold leading-tight" style={{ color: INK }}>{me ? "You" : firstName(name)}</span><span className={`block w-full text-[13px] leading-tight ${strong ? "font-bold" : ""}`} style={{ color: strong ? ACCENT_INK : INK_2 }}>{note}</span></>;
  return <li className="min-w-0">{onClick ? <button type="button" aria-label={label} disabled={disabled} onClick={onClick} className={`grid w-full justify-items-center text-center ${pressable}`}>{inner}</button> : <div className="grid justify-items-center text-center">{inner}</div>}</li>;
}
/** "Dan, Fay and Marco". */
export const listNames = (ps: readonly { name: string }[]) => ps.map((p) => firstName(p.name)).join(", ").replace(/, ([^,]*)$/, " and $1");
