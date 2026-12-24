import { useId, useState, type FormEvent } from "react";
import type { QueueGame } from "../../lib/community/queue";
import { names } from "../../lib/community/queue";
import { INK, INK_2 } from "../theme";
import { PrimaryButton, fieldStyle, numStyle } from "../shell/primitives";
import { TextButton } from "./shared";

/** Both sides' points. `mine` puts the player's own side first. Practice games can finish without a score. */
export function ScoreForm({ game, mine = "a", busy, action, onSave }: {
  game: QueueGame; mine?: "a" | "b"; busy: boolean; action: string; onSave: (a: number | null, b: number | null) => void;
}) {
  const id = useId();
  const [points, setPoints] = useState<{ a: string; b: string }>({ a: game.score_a?.toString() ?? "", b: game.score_b?.toString() ?? "" });
  const [problem, setProblem] = useState("");
  const sides = mine === "a" ? ["a", "b"] as const : ["b", "a"] as const;
  const team = (s: "a" | "b") => names(game.players.filter((p) => p.side === s));
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!points.a || !points.b) return setProblem("Enter the points for both sides.");
    if (Number(points.a) === Number(points.b)) return setProblem("A game has a winner, so the two scores can't be the same.");
    setProblem("");
    onSave(Number(points.a), Number(points.b));
  }
  return <form onSubmit={submit} className="space-y-3" aria-label="Final score" noValidate>
    <div className="grid grid-cols-2 gap-3">
      {sides.map((s) => <label key={s} className="block min-w-0">
        <span className="mb-1.5 block break-words text-[15px] font-bold leading-snug" style={{ color: INK }}>{team(s)}</span>
        <input inputMode="numeric" pattern="[0-9]*" autoComplete="off" maxLength={2} value={points[s]} aria-describedby={problem ? id : undefined} aria-invalid={!!problem}
          onChange={(e) => setPoints({ ...points, [s]: e.target.value.replace(/\D/g, "") })}
          className="h-[72px] w-full min-w-0 rounded-[16px] text-center" style={{ ...fieldStyle, ...numStyle, fontSize: 44, lineHeight: 1 }} />
      </label>)}
    </div>
    {problem && <p id={id} role="alert" className="text-[15px] font-semibold" style={{ color: "var(--pp-danger)" }}>{problem}</p>}
    <PrimaryButton type="submit" disabled={busy} className="w-full">{busy ? "Saving…" : action}</PrimaryButton>
    {game.track === "practice" && <TextButton disabled={busy} onClick={() => onSave(null, null)}>Finish without a score</TextButton>}
    {game.track === "practice" && <p className="text-sm" style={{ color: INK_2 }}>Practice games don't need a score.</p>}
  </form>;
}
