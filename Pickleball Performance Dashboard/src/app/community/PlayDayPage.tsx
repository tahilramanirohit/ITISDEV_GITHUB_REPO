import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { communityErrorText, getPlayDay, type PlayDay } from "../../lib/api/community";
import { INK_2 } from "../theme";
import { Notice, SegmentedTabs, tabPanelProps } from "../shell/primitives";
import { announceBuddyChange } from "../buddy/useBuddyBadge";
import { BackLink, count, dayLabel } from "./shared";
import { PlayPanel } from "./PlayPanel";
import { RunPanel } from "./RunPanel";

const REFRESH_MS = 6_000;

/** One play day, kept up to date while the screen is open: the player's own place, and the controls for whoever runs it. */
export default function PlayDayPage({ sb, userId }: { sb: SupabaseClient; userId: string }) {
  const { dayId = "" } = useParams();
  const [day, setDay] = useState<PlayDay | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<"play" | "run" | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const run = ++latest.current;
    try {
      const next = await getPlayDay(sb, dayId);
      // A slower, older answer never replaces a newer one.
      if (run === latest.current) { setDay(next); setError(""); }
    } catch (e) {
      if (run === latest.current) setError(communityErrorText(e instanceof Error ? e.message : String(e)));
    }
  }, [sb, dayId]);
  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { latest.current++; window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [load]);

  const called = !!day?.games.some((g) => g.status === "called" && g.players.some((p) => p.player_id === userId));
  useEffect(() => {
    announceBuddyChange();
    if (called) try { navigator.vibrate?.([120, 60, 120]); } catch { /* not supported */ }
  }, [called]);

  if (!day) return <><BackLink href="#/players">Community</BackLink>
    {error ? <Notice tone="warn">{error}</Notice> : <p className="text-sm" style={{ color: INK_2 }}>Loading…</p>}</>;
  const queuemaster = day.queuemaster_id === userId;
  const shown = queuemaster ? "run" : !day.can_run ? "play" : view ?? (called || day.queue.some((q) => q.player_id === userId) ? "play" : "run");
  return <div className="space-y-5">
    <div>
      <BackLink href={`#/clubs/${day.community_id}`}>{day.club}</BackLink>
      <p className="text-[15px]" style={{ color: INK_2 }}>{dayLabel(day.starts_at)} · {count(day.court_count, "court")}{day.queuemaster_name && !queuemaster ? ` · Queuemaster: ${day.queuemaster_name}` : ""}</p>
    </div>
    {error && <Notice tone="warn">Could not refresh. Showing the last update. {error}</Notice>}
    {day.can_run && !queuemaster && <SegmentedTabs label="Play day" idBase="day" value={shown} onChange={setView}
      tabs={[{ value: "run", label: "Run the day" }, { value: "play", label: "Play" }]} />}
    <div {...(day.can_run && !queuemaster ? tabPanelProps("day", shown) : {})} className="outline-none">
      {shown === "run" ? <RunPanel sb={sb} day={day} userId={userId} reload={load} /> : <PlayPanel sb={sb} day={day} userId={userId} reload={load} />}
    </div>
  </div>;
}
