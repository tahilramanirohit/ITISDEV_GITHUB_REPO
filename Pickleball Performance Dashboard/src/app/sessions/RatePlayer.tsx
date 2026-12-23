import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listPeerRatings } from "../../lib/api/partners";
import { SELF_SKILLS, SKILL_INFO, type SelfSkill } from "../../lib/coaching/selfAssessment";
import { INK_2 } from "../theme";
import { Chip } from "../shell/primitives";
import { FlatTitle } from "../shell/flat";
import { FeedbackForm } from "../partners/FeedbackForm";

/** You played in this game, as partner or opponent: rate the skills you saw. */
export function RatePlayer({ sb, sessionId, owner }: { sb: SupabaseClient; sessionId: string; owner: string }) {
  const [saved, setSaved] = useState<Partial<Record<SelfSkill, number>> | null>(null);
  const [picked, setPicked] = useState<SelfSkill[]>([]);
  const load = useCallback(() => {
    listPeerRatings(sb, sessionId).catch(() => []).then((list) => {
      const mine = Object.fromEntries(list.filter((r) => r.mine).map((r) => [r.skill, r.rating])) as Partial<Record<SelfSkill, number>>;
      setSaved(mine);
      setPicked((p) => [...p, ...SELF_SKILLS.filter((s) => mine[s] != null && !p.includes(s))]);
    });
  }, [sb, sessionId]);
  useEffect(load, [load]);
  if (!saved) return null;
  const rest = SELF_SKILLS.filter((s) => !picked.includes(s));
  return <section aria-label={`Rate ${owner}'s game`} className="space-y-3">
    <div>
      <FlatTitle>How did {owner} play?</FlatTitle>
      <p className="text-[15px]" style={{ color: INK_2 }}>{picked.length ? `Only ${owner} sees your ratings.` : `Pick a skill you saw in this game. Only ${owner} sees your ratings.`}</p>
    </div>
    {picked.length > 0 && <FeedbackForm sb={sb} sessionId={sessionId} owner={owner} skills={picked} saved={saved} onSent={load} />}
    {rest.length > 0 && <div>
      {picked.length > 0 && <p className="mb-2 text-sm font-bold" style={{ color: INK_2 }}>Rate another skill</p>}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Skills to rate">
        {rest.map((s) => <Chip key={s} selected={false} onClick={() => setPicked([...picked, s])}>{SKILL_INFO[s].label}</Chip>)}
      </div>
    </div>}
  </section>;
}
