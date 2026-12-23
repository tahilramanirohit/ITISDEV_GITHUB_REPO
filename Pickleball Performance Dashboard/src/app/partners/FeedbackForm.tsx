import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { partnerErrorText, rateSharedSkill } from "../../lib/api/partners";
import { SKILL_INFO, type SelfSkill, type SkillRating } from "../../lib/coaching/selfAssessment";
import { aboutPlayer } from "../../lib/coaching/peerFeedback";
import { SkillRater } from "../selfAssessment/SkillRater";
import { ACTION, ACTION_EDGE, ON_ACTION } from "../theme";
import { Notice, pressable } from "../shell/primitives";

/** Rate another player's skills after a game, then send them in one go. */
export function FeedbackForm({ sb, sessionId, owner, skills, saved, onSent }: {
  sb: SupabaseClient; sessionId: string; owner: string; skills: SelfSkill[]; saved: Partial<Record<SelfSkill, number>>; onSent: () => void;
}) {
  const [draft, setDraft] = useState<Partial<Record<SelfSkill, number>>>(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const changed = skills.filter((s) => (draft[s] ?? null) !== (saved[s] ?? null));

  async function send() {
    setBusy(true);
    setError("");
    try {
      for (const skill of changed) await rateSharedSkill(sb, sessionId, skill, draft[skill] ?? null);
      setSent(true);
      onSent();
    } catch (e) {
      setError(partnerErrorText(e));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label={`Rate ${owner}`} className="space-y-3">
    {skills.map((skill) => <SkillRater key={skill} skill={skill} value={draft[skill] as SkillRating | undefined}
      question={aboutPlayer(SKILL_INFO[skill].question, owner)}
      onChange={(v) => { setDraft({ ...draft, [skill]: v }); setSent(false); }} />)}
    {error && <Notice tone="error">{error}</Notice>}
    {sent && !changed.length && <Notice>Sent. Your ratings now count toward {owner}'s level.</Notice>}
    <button type="button" disabled={busy || !changed.length} onClick={() => void send()}
      className={`min-h-[52px] w-full rounded-full text-base font-extrabold ${pressable}`}
      style={{ background: ACTION, color: ON_ACTION, border: `1px solid ${ACTION_EDGE}` }}>
      {busy ? "Sending…" : changed.length ? `Send feedback to ${owner}`
        : skills.length > 0 && skills.every((k) => saved[k] != null) ? "Feedback sent" : "Rate a skill to send"}</button>
  </section>;
}
