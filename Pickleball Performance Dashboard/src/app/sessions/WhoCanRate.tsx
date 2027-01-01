import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listMyBuddies, type BuddyLink } from "../../lib/api/buddy";
import { listGameTags, matchBuddy, tagBuddiesInGame, type GameTag } from "../../lib/api/gameShares";
import type { OtherPlayer } from "../../lib/api/players";
import { ACCENT_INK, ACTION, INK, INK_2, LINE, ON_ACTION } from "../theme";
import { Card, Notice, pressable } from "../shell/primitives";

/**
 * The people named in this game who can rate it and correct its video: buddies who say they played.
 * Partner or opponent makes no difference.
 */
export function WhoCanRate({ sb, sessionId, players, queueGame = false, clubVideo }: {
  sb: SupabaseClient; sessionId: string; players: OtherPlayer[];
  /** From a club queue: everyone who played can already rate, so asking a buddy only adds the video. */ queueGame?: boolean;
  /** Whether everyone from the club game can also watch and correct the video. Undefined before update 25. */ clubVideo?: boolean;
}) {
  const [buddies, setBuddies] = useState<BuddyLink[] | null>(null);
  const [tags, setTags] = useState<GameTag[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    void Promise.all([listMyBuddies(sb).catch(() => []), listGameTags(sb, sessionId)]).then(([b, t]) => { setBuddies(b ?? []); setTags(t); });
  }, [sb, sessionId]);
  useEffect(load, [load]);
  // Everyone from the club game can already rate, watch and correct, so there is nobody left to ask.
  if (!buddies || !tags || !players.length || (queueGame && clubVideo)) return null;
  async function invite(id: string) {
    setBusy(true); setError("");
    try { await tagBuddiesInGame(sb, sessionId, [id]); load(); }
    catch (e) { setError(e instanceof Error ? e.message.replace(/^game shares:\s*/, "") : String(e)); }
    finally { setBusy(false); }
  }
  return <Card>
    <h2 className="text-base font-bold" style={{ color: INK }}>{queueGame ? "Share this game" : "Who can rate this game"}</h2>
    <p className="mt-0.5 text-sm" style={{ color: INK_2 }}>{queueGame ? clubVideo === false ? "The video is off for club players. You can still share it with a buddy who played, so they can watch and suggest corrections." : "Everyone who played can already rate you. Share it with a buddy so they also see the video and can suggest corrections." : "Partners and opponents who played. They also see the video and can suggest corrections."}</p>
    {error && <div className="mt-2"><Notice tone="error">{error}</Notice></div>}
    <ul className="mt-2">
      {players.map((p, i) => {
        const buddy = matchBuddy(p.display_name, buddies);
        const tag = buddy ? tags.find((t) => t.tagged_id === buddy.id) : undefined;
        return <li key={`${p.display_name}-${i}`} className="flex min-h-[56px] items-center justify-between gap-3 border-t py-2" style={{ borderColor: LINE }}>
          <p className="min-w-0 text-[15px]"><b className="block truncate" style={{ color: INK }}>{p.display_name}</b>
            <span className="block text-sm" style={{ color: INK_2 }}>{!buddy ? queueGame ? "Can rate you" : "Not one of your buddies yet" : tag?.status === "accepted" ? "Can rate and correct"
              : tag?.status === "pending" ? "Asked, waiting for an answer" : tag ? "Said no to this game" : p.role === "partner" ? "Partner" : "Opponent"}</span></p>
          {buddy && !tag && <button type="button" disabled={busy} onClick={() => void invite(buddy.id)} aria-label={queueGame ? `Share with ${p.display_name}` : `Ask ${p.display_name} to rate`}
            className={`min-h-[44px] shrink-0 rounded-full px-4 text-sm font-extrabold ${pressable}`} style={{ background: ACTION, color: ON_ACTION }}>{queueGame ? "Share" : "Ask to rate"}</button>}
          {!buddy && <a href="#/players" className="inline-flex min-h-[44px] shrink-0 items-center px-2 text-sm font-bold" style={{ color: ACCENT_INK }}>Add buddy</a>}
        </li>;
      })}
    </ul>
  </Card>;
}
