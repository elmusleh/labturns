"use client";

import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";

const EDGE_MARGIN = 8;
const GAP = 6;

/**
 * Computes viewport-safe fixed coordinates for a dropdown/popover menu so it NEVER clips
 * off the left, right, or bottom edge of a smartphone or desktop viewport (even when the
 * trigger button wraps to the left side on mobile or sits inside an overflow container).
 */
export function useViewportMenu(
  open: boolean,
  triggerRef: RefObject<HTMLElement | null>,
  menuRef: RefObject<HTMLElement | null>,
  preferredAlign: "left" | "right" = "right",
): CSSProperties | undefined {
  const [style, setStyle] = useState<CSSProperties | undefined>(undefined);

  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tr = trigger.getBoundingClientRect();
    const mw = Math.min(menu.offsetWidth || 240, vw - EDGE_MARGIN * 2);
    const mh = menu.offsetHeight || 160;

    // Horizontal: prefer aligning requested edge, then flip & clamp strictly inside [EDGE_MARGIN, vw - EDGE_MARGIN].
    let left = preferredAlign === "right" ? tr.right - mw : tr.left;
    if (left < EDGE_MARGIN) {
      // Flip to align left edge with trigger, then clamp within right viewport edge.
      left = Math.min(tr.left, vw - mw - EDGE_MARGIN);
    }
    if (left + mw > vw - EDGE_MARGIN) {
      left = vw - mw - EDGE_MARGIN;
    }
    left = Math.max(EDGE_MARGIN, left);

    // Vertical: open downward by default; flip upward if clipped below and more room exists above.
    let top = tr.bottom + GAP;
    if (top + mh > vh - EDGE_MARGIN && tr.top - GAP - mh >= EDGE_MARGIN) {
      top = tr.top - GAP - mh;
    } else if (top + mh > vh - EDGE_MARGIN) {
      top = Math.max(EDGE_MARGIN, vh - mh - EDGE_MARGIN);
    }

    setStyle({
      position: "fixed",
      top: `${Math.round(top)}px`,
      left: `${Math.round(left)}px`,
      maxWidth: `calc(100vw - ${EDGE_MARGIN * 2}px)`,
      maxHeight: `calc(100dvh - ${EDGE_MARGIN * 2}px)`,
      overflowY: "auto",
    });
  }, [triggerRef, menuRef, preferredAlign]);

  useLayoutEffect(() => {
    if (!open) return;
    // Defer initial positioning into a microtask/frame so React doesn't complain about synchronous setState in effect.
    const raf = window.requestAnimationFrame(reposition);
    return () => {
      window.cancelAnimationFrame(raf);
      setStyle(undefined);
    };
  }, [open, reposition]);

  useEffect(() => {
    if (!open) return;
    const onScroll = (e: Event) => {
      // Ignore scrolling inside the menu itself so internal scroll doesn't re-render coordinates on every tick.
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      reposition();
    };
    window.addEventListener("resize", reposition, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, reposition, menuRef]);

  if (!open) return undefined;
  return style ?? {
    position: "fixed",
    visibility: "hidden",
    top: "0px",
    left: "0px",
    maxWidth: `calc(100vw - ${EDGE_MARGIN * 2}px)`,
  };
}
