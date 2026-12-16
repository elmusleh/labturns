"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sessionKindShortLabel } from "@/lib/schedule";
import { formatShortDay } from "@/lib/time";

export type DayLink = { day: string; at: string; kind: string; free: number; past?: boolean; mine?: boolean };

/**
 * Jump list of session days. A sticky, horizontally scrolling bar on phones (with
 * left/right scroll arrows when more dates sit off-screen) and a sticky sidebar on desktop.
 */
export function DayNav({ days, today, label = "Sessions", tz }: { days: DayLink[]; today?: string; label?: string; tz?: string | null }) {
  const listRef = useRef<HTMLUListElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const sync = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [sync, days.length]);

  const nudge = (dir: -1 | 1) => {
    const el = listRef.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * Math.max(el.clientWidth * 0.7, 200), behavior: reduced ? "auto" : "smooth" });
  };

  if (days.length === 0) return null;

  return (
    <nav
      aria-label={label}
      className="no-print sticky top-14 z-20 -mx-4 border-b border-line bg-bg/95 px-4 py-2 backdrop-blur lg:top-20 lg:mx-0 lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-y-auto lg:border-0 lg:bg-transparent lg:px-1 lg:py-1.5"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 lg:mb-2">
        <p className="eyebrow">Sessions</p>
        {(canLeft || canRight) && (
          <div className="flex items-center gap-1 lg:hidden">
            <span className="muted mr-1 text-[11px]">Swipe or tap</span>
            <button
              type="button"
              onClick={() => nudge(-1)}
              disabled={!canLeft}
              aria-label="Earlier sessions"
              className="grid h-10 w-10 sm:h-7 sm:w-7 cursor-pointer place-items-center rounded-md border border-line-strong bg-surface text-sm font-bold text-fg disabled:opacity-35"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => nudge(1)}
              disabled={!canRight}
              aria-label="Later sessions"
              className="grid h-10 w-10 sm:h-7 sm:w-7 cursor-pointer place-items-center rounded-md border border-line-strong bg-surface text-sm font-bold text-fg disabled:opacity-35"
            >
              ›
            </button>
          </div>
        )}
      </div>

      <div className="relative">
        <ul
          ref={listRef}
          onScroll={sync}
          className="flex gap-2 overflow-x-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:flex-col lg:overflow-visible lg:py-0"
        >
          {days.map((d) => (
            <li key={d.day} className="shrink-0">
              <a
                href={`#day-${d.day}`}
                className={`flex min-h-11 flex-col rounded-lg border px-3 py-1.5 text-sm no-underline shadow-[var(--shadow-xs)] transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-accent hover:shadow-[var(--shadow-sm)] ${
                  d.mine ? "border-accent bg-accent-soft" : "border-line-strong/80 bg-surface"
                }`}
              >
                <span className="flex items-center gap-2 font-semibold whitespace-nowrap">
                  {formatShortDay(d.at, tz)}
                  {d.day === today && <span className="rounded bg-accent px-1.5 text-[11px] font-bold text-accent-fg">Today</span>}
                </span>
                <span className="muted text-xs whitespace-nowrap">
                  {sessionKindShortLabel(d.kind) ? `${sessionKindShortLabel(d.kind)} · ` : ""}
                  {d.mine ? "your turn" : d.free > 0 ? `${d.free} seats free` : "no free seats"}
                </span>
              </a>
            </li>
          ))}
        </ul>
        {canLeft && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-bg/95 to-transparent lg:hidden"
          />
        )}
        {canRight && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-bg/95 to-transparent lg:hidden"
          />
        )}
      </div>
    </nav>
  );
}
