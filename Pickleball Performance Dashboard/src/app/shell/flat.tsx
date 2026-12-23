import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { DISPLAY_FONT, INK, INK_2, INK_3, LINE } from "../theme";
import { pressable } from "./primitives";

/**
 * Pieces of the "Next Up" look (Game and Progress pages, Dec 2026): one big sentence,
 * then plain rows on the page separated by hairlines instead of boxed cards.
 */
export function Statement({ children, as: Tag = "p" }: { children: ReactNode; as?: "h1" | "p" }) {
  return <Tag className="text-balance text-[2.125rem] font-extrabold leading-[1.08] tracking-[-0.03em] md:text-5xl" style={{ fontFamily: DISPLAY_FONT, color: INK }}>{children}</Tag>;
}

/** A section heading with an optional short note on the right. */
export function FlatTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return <div className="flex items-baseline justify-between gap-3 pb-2">
    <h2 className="text-lg font-extrabold leading-tight tracking-[-0.01em]" style={{ color: INK }}>{children}</h2>
    {note && <span className="shrink-0 text-[15px]" style={{ color: INK_2 }}>{note}</span>}
  </div>;
}

export const flatRow = "flex min-h-[60px] w-full items-center justify-between gap-3 border-t py-2.5 text-left";
export const flatLine = { borderColor: LINE } as const;

/** A row that opens something: a link with `href`, a button with `onClick`. */
export function FlatRow({ title, detail, href, onClick }: { title: string; detail?: ReactNode; href?: string; onClick?: () => void }) {
  const inner = <>
    <span className="min-w-0"><b className="block text-base" style={{ color: INK }}>{title}</b>
      {detail && <span className="block text-[15px] leading-snug" style={{ color: INK_2 }}>{detail}</span>}</span>
    <ChevronRight size={20} aria-hidden="true" className="shrink-0" style={{ color: INK_3 }} />
  </>;
  return href ? <a href={href} className={`${flatRow} ${pressable}`} style={flatLine}>{inner}</a>
    : <button type="button" onClick={onClick} className={`${flatRow} ${pressable}`} style={flatLine}>{inner}</button>;
}
