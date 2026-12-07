"use client";

import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Splits lab cards into pages of `pageSize` (2×2 on wider screens, stacked on phones) and lets people
 * swipe between them, or use the pager at the bottom centre. Paging happens in place: no navigation,
 * no reload, no extra requests. Pages are CSS scroll-snap panels, so touch swiping and trackpads work natively.
 */
export function LabPager({
  children,
  pageSize = 4,
  label = "Labs",
  columns = 2,
}: {
  children: ReactNode;
  pageSize?: number;
  label?: string;
  /** 2 = two cards side by side from the sm breakpoint; 1 = always stacked (for a narrow column). */
  columns?: 1 | 2;
}) {
  const grid = columns === 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1";
  const items = Children.toArray(children);
  const pages: ReactNode[][] = [];
  for (let i = 0; i < items.length; i += pageSize) pages.push(items.slice(i, i + pageSize));

  const track = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);

  // Follow the scroll position, so swiping updates the pager too.
  useEffect(() => {
    const el = track.current;
    if (!el || pages.length < 2) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPage(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
    };
  }, [pages.length]);

  const go = useCallback((target: number) => {
    const el = track.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: target * el.clientWidth, behavior: reduce ? "auto" : "smooth" });
    setPage(target);
  }, []);

  if (pages.length <= 1) {
    return <ul className={`grid gap-3 ${grid}`}>{items}</ul>;
  }

  const last = pages.length - 1;
  return (
    <div className="flex flex-col gap-4" role="region" aria-roledescription="carousel" aria-label={label}>
      <div
        ref={track}
        className="flex snap-x snap-mandatory items-start overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        tabIndex={-1}
      >
        {pages.map((p, i) => (
          <ul
            key={i}
            className={`grid w-full shrink-0 snap-start gap-3 ${grid}`}
            aria-roledescription="slide"
            aria-label={`Page ${i + 1} of ${pages.length}`}
            aria-hidden={i !== page}
            inert={i !== page ? true : undefined}
          >
            {p}
          </ul>
        ))}
      </div>

      <nav aria-label={`${label} pages`} className="flex items-center justify-center gap-1.5">
        <button
          type="button"
          onClick={() => go(Math.max(0, page - 1))}
          disabled={page === 0}
          aria-label="Previous page"
          className="btn-secondary btn-sm !w-9 !px-0 disabled:opacity-40"
        >
          ‹
        </button>
        {pages.map((_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => go(i)}
            aria-label={`Page ${i + 1}`}
            aria-current={i === page ? "page" : undefined}
            className={`h-9 min-w-9 rounded-lg px-2 text-sm font-semibold tabular-nums transition ${
              i === page ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-muted hover:text-fg"
            }`}
          >
            {i + 1}
          </button>
        ))}
        <button
          type="button"
          onClick={() => go(Math.min(last, page + 1))}
          disabled={page === last}
          aria-label="Next page"
          className="btn-secondary btn-sm !w-9 !px-0 disabled:opacity-40"
        >
          ›
        </button>
      </nav>
    </div>
  );
}
