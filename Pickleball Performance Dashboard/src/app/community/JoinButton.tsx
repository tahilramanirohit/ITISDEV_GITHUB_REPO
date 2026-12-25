import { Check } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { askToJoin, cancelJoinRequest, type ClubCard } from "../../lib/api/community";
import { INK, LINE_STRONG } from "../theme";
import { pressable } from "../shell/primitives";
import type { Do } from "./shared";
import { YELLOW_ON_PHOTO, glass } from "./clubUi";
import { onYellow } from "./scene";

/** Join an open club, ask a private one, or take the request back. `wide` is the version on the club's own page. */
export function JoinButton({ sb, c, act, busy, wide = false, note = "" }: { sb: SupabaseClient; c: ClubCard; act: Do; busy: boolean; wide?: boolean; note?: string }) {
  const shape = `${wide ? "min-h-[54px] w-full text-[17px]" : "min-h-[48px] px-5 text-[15px]"} shrink-0 rounded-full font-extrabold ${pressable}`;
  if (c.mine === "requested") return <button type="button" disabled={busy} aria-label={`Cancel request to ${c.name}`} onClick={() => void act(() => cancelJoinRequest(sb, c.id), "Request cancelled")} className={shape} style={wide ? { border: `1px solid ${LINE_STRONG}`, color: INK } : glass}>{wide ? "Cancel request" : "Requested"}</button>;
  if (c.mine) return wide ? null : <span className="flex min-h-[48px] shrink-0 items-center gap-1.5 text-[15px] font-bold" style={{ color: YELLOW_ON_PHOTO }}><Check size={18} strokeWidth={3} aria-hidden="true" />Joined</span>;
  return <button type="button" disabled={busy} aria-label={`${c.is_open ? "Join" : "Request to join"} ${c.name}`} onClick={() => void act(() => askToJoin(sb, c.id, note), c.is_open ? `You joined ${c.name}` : `Request sent to ${c.name}`)} className={shape} style={onYellow}>{c.is_open ? "Join" : wide ? "Request to join" : "Request"}</button>;
}
