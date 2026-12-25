import { useCallback, useRef, useState, type PointerEvent } from "react";
import { useParams } from "react-router";
import { Check, X } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { answerRequest, getClub, listClubMembers, listClubRequests, type Club, type ClubMember, type ClubRequest } from "../../lib/api/community";
import { LEVEL_LABELS } from "../../lib/api/buddy";
import { firstName } from "../../lib/community/queue";
import { INK, INK_2 } from "../theme";
import { PrimaryButton } from "../shell/primitives";
import { BackLink, LinkButton, Quiet, count, useDo, useLive } from "./shared";
import { Gone, Loading, Photos, hourOf } from "./clubUi";
import { Art, Big, onYellow } from "./scene";
import { Face, Faces } from "./courtUi";

const keyOf = (r: ClubRequest) => `${r.event_id ?? "club"}:${r.player_id}`;
type Data = { club: Club; requests: ClubRequest[]; members: ClubMember[] };

/** Admins answer one person at a time: to join the club, or to come to one event as a guest. */
export default function RequestsPage({ sb }: { sb: SupabaseClient }) {
  const { clubId = "" } = useParams();
  const get = useCallback(async (): Promise<Data> => {
    const [club, requests, members] = await Promise.all([getClub(sb, clubId), listClubRequests(sb, clubId), listClubMembers(sb, clubId)]);
    return { club, requests, members: members.filter((m) => m.status === "active") };
  }, [sb, clubId]);
  const { data, error, load } = useLive(get);
  const { act, toast } = useDo(load);
  // Answered cards go right away; one that could not be saved comes back.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const mark = (k: string, on: boolean) => setGone((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; });
  if (!data) return error ? <Gone text={error} back={`#/clubs/${clubId}`} /> : <Loading />;
  const { club, members } = data, asks = data.requests.filter((r) => !gone.has(keyOf(r)));
  const answer = (r: ClubRequest, yes: boolean) => {
    const k = keyOf(r), f = firstName(r.display_name);
    mark(k, true);
    void act(() => answerRequest(sb, clubId, r, yes ? "accept" : "decline"), yes ? r.event_id ? `${f} can come` : `${f} is in` : `${f} declined`,
      async () => { await answerRequest(sb, clubId, r, "undo"); mark(k, false); }).then((ok) => { if (!ok) mark(k, false); });
  };
  return <Photos sb={sb} ids={[...asks.map((r) => r.player_id), ...members.slice(-6).map((m) => m.player_id)]}><div className="space-y-5"><div><BackLink href={`#/clubs/${clubId}`}>{club.name}</BackLink><div className="mt-1 flex items-end justify-between gap-3"><Big as="h1" size={52} style={{ color: INK }}>{asks.length ? "Who gets in?" : "All answered"}</Big>{asks.length > 0 && <span className="pb-1 text-base font-semibold" style={{ color: INK_2 }}>{asks.length} left</span>}</div></div>
    {asks.length ? <Deck key={keyOf(asks[0])} asks={asks} club={club} onAnswer={answer} /> : <div className="space-y-5"><Faces people={members.slice(-6).map((m) => ({ player_id: m.player_id, name: m.display_name }))} size={52} max={6} total={Math.min(members.length, 6)} ring="var(--pp-bg)" /><Quiet>{count(members.length, "member")} now. New requests show up here and on the club page.</Quiet><LinkButton href={`#/clubs/${clubId}`}>Back to the club</LinkButton></div>}{toast}</div></Photos>;
}

/** Swipe right to accept or left to decline, or use the buttons. */
function Deck({ asks, club, onAnswer }: { asks: ClubRequest[]; club: Club; onAnswer: (r: ClubRequest, yes: boolean) => void }) {
  const [top, under] = asks, card = useRef<HTMLDivElement>(null), hold = useRef<{ id: number; x: number; dx: number; v: number; t: number; on: boolean } | null>(null), gone = useRef(false);
  const what = (r: ClubRequest) => r.event_id ? `Wants to come to ${r.event_name ?? "open play"} only, as a guest` : `Wants to join ${club.name}`;
  const put = (dx: number, ms = 0) => { const el = card.current; if (!el) return; el.style.transition = ms ? `transform ${ms}ms cubic-bezier(.23,1,.32,1)` : "none"; el.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
    el.querySelectorAll<HTMLElement>("[data-say]").forEach((x) => { x.style.opacity = String(Math.max(0, Math.min(1, (x.dataset.say === "yes" ? dx : -dx) / 90))); }); };
  const answer = (yes: boolean) => { if (gone.current) return; gone.current = true;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return onAnswer(top, yes);
    put(yes ? innerWidth * 1.3 : -innerWidth * 1.3, 260); window.setTimeout(() => onAnswer(top, yes), 190); };
  const down = (e: PointerEvent<HTMLDivElement>) => { if (hold.current || gone.current || !e.isPrimary || e.button) return; hold.current = { id: e.pointerId, x: e.clientX, dx: 0, v: 0, t: e.timeStamp, on: false }; };
  const drag = (e: PointerEvent<HTMLDivElement>) => { const h = hold.current; if (!h || h.id !== e.pointerId) return; let dx = e.clientX - h.x; if (!h.on) { if (Math.abs(dx) < 10) return; h.on = true; h.x += Math.sign(dx) * 10; dx = e.clientX - h.x; e.currentTarget.setPointerCapture(e.pointerId); }
    h.v = 0.6 * ((dx - h.dx) / Math.max(1, e.timeStamp - h.t)) + 0.4 * h.v; h.dx = dx; h.t = e.timeStamp; put(dx); };
  const up = (e: PointerEvent<HTMLDivElement>) => { const h = hold.current; if (!h || h.id !== e.pointerId) return; hold.current = null; if (!h.on) return; const flick = e.timeStamp - h.t < 80 && Math.abs(h.v) > 0.5 && h.v * h.dx > 0;
    // Letting someone in has to be meant: a long drag, or a quick flick that already went some way.
    if (e.type === "pointerup" && Math.abs(h.dx) > (flick ? 80 : 130)) answer(h.dx > 0); else put(0, 260); };
  const face = (r: ClubRequest) => <><Art cover={club.cover} photo={club.photo_path} hour={r.starts_at ? hourOf(r.starts_at) : undefined} /><span className="absolute inset-0" style={{ background: "linear-gradient(to top, rgb(7 15 10/.95) 0%, rgb(7 15 10/.82) 36%, rgb(7 15 10/.15) 75%)" }} />
    <span className="relative flex h-full flex-col items-center justify-end p-5 text-center"><Face name={r.display_name} id={r.player_id} size={140} ring="#fff" /><Big as="h2" size={46} className="mt-5 max-w-full break-words">{r.display_name}</Big><span className="mt-1.5 text-base font-semibold">{LEVEL_LABELS[r.level]} on their profile</span><span className="mt-3 text-base font-medium leading-snug">{what(r)}</span>{r.note && <span className="mt-1 line-clamp-3 text-base font-medium leading-snug">“{r.note}”</span>}</span></>;
  return <div className="mx-auto max-w-md"><div className="relative h-[420px]">{under && <div aria-hidden="true" className="absolute inset-0 overflow-hidden rounded-[28px] text-white" style={{ transform: "translateY(12px) scale(.95)" }}>{face(under)}<span className="absolute inset-0" style={{ background: "rgb(7 15 10/.45)" }} /></div>}
      <div ref={card} role="group" aria-label={`${top.display_name}. ${what(top)}`} onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up} className="absolute inset-0 cursor-grab touch-pan-y select-none overflow-hidden rounded-[28px] text-white active:cursor-grabbing" style={{ boxShadow: "0 14px 34px rgb(0 0 0/.3)" }}>{face(top)}
        {([["yes", "Accept", "left-4 -rotate-6"], ["no", "Decline", "right-4 rotate-6"]] as const).map(([k, l, pos]) => <span key={k} data-say={k} aria-hidden="true" className={`absolute top-6 rounded-[14px] px-4 pb-2.5 pt-2 ${pos}`} style={{ opacity: 0, ...(k === "yes" ? onYellow : { background: "#fff", color: "#16271e" }) }}><Big size={32}>{l}</Big></span>)}</div></div>
    <div className="mt-8 grid grid-cols-2 gap-3"><PrimaryButton tone="light" aria-label={`Decline ${top.display_name}`} className="gap-2" onClick={() => answer(false)}><X size={20} strokeWidth={3} aria-hidden="true" />Decline</PrimaryButton><PrimaryButton aria-label={`Accept ${top.display_name}`} className="gap-2" onClick={() => answer(true)}><Check size={20} strokeWidth={3} aria-hidden="true" />Accept</PrimaryButton></div>
    <p className="mt-4 text-center text-[15px]" style={{ color: INK_2 }}>Swipe the card, or use the buttons.</p></div>;
}
