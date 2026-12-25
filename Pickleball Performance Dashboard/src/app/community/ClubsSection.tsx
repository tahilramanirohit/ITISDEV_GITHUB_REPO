import { useCallback, useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { findClubs, listEvents, listClubMatches, listMyClubs, type ClubCard, type ClubMatch, type EventCard } from "../../lib/api/community";
import { INK, LINE_STRONG } from "../theme";
import { Card, PrimaryButton, pressable } from "../shell/primitives";
import { Quiet } from "./shared";
import { MatchInvite } from "./ClubMatchParts";
import { ClubTile, Head, Outline, Photos, Poster } from "./clubUi";

type Data = { clubs: ClubCard[]; events: EventCard[]; others: ClubCard[]; invites: ClubMatch[] };
/**
 * The player's events and clubs at the top of the Community tab. Shows nothing before database
 * update 23, so partners, Find and Shared keep working as before.
 */
export function ClubsSection({ sb, adult, onConfirmAge }: { sb: SupabaseClient; adult: boolean; onConfirmAge: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const load = useCallback(async () => {
    const clubs = await listMyClubs(sb);
    if (!clubs) return setData(null);
    const joined = clubs.some((c) => c.mine !== "requested");
    const [events, all, matches] = await Promise.all([listEvents(sb).catch(() => []), adult && !joined ? findClubs(sb, "").catch(() => []) : [],
      Promise.all(clubs.filter((c) => c.mine === "creator" || c.mine === "admin").map((c) => listClubMatches(sb, c.id)))]);
    setData({ clubs, events, others: all.filter((c) => !c.mine).slice(0, 4), invites: matches.flat().filter((m) => m.side === "b" && m.rival_answer === "waiting") });
  }, [sb, adult]);
  useEffect(() => { void load(); }, [load]);

  if (!data) return null;
  const { clubs, events, others, invites } = data, [first, ...later] = events;
  if (!adult && !clubs.length && !events.length) return <Card>
    <h2 className="text-xl font-extrabold" style={{ color: INK }}>Find your people</h2>
    <Quiet>Join a club to come to its events and play. Clubs are for players 18 and older.</Quiet>
    <PrimaryButton tone="light" className="mt-3 w-full" onClick={onConfirmAge}>Confirm your age</PrimaryButton>
  </Card>;

  return <Photos sb={sb} ids={events.flatMap((e) => e.faces.map((f) => f.player_id))}><section aria-label="Your clubs" className="space-y-8">
    {invites.map((m) => <MatchInvite key={m.id} m={m} />)}
    {first && <div><Head>{new Date(first.starts_at).toDateString() === new Date().toDateString() ? "Game day" : "Next up"}</Head><Poster e={first} big /></div>}
    {later.length > 0 && <div><Head>Coming up</Head><ul className="space-y-3">{later.map((e) => <li key={e.id}><Poster e={e} /></li>)}</ul></div>}
    {clubs.length > 0 && <div><Head>Your clubs</Head><div className="grid grid-cols-2 gap-3 md:grid-cols-3">{clubs.map((c) => <ClubTile key={c.id} c={c} />)}
      {clubs.length === 1 && <a href="#/clubs/find" className={`grid min-h-[212px] content-center justify-items-center gap-3 rounded-[24px] ${pressable}`} style={{ border: `2px dashed ${LINE_STRONG}`, color: INK }}><Search size={30} strokeWidth={2.2} aria-hidden="true" /><b className="text-base">Find a club</b></a>}</div></div>}
    {others.length > 0 && <div><Head>Clubs you can join</Head><div className="grid grid-cols-2 gap-3 md:grid-cols-4">{others.map((c) => <ClubTile key={c.id} c={c} />)}</div></div>}
    {clubs.length === 1 ? <Outline href="#/clubs/new" icon={Plus}>Create a club</Outline>
      : <div className="grid grid-cols-2 gap-3"><Outline href="#/clubs/find" icon={Search}>Find a club</Outline><Outline href="#/clubs/new" icon={Plus}>Create a club</Outline></div>}
  </section></Photos>;
}
