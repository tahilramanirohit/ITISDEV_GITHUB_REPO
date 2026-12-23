import { useEffect, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ChevronDown, Target, Trophy, User, Users } from "lucide-react";
import { createSession, type NewSession } from "../../lib/api/sessions";
import { friendlyDbError } from "../../lib/api/selfAssessment";
import { getProfile } from "../../lib/api/profile";
import {
  FORMAT_LABELS, sessionKind,
  type MatchResult, type PlayFormat, type SessionContext,
} from "../../lib/api/types";
import { saveOtherPlayers, type OtherPlayer } from "../../lib/api/players";
import { listMyBuddies, type BuddyLink } from "../../lib/api/buddy";
import { matchBuddy, tagBuddiesInGame } from "../../lib/api/gameShares";
import { BORDER, INK, SURFACE_2, WHITE, WHITE_SUB } from "../theme";
import { Chip, Notice, PageHero, PreferenceSwitch, PrimaryButton, Sheet, cardStyle, fieldStyle, labelClass, labelStyle, pressable } from "../shell/primitives";
import { PillTrack } from "../shell/PillTrack";
import { parseGameScore } from "../../lib/coaching/scoreParse";
import { autoSessionTitle, localDate } from "../../lib/coaching/sessionNames";
import { TRACK_LABELS, TRACKS, type Track } from "../../lib/coaching/tracks";

/** Values from a Buddy "Log this session" link; anything malformed is ignored. */
export function buddyPreset(params: URLSearchParams): { name: string; date?: string; context?: SessionContext; format?: PlayFormat; requestId?: string } | null {
  const name = params.get("with")?.trim().slice(0, 80);
  if (!name) return null;
  const date = params.get("date");
  const context = params.get("context");
  const format = params.get("format");
  const requestId = params.get("buddy");
  return {
    requestId: requestId && /^[0-9a-f-]{36}$/i.test(requestId) ? requestId : undefined,
    name,
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
    context: context === "practice" || context === "casual_match" ? context : undefined,
    format: format === "singles" || format === "doubles" ? format : undefined,
  };
}
const ROUNDS = ["Pool play", "Round of 16", "Quarterfinal", "Semifinal", "Final", "Other"];

/** What was played, within each track. Every option keeps the session on its track (see sessionTrack). */
type Choice = "casual" | "leveling" | "tournament" | "practice_game" | "drill" | "wall" | "machine";
type Option = { id: Choice; label: string; context: SessionContext; /** Fixed for solo practice; games ask singles or doubles. */ format?: PlayFormat };
const OPTIONS: Record<Track, Option[]> = {
  competition: [
    { id: "casual", label: "Casual game", context: "casual_match" },
    { id: "leveling", label: "Leveling game", context: "leveling_game" },
    { id: "tournament", label: "Tournament", context: "tournament" },
  ],
  practice: [
    { id: "practice_game", label: "Practice game", context: "practice" },
    { id: "drill", label: "Drills", context: "drill", format: "drill_other" },
    { id: "wall", label: "Wall", context: "practice", format: "wall_practice" },
    { id: "machine", label: "Ball machine", context: "practice", format: "ball_machine" },
  ],
};
const TRACK_ICON: Record<Track, typeof Trophy> = { competition: Trophy, practice: Target };

/** An either/or choice as one bar of options, with an icon on each when given. */
function Segmented<T extends string>({ label, options, value, onChange }: {
  label: string; value: T | null | undefined; onChange: (v: T) => void;
  options: { value: T; label: string; Icon?: typeof Trophy }[];
}) {
  return (
    <PillTrack role="radiogroup" aria-label={label} radius={12} activeIndex={options.findIndex((o) => o.value === value)} className="grid gap-1 rounded-[16px] p-1"
      style={{ background: SURFACE_2, gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const on = o.value === value;
        return <button key={o.value} type="button" role="radio" aria-checked={on} onClick={() => onChange(o.value)}
          className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 py-1.5 text-sm font-bold ${on ? "pill-on" : ""} ${pressable}`}
          style={on ? undefined : { color: INK }}>
          {o.Icon && <o.Icon size={18} aria-hidden="true" />}{o.label}
        </button>;
      })}
    </PillTrack>
  );
}

/** A labelled group of questions in one card. */
function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2.5 rounded-[20px] p-4" style={cardStyle}>
      <h2 className="flex items-baseline justify-between text-base font-extrabold" style={{ color: INK }}>{title}
        {hint && <span className="text-xs font-semibold" style={{ color: WHITE_SUB }}>{hint}</span>}</h2>
      {children}
    </section>
  );
}

export default function NewSessionPage({ sb, userId, trialNoWorker = false }: { sb: SupabaseClient; userId?: string; trialNoWorker?: boolean }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const mode = params.get("mode");
  // "Log this session" from Buddy: the buddy, purpose, format and date arrive in the link.
  const buddy = buddyPreset(params);
  // The session is named and timed automatically from when it's logged; the player can rename it later.
  const [startedAt] = useState(() => new Date());
  const [track, setTrack] = useState<Track>(buddy?.context === "practice" ? "practice" : "competition");
  const [choices, setChoices] = useState<Record<Track, Choice>>({ competition: "casual", practice: "practice_game" });
  const [court, setCourt] = useState<"singles" | "doubles">(buddy?.format === "singles" ? "singles" : "doubles");
  /** After saving, open the feedback (default) or go straight to adding a video. */
  const [thenVideo, setThenVideo] = useState(mode === "video");
  const [mainGoals, setMainGoals] = useState<NewSession["improvement_goals"]>([]);
  const [form, setForm] = useState<{ tournament_name: string; tournament_round: string | null; match_result: MatchResult | null; match_score: string; notes: string }>(
    { tournament_name: "", tournament_round: null, match_result: null, match_score: "", notes: "" });
  const option = OPTIONS[track].find((o) => o.id === choices[track])!;
  const play_format: PlayFormat = option.format ?? court;
  const kind = sessionKind({ session_context: option.context, play_format });
  // In doubles a buddy is your partner; in singles they are your opponent.
  const [partner, setPartner] = useState(buddy && (buddy.format ?? "doubles") === "doubles" ? buddy.name : "");
  const [opponents, setOpponents] = useState([buddy?.format === "singles" ? buddy.name : "", ""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Buddies named as players can see this game on their account (they're asked first).
  const [buddies, setBuddies] = useState<BuddyLink[]>([]);
  const [shareOff, setShareOff] = useState<Set<string>>(new Set());
  useEffect(() => { listMyBuddies(sb).then((b) => setBuddies(b ?? [])).catch(() => {}); }, [sb]);
  const named = [...(play_format === "doubles" ? [partner] : []), ...opponents.slice(0, play_format === "doubles" ? 2 : 1)];
  const buddyMatches = kind === "solo" ? [] : named.map((n) => matchBuddy(n, buddies)).filter((m, i, all): m is { id: string; name: string } =>
    !!m && all.findIndex((x) => x?.id === m.id) === i);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  // Start from what the player told us when they joined; they can still change it.
  useEffect(() => {
    if (!userId) return;
    let active = true;
    getProfile(sb, userId).then((p) => {
      if (!active || !p) return;
      setMainGoals(p.main_goals ?? []);
      if (!mode) setThenVideo(p.default_review_mode === "video");
      // A buddy session keeps the format and track from the link.
      if (buddy) return;
      // Saved default settings win over the onboarding answers.
      const format = p.default_play_format ?? p.usual_format;
      if (format === "singles" || format === "doubles") setCourt(format);
      if (p.default_session_kind === "solo") {
        setTrack("practice");
        setChoices((c) => ({ ...c, practice: OPTIONS.practice.find((o) => o.format && o.format === format)?.id ?? "drill" }));
      } else if (p.default_session_kind === "tournament") setChoices((c) => ({ ...c, competition: "tournament" }));
    }).catch(() => {});
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per player
  }, [sb, userId]);
  // Wall and ball-machine practice has no court view to analyze.
  const canFilm = play_format !== "wall_practice" && play_format !== "ball_machine";
  const when = `${startedAt.toLocaleDateString("en-US", { weekday: "long" })} · ${startedAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const title = autoSessionTitle(startedAt, kind, form.tournament_name);
      const score = form.match_score.trim() || null;
      const s = await createSession(sb, {
        title, session_date: buddy?.date ?? localDate(startedAt), session_context: option.context, play_format,
        performance_scope: "individual", review_mode: canFilm && thenVideo ? "video" : "self", notes: form.notes.trim() || null,
        // The player's focus from joining. Skill scores come from other players, never from here.
        improvement_goals: mainGoals, positioning_rating: null, shot_outcomes_rating: null, shot_technique_rating: null,
        // Tournament name and round only for tournaments; result and score for any game.
        ...(kind === "tournament" ? { tournament_name: form.tournament_name.trim() || null, tournament_round: form.tournament_round } : {}),
        ...(kind !== "solo" && (form.match_result || score) ? { match_result: form.match_result ?? parseGameScore(score ?? "")?.match_result ?? null, match_score: score } : {}),
        // A buddy session keeps the date from the link; otherwise play started now.
        ...(buddy?.date ? {} : { actual_start_at: startedAt.toISOString() }),
        // Logged from a buddy session: link it so Progress can count games with buddies.
        ...(buddy?.requestId ? { buddy_request_id: buddy.requestId } : {}),
      });
      const players: OtherPlayer[] = kind === "solo" ? [] : [
        ...(play_format === "doubles" ? [{ role: "partner" as const, display_name: partner }] : []),
        ...opponents.slice(0, play_format === "doubles" ? 2 : 1).map((name) => ({ role: "opponent" as const, display_name: name })),
      ];
      if (players.some((p) => p.display_name.trim())) {
        // Names are a convenience: the session is already saved, so a failure here does not block it.
        await saveOtherPlayers(sb, s.id, players).catch(() => {});
      }
      const shareWith = buddyMatches.filter((m) => !shareOff.has(m.id)).map((m) => m.id);
      // Sharing is a bonus: a failure here never blocks the saved game.
      if (shareWith.length) await tagBuddiesInGame(sb, s.id, shareWith).catch(() => {});
      navigate(`/sessions/${s.id}${canFilm && thenVideo ? "?tab=video" : ""}`);
    } catch (err) {
      setError(friendlyDbError(err instanceof Error ? err.message : String(err)));
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHero eyebrow={when} title="What did you play?" />
      <Sheet>
      <div className="space-y-4 lg:mx-auto lg:max-w-3xl">
        <Segmented label="Practice or competition" value={track} onChange={setTrack}
          options={TRACKS.map((t) => ({ value: t, label: TRACK_LABELS[t], Icon: TRACK_ICON[t] }))} />

        <Group title="Type">
          <div role="group" aria-label="Type" className="flex flex-wrap gap-2">
            {OPTIONS[track].map((o) => <Chip key={o.id} selected={option.id === o.id} onClick={() => setChoices((c) => ({ ...c, [track]: o.id }))}>{o.label}</Chip>)}
          </div>
          {!option.format && <Segmented label="Format" value={court} onChange={setCourt}
            options={(["singles", "doubles"] as const).map((f) => ({ value: f, label: FORMAT_LABELS[f], Icon: f === "singles" ? User : Users }))} />}
          {kind === "tournament" && <div className="space-y-2.5 pt-1">
            <div>
              <label className={labelClass} style={labelStyle} htmlFor="tournament-name">Tournament</label>
              <input id="tournament-name" maxLength={120} value={form.tournament_name} onChange={(e) => set("tournament_name", e.target.value)}
                placeholder="e.g. Manila Open 2026" className="w-full rounded-[16px] px-4 py-3 text-base" style={fieldStyle} />
            </div>
            <div>
              <p className={labelClass} style={labelStyle}>Round</p>
              <div className="flex flex-wrap gap-2">{ROUNDS.map((r) => <Chip key={r} selected={form.tournament_round === r} onClick={() => set("tournament_round", form.tournament_round === r ? null : r)}>{r}</Chip>)}</div>
            </div>
          </div>}
        </Group>

        {kind !== "solo" && <Group title="Result" hint="optional">
          <Segmented label="Result" value={form.match_result} onChange={(r) => set("match_result", form.match_result === r ? null : r)}
            options={(["win", "loss"] as MatchResult[]).map((r) => ({ value: r, label: r === "win" ? "Won" : "Lost" }))} />
          <div>
            <label className={labelClass} style={labelStyle} htmlFor="score">Score by game</label>
            <input id="score" maxLength={40} value={form.match_score} onChange={(e) => set("match_score", e.target.value)}
              placeholder="11-7, 9-11, 11-5" className="w-full min-w-0 rounded-[16px] px-4 py-3 text-base" style={fieldStyle} />
          </div>
        </Group>}

        {kind !== "solo" && <Group title="Who played" hint="optional">
          <div className="grid gap-2 sm:grid-cols-2">
            {play_format === "doubles" && <input aria-label="Partner name" maxLength={80} value={partner} onChange={(e) => setPartner(e.target.value)}
              placeholder="Partner" className="w-full rounded-[16px] px-4 py-3 text-base sm:col-span-2" style={fieldStyle} />}
            {opponents.slice(0, play_format === "doubles" ? 2 : 1).map((name, i) => <input key={i} aria-label={`Opponent ${i + 1} name`} maxLength={80} value={name}
              onChange={(e) => setOpponents((o) => o.map((v, j) => j === i ? e.target.value : v))}
              placeholder={play_format === "doubles" ? `Opponent ${i + 1}` : "Opponent"} className="w-full rounded-[16px] px-4 py-3 text-base" style={fieldStyle} />)}
          </div>
          {buddyMatches.length > 0 && <div className="rounded-[16px] px-4" style={{ background: WHITE, border: `1px solid ${BORDER}` }}>
            {buddyMatches.map((m) => <PreferenceSwitch key={m.id} label={`Share this game with ${m.name}`}
              detail={`${m.name.split(" ")[0]} is your buddy. They'll be asked to add it, with any video and analysis, to their Sessions.`}
              checked={!shareOff.has(m.id)} onChange={() => setShareOff((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })} />)}
          </div>}
          <p className="text-sm" style={{ color: WHITE_SUB }}>Names stay private to you.</p>
        </Group>}

        <details className="group rounded-[20px]" style={{ ...cardStyle, borderStyle: "dashed" }}>
          <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-2 px-4 text-base font-extrabold" style={{ color: INK }}>
            Notes
            <span className="flex items-center gap-1 text-sm font-semibold" style={{ color: WHITE_SUB }}>optional
              <ChevronDown size={16} aria-hidden="true" className="transition-transform group-open:rotate-180 motion-reduce:transition-none" /></span>
          </summary>
          <div className="px-4 pb-4">
            <textarea aria-label="Notes" rows={2} maxLength={2000} value={form.notes} onChange={(e) => set("notes", e.target.value)}
              placeholder="Where you played, anything to remember" className="w-full rounded-[16px] px-4 py-3 text-base" style={fieldStyle} />
          </div>
        </details>

        {canFilm && <div className="rounded-[20px] px-4" style={cardStyle}>
          <PreferenceSwitch label="Add a video next" detail={trialNoWorker ? "Video analysis is paused on this public trial." : "Or add one later from the game."}
            checked={thenVideo} onChange={() => setThenVideo(!thenVideo)} />
        </div>}

        {error && <Notice tone="error">{error}</Notice>}
        <div className="sticky bottom-24 z-10 lg:static">
          <PrimaryButton type="button" className="w-full" disabled={busy} onClick={() => void submit()}>
            {busy ? "Saving…" : canFilm && thenVideo ? "Save and add video" : "Save and get feedback"}
          </PrimaryButton>
        </div>
        <p className="text-center text-xs" style={{ color: WHITE_SUB }}>Named "{autoSessionTitle(startedAt, kind, form.tournament_name)}" automatically. You can rename it later.</p>
      </div>
      </Sheet>
    </div>
  );
}
