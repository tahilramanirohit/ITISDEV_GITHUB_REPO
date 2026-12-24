import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createLeveling, createRoundRobin, finishCompetition, type DayCompetition, type PlayDay } from "../../lib/api/community";
import type { GameFormat } from "../../lib/community/queue";
import { INK, INK_2 } from "../theme";
import { Chip, PrimaryButton, fieldStyle, labelClass, labelStyle } from "../shell/primitives";
import { FlatRow, FlatTitle, flatLine, flatRow } from "../shell/flat";
import { Quiet, SmallButton, TextButton, count, formatText } from "./shared";

/** One round robin in a list. */
export function CompetitionRow({ competition: c, when }: { competition: DayCompetition; when?: string }) {
  const state = c.status === "live" ? "Playing now" : c.status === "finished" ? "Finished" : c.joined ? "You're signed up" : "Sign-up is open";
  return <FlatRow title={c.name} detail={[when, c.play_format && formatText(c.play_format), count(c.players, "player"), state].filter(Boolean).join(" · ")} href={`#/competition/${c.id}`} />;
}

/** Organizers turn leveling games on and add round robins; the queuemaster sees what is there. */
export function CompetitionsSection({ sb, day, busy, act }: { sb: SupabaseClient; day: PlayDay; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  if (!day.competitions) return null; // before database update 22
  const leveling = day.competitions.find((c) => c.kind === "leveling" && c.status === "live");
  const robins = day.competitions.filter((c) => c.kind === "round_robin" && c.status !== "live");
  if (!day.is_organizer && !leveling && !robins.length) return null;
  return <section aria-label="Friendly competitions">
    <FlatTitle>Friendly competitions</FlatTitle>
    <div className={flatRow} style={flatLine}>
      <span className="min-w-0"><b className="block text-base" style={{ color: INK }}>Leveling games {leveling ? "are on" : "are off"}</b>
        <span className="block text-[15px] leading-snug" style={{ color: INK_2 }}>{leveling ? "Competition games from the queue count toward club levels." : "Turn on to let competition games suggest level changes."}</span></span>
      {day.is_organizer && <SmallButton disabled={busy} label={`Turn leveling games ${leveling ? "off" : "on"}`} onClick={() => void act(() => leveling ? finishCompetition(sb, leveling.id) : createLeveling(sb, day.id))}>{leveling ? "Turn off" : "Turn on"}</SmallButton>}
    </div>
    {robins.map((c) => <CompetitionRow key={c.id} competition={c} />)}
    {day.is_organizer && (adding ? <RoundRobinForm busy={busy} onCancel={() => setAdding(false)} onSave={(name, format) => {
      let id = "";
      void act(async () => { id = await createRoundRobin(sb, day.id, name, format); }).then((ok) => { if (ok) navigate(`/competition/${id}`); });
    }} /> : <TextButton onClick={() => setAdding(true)}>Add a round robin</TextButton>)}
  </section>;
}

function RoundRobinForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (name: string, format: GameFormat) => void; onCancel: () => void }) {
  const [name, setName] = useState(() => `${new Date().toLocaleDateString(undefined, { month: "long" })} round robin`);
  const [format, setFormat] = useState<GameFormat>("doubles");
  return <form className="mt-3 space-y-4" aria-label="Add a round robin" onSubmit={(e: FormEvent) => { e.preventDefault(); if (name.trim()) onSave(name.trim(), format); }}>
    <label className="block"><span className={labelClass} style={labelStyle}>Name</span>
      <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className="min-h-[52px] w-full min-w-0 rounded-[14px] px-3 text-base" style={fieldStyle} /></label>
    <div><p className={labelClass} style={labelStyle}>Format</p>
      <div className="flex gap-2">{(["doubles", "singles"] as const).map((f) => <Chip key={f} selected={format === f} onClick={() => setFormat(f)}>{formatText(f)}</Chip>)}</div>
      <div className="mt-2"><Quiet>{format === "doubles" ? "Players sign up alone and get a new partner every round." : "Everyone plays everyone once."}</Quiet></div></div>
    <PrimaryButton type="submit" disabled={busy || !name.trim()} className="w-full">{busy ? "Saving…" : "Open sign-up"}</PrimaryButton>
    <TextButton onClick={onCancel}>Cancel</TextButton>
  </form>;
}
