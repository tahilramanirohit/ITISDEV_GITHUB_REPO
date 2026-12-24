import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createLeveling, createRoundRobin, finishCompetition, type DayCompetition, type PlayDay } from "../../lib/api/community";
import type { GameFormat } from "../../lib/community/queue";
import { ChevronRight, Plus, Trophy } from "lucide-react";
import { ACTION, INK, INK_2, INK_3, LINE, ON_ACTION, SURFACE_2 } from "../theme";
import { Chip, PreferenceSwitch, PrimaryButton, fieldStyle, labelClass, labelStyle, pressable } from "../shell/primitives";
import { FlatTitle, flatLine, flatRow } from "../shell/flat";
import { Quiet, TextButton, count, formatText } from "./shared";
import { Panel } from "./courtUi";

/** One round robin in a list. */
export function CompetitionRow({ competition: c, when }: { competition: DayCompetition; when?: string }) {
  const state = c.status === "live" ? "Playing now" : c.status === "finished" ? "Finished" : c.joined ? "You're signed up" : "Sign-up is open";
  const live = c.status === "live";
  return <a href={`#/competition/${c.id}`} className={`flex min-h-[72px] items-center gap-3 rounded-[18px] px-4 py-3 ${pressable}`} style={{ background: "var(--pp-surface)", border: `1px solid ${LINE}` }}>
    <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-full" style={live ? { background: ACTION, color: ON_ACTION } : { background: SURFACE_2, color: INK }}><Trophy size={20} strokeWidth={2.25} /></span>
    <span className="min-w-0 flex-1"><b className="block text-base leading-snug" style={{ color: INK }}>{c.name}</b>
      <span className="block text-sm leading-snug" style={{ color: INK_2 }}>{[state, when, c.play_format && formatText(c.play_format), count(c.players, "player")].filter(Boolean).join(" · ")}</span></span>
    <ChevronRight size={20} aria-hidden="true" className="shrink-0" style={{ color: INK_3 }} /></a>;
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
    <Panel className="py-1!">
      {day.is_organizer ? <PreferenceSwitch label="Leveling games" detail="Competition games from the queue suggest level changes. You decide each one." checked={!!leveling} disabled={busy}
          onChange={() => void act(() => leveling ? finishCompetition(sb, leveling.id) : createLeveling(sb, day.id))} />
        : <div className="py-3"><b className="block text-base" style={{ color: INK }}>Leveling games are {leveling ? "on" : "off"}</b>{leveling && <Quiet>Competition games from the queue count toward club levels.</Quiet>}</div>}
      {day.is_organizer && !adding && <button type="button" onClick={() => setAdding(true)} className={`${flatRow} ${pressable}`} style={flatLine}>
        <b className="text-base" style={{ color: INK }}>Add a round robin</b><Plus size={22} aria-hidden="true" style={{ color: INK }} /></button>}
      {adding && <div className="border-t pb-3 pt-1" style={flatLine}><RoundRobinForm busy={busy} onCancel={() => setAdding(false)} onSave={(name, format) => {
        let id = "";
        void act(async () => { id = await createRoundRobin(sb, day.id, name, format); }).then((ok) => { if (ok) navigate(`/competition/${id}`); });
      }} /></div>}
    </Panel>
    {robins.length > 0 && <div className="mt-3 space-y-3">{robins.map((c) => <CompetitionRow key={c.id} competition={c} />)}</div>}
  </section>;
}

function RoundRobinForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (name: string, format: GameFormat) => void; onCancel: () => void }) {
  const [name, setName] = useState(() => `${new Date().toLocaleDateString(undefined, { month: "long" })} round robin`);
  const [format, setFormat] = useState<GameFormat>("doubles");
  return <form className="mt-3 space-y-4" aria-label="Add a round robin" onSubmit={(e: FormEvent) => { e.preventDefault(); if (name.trim()) onSave(name.trim(), format); }}>
    <label className="block"><span className={labelClass} style={labelStyle}>Name</span>
      <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className="min-h-[52px] w-full min-w-0 rounded-[14px] px-3 text-base" style={fieldStyle} /></label>
    <div><p className={labelClass} style={labelStyle}>Format</p>
      <div className="grid grid-cols-2 gap-2">{(["doubles", "singles"] as const).map((f) => <Chip key={f} className="justify-center" selected={format === f} onClick={() => setFormat(f)}>{formatText(f)}</Chip>)}</div>
      <div className="mt-2"><Quiet>{format === "doubles" ? "Players sign up alone and get a new partner every round." : "Everyone plays everyone once."}</Quiet></div></div>
    <PrimaryButton type="submit" disabled={busy || !name.trim()} className="w-full">{busy ? "Saving…" : "Open sign-up"}</PrimaryButton>
    <TextButton onClick={onCancel}>Cancel</TextButton>
  </form>;
}
