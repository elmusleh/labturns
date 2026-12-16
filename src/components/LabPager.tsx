"use client";

import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { pageWindow } from "@/components/Pagination";

/**
 * Splits lab cards into pages of `pageSize` (2×2 on wider screens, stacked on phones) and lets people
 * swipe between them, or use the pager at the bottom centre. Paging happens in place: no navigation,
 * no reload, no extra requests. Pages are CSS scroll-snap panels, so touch swiping and trackpads work natively.
 */
export function LabPager({
  children,
  pageSize = 4,
  label = "Labs",
}: {
  children: ReactNode;
  pageSize?: number;
  label?: string;
}) {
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
    return <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">{items}</ul>;
  }

  const last = pages.length - 1;
  const pageNumbers = pageWindow(page + 1, pages.length);
  return (
    <div className="flex flex-col gap-4" role="region" aria-roledescription="carousel" aria-label={label}>
      <div
        ref={track}
        className="-m-1 flex snap-x snap-mandatory items-start overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        tabIndex={-1}
      >
        {pages.map((p, i) => (
          <ul
            key={i}
            className="grid w-full shrink-0 snap-start grid-cols-1 gap-3 sm:grid-cols-2"
            aria-roledescription="slide"
            aria-label={`Page ${i + 1} of ${pages.length}`}
            aria-hidden={i !== page}
            inert={i !== page ? true : undefined}
          >
            {p}
          </ul>
        ))}
      </div>

      <nav aria-label={`${label} pages`} className="flex flex-wrap items-center justify-center gap-1.5">
        <button
          type="button"
          onClick={() => go(Math.max(0, page - 1))}
          disabled={page === 0}
          aria-label="Previous page"
          className="btn-secondary btn-sm !h-10 !w-10 !px-0 disabled:opacity-40 sm:!h-9 sm:!w-9"
        >
          ‹
        </button>
        {pageNumbers.map((item, idx) =>
          item === "…" ? (
            <span key={`ellipsis-${idx}`} aria-hidden="true" className="muted inline-flex h-10 min-w-7 items-center justify-center text-sm select-none sm:h-9">
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              onClick={() => go(item - 1)}
              aria-label={`Page ${item}`}
              aria-current={item - 1 === page ? "page" : undefined}
              className={`h-10 min-w-10 rounded-lg px-2 text-sm font-semibold tabular-nums transition sm:h-9 sm:min-w-9 ${
                item - 1 === page ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-muted hover:text-fg"
              }`}
            >
              {item}
            </button>
          ),
        )}
        <button
          type="button"
          onClick={() => go(Math.min(last, page + 1))}
          disabled={page === last}
          aria-label="Next page"
          className="btn-secondary btn-sm !h-10 !w-10 !px-0 disabled:opacity-40 sm:!h-9 sm:!w-9"
        >
          ›
        </button>
      </nav>
    </div>
  );
}
