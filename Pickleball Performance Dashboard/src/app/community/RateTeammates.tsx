import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listTeammates, type Teammate } from "../../lib/api/community";
import { INK, INK_2 } from "../theme";
import { Card } from "../shell/primitives";
import { flatLine, flatRow } from "../shell/flat";
import { RatePlayer } from "../sessions/RatePlayer";
import { SmallButton } from "./shared";

/** After a queue game: rate the people you played with and against. They don't have to be buddies. */
export function RateTeammates({ sb, pairingId }: { sb: SupabaseClient; pairingId: string }) {
  const [players, setPlayers] = useState<Teammate[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void listTeammates(sb, pairingId).then((p) => { if (active) setPlayers(p); });
    return () => { active = false; };
  }, [sb, pairingId]);
  if (!players.length) return null;
  return <Card>
    <h2 className="text-base font-bold" style={{ color: INK }}>Rate who you played with</h2>
    <p className="mt-0.5 text-sm" style={{ color: INK_2 }}>They can rate you too. Only the player sees their ratings.</p>
    <ul className="mt-2">{players.map((p) => <li key={p.player_id}>
      <div className={flatRow} style={flatLine}>
        <span className="min-w-0"><b className="block truncate text-base" style={{ color: INK }}>{p.name}</b>
          <span className="block text-sm" style={{ color: INK_2 }}>{p.session_id ? p.same_side ? "Partner" : "Opponent" : "Deleted this game, so it can't be rated"}</span></span>
        {p.session_id && <SmallButton label={open === p.player_id ? `Close ${p.name}` : `Rate ${p.name}`} onClick={() => setOpen(open === p.player_id ? null : p.player_id)}>{open === p.player_id ? "Close" : "Rate"}</SmallButton>}
      </div>
      {open === p.player_id && p.session_id && <div className="pb-4"><RatePlayer sb={sb} sessionId={p.session_id} owner={p.name} /></div>}
    </li>)}</ul>
  </Card>;
}
