import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LINE_STRONG, SURFACE } from "../theme";

const EXIT_MS = 200;
const canAnimate = (el: HTMLElement) => typeof el.getAnimations === "function";

/**
 * Sheet from the bottom of the screen. It leaves the way it came: tap the backdrop, press
 * Escape, or drag the top of the sheet down (a quick flick is enough). It can be caught again
 * while it is moving. `children` gets `close`, which plays the exit before `onClose` runs.
 */
export function BottomSheet({ label, onClose, canClose = true, children }: {
  label: string; onClose: () => void; canClose?: boolean; children: (close: () => void) => ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const closing = useRef(0);
  const drag = useRef<{ id: number; startY: number; base: number; y: number; v: number; t: number } | null>(null);

  function moveTo(y: string, ms: number, dim: number) {
    const el = panel.current!, back = backdrop.current!;
    el.style.transition = `transform ${ms}ms var(--ease-drawer)`;
    back.style.transition = `opacity ${ms}ms ease`;
    el.style.transform = `translateY(${y})`;
    back.style.opacity = String(dim);
  }

  function close(ms = EXIT_MS) {
    const el = panel.current;
    if (!el || !canAnimate(el)) return onClose();
    const run = ++closing.current;
    moveTo("100%", ms, 0);
    void Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(() => {
      // Caught mid-way: the player dragged it back, so it stays open.
      if (closing.current === run) onClose();
    });
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (drag.current || !e.isPrimary || (e.target as Element).closest("button, a, input")) return;
    const el = panel.current!;
    const base = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
    closing.current++;
    e.currentTarget.setPointerCapture(e.pointerId);
    el.style.transition = backdrop.current!.style.transition = "none";
    el.style.transform = `translateY(${base}px)`;
    drag.current = { id: e.pointerId, startY: e.clientY, base, y: base, v: 0, t: e.timeStamp };
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const raw = d.base + e.clientY - d.startY;
    const height = panel.current!.offsetHeight;
    // Pulling up past the top gets harder instead of stopping dead.
    const y = raw >= 0 ? raw : (raw * height * 0.15) / (height + 0.55 * -raw);
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = 0.6 * ((y - d.y) / dt) + 0.4 * d.v;
    d.y = y;
    d.t = e.timeStamp;
    panel.current!.style.transform = `translateY(${y}px)`;
    backdrop.current!.style.opacity = String(1 - Math.max(0, y) / height);
  }

  function onPointerEnd(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const height = panel.current!.offsetHeight;
    // A finger that rested before letting go has no speed left.
    const v = e.timeStamp - d.t > 80 ? 0 : d.v;
    const landing = d.y + v * 200;
    if (canClose && e.type === "pointerup" && landing > height * 0.45) {
      close(Math.min(EXIT_MS, Math.max(110, (height - d.y) / Math.max(v, 0.1))));
    } else moveTo("0px", 260, 1);
  }

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus({ preventScroll: true });
    return () => { document.body.style.overflow = oldOverflow; previous?.focus?.({ preventScroll: true }); };
  }, []);

  // Rendered on <body> so the phone tab bar and page layers never cover it.
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center" style={{ fontFamily: "var(--font-body)" }}>
      <div ref={backdrop} aria-hidden="true" className="sheet-backdrop absolute inset-0" style={{ background: "rgba(5,10,7,.6)" }}
        onClick={() => { if (canClose) close(); }} />
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label}
        onKeyDown={(e) => {
          if (e.key === "Escape" && canClose) { e.stopPropagation(); onClose(); }
          if (e.key !== "Tab") return;
          const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), [tabindex="0"]'));
          const first = items[0], last = items[items.length - 1];
          if (e.shiftKey && (document.activeElement === first || document.activeElement === e.currentTarget)) { e.preventDefault(); last?.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
        }}
        className="sheet-panel relative flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-[22px] outline-none"
        style={{ background: SURFACE, borderTop: `1px solid ${LINE_STRONG}`, boxShadow: `0 60px 0 ${SURFACE}` }}>
        <div onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
          className="relative shrink-0 cursor-grab before:absolute before:inset-x-0 before:-top-5 before:h-5 touch-none pb-3 pt-3 active:cursor-grabbing" aria-hidden="true">
          <div className="mx-auto h-1 w-10 rounded-full" style={{ background: LINE_STRONG }} />
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4" style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom))" }}>
          {children(() => close())}
        </div>
      </div>
    </div>, document.body);
}
