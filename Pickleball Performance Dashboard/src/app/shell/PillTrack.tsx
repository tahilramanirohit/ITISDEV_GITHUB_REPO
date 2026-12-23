import { useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";

type Insets = { left: number; right: number; width: number };

/**
 * Row of buttons where the yellow pill slides to the chosen one. The pill is one layer under
 * the labels, clipped to the active button, so nothing is laid out again while it moves.
 * Mark the active button with the `pill-on` class: it keeps its own yellow until the pill is
 * measured (and in tests). Keyboard and resize changes are instant.
 */
export function PillTrack({ activeIndex, radius = 999, className = "", style, children, ...rest }: {
  /** -1 when nothing is chosen. */ activeIndex: number; radius?: number; children: ReactNode; style?: CSSProperties;
} & Omit<HTMLAttributes<HTMLDivElement>, "style">) {
  const track = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<Insets | null>(null);
  const [instant, setInstant] = useState(false);

  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const measure = () => {
      const button = el.querySelectorAll<HTMLElement>(":scope > button")[activeIndex];
      if (!button || !button.offsetWidth) return setPill(null);
      const next = { left: button.offsetLeft, right: el.scrollWidth - button.offsetLeft - button.offsetWidth, width: el.scrollWidth };
      setPill((p) => p && p.left === next.left && p.right === next.right && p.width === next.width ? p : next);
    };
    measure();
    let first = true;
    const observer = new ResizeObserver(() => {
      if (first) { first = false; return; }
      setInstant(true);
      measure();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeIndex, children]);

  return (
    <div {...rest} ref={track} data-pill={pill ? "" : undefined} data-instant={instant ? "" : undefined}
      onPointerDownCapture={() => setInstant(false)} onKeyDownCapture={() => setInstant(true)}
      className={`pill-track relative ${className}`} style={style}>
      {pill && <span aria-hidden="true" className="pill-layer"
        style={{ width: pill.width, clipPath: `inset(4px ${pill.right}px 4px ${pill.left}px round ${radius}px)` }} />}
      {children}
    </div>
  );
}
