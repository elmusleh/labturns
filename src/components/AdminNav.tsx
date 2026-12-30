"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

const LAB_ADMIN_SINGLE = [
  ["/admin/bookings", "Bookings"],
  ["/admin/sessions", "Sessions"],
  ["/admin/hardware", "Hardware"],
  ["/admin/teams", "Teams"],
  ["/admin/settings", "Settings"],
  ["/admin/staff", "People & access"],
  ["/admin/advanced", "Advanced"],
] as const;

const LAB_ADMIN_MULTI = [
  ["/admin/bookings", "Bookings"],
  ["/admin/sessions", "Sessions"],
  ["/admin/hardware", "Hardware"],
  ["/admin/courses", "Courses"],
  ["/admin/teams", "Teams"],
  ["/admin/settings", "Settings"],
  ["/admin/staff", "People & access"],
  ["/admin/advanced", "Advanced"],
] as const;

const COURSE_STAFF_LINKS = [
  ["/admin/bookings", "Bookings"],
  ["/admin/sessions", "Sessions"],
  ["/admin/teams", "Teams"],
  ["/admin/staff", "People & access"],
] as const;

/** Zero-layout-shift inline pending state while a dynamic admin tab streams in. */
function TabLabel({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return <span className={pending ? "animate-pulse opacity-65" : undefined}>{label}</span>;
}

/**
 * Sticky Admin tab bar matching DayNav's mobile "Swipe or tap ‹ ›" pattern when tabs overflow.
 * Includes vertical padding inside the scroll strip so button hover lift (-1px) never clips the top border.
 */
export function AdminNav({
  base,
  flushTop = false,
  isMultiCourse = false,
  isLabAdmin = true,
  scopeBadge,
}: {
  base: string;
  flushTop?: boolean;
  isMultiCourse?: boolean;
  isLabAdmin?: boolean;
  scopeBadge?: string | null;
}) {
  const links = !isLabAdmin ? COURSE_STAFF_LINKS : isMultiCourse ? LAB_ADMIN_MULTI : LAB_ADMIN_SINGLE;
  const path = usePathname();
  const listRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const sync = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const activeEl = el.querySelector<HTMLElement>('[aria-current="page"]');
    activeEl?.scrollIntoView({ inline: "center", block: "nearest", behavior: "auto" });
    const raf = window.requestAnimationFrame(sync);

    window.addEventListener("resize", sync);
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(sync);
      ro.observe(el);
    }
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", sync);
      ro?.disconnect();
    };
  }, [sync, path]);

  const nudge = (dir: -1 | 1) => {
    const el = listRef.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * Math.max(el.clientWidth * 0.7, 200), behavior: reduced ? "auto" : "smooth" });
  };

  const overflows = canLeft || canRight;

  return (
    <nav
      aria-label="Admin"
      className={`no-print sticky top-14 z-20 -mx-4 border-b border-line bg-bg/95 px-4 py-2 text-sm backdrop-blur ${flushTop ? "-mt-8" : ""}`}
    >
      {overflows && (
        <div className="mb-1 flex items-center justify-between gap-2">
          <p className="eyebrow">Admin</p>
          <div className="flex items-center gap-1">
            <span className="muted mr-1 text-[11px]">Swipe or tap</span>
            <button
              type="button"
              onClick={() => nudge(-1)}
              disabled={!canLeft}
              aria-label="Earlier admin tabs"
              className="grid h-10 w-10 sm:h-7 sm:w-7 cursor-pointer place-items-center rounded-md border border-line-strong bg-surface text-sm font-bold text-fg disabled:opacity-35"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => nudge(1)}
              disabled={!canRight}
              aria-label="More admin tabs"
              className="grid h-10 w-10 sm:h-7 sm:w-7 cursor-pointer place-items-center rounded-md border border-line-strong bg-surface text-sm font-bold text-fg disabled:opacity-35"
            >
              ›
            </button>
          </div>
        </div>
      )}

      <div className="relative">
        <div
          ref={listRef}
          onScroll={sync}
          className="flex items-center gap-2 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {links.map(([rel, label]) => {
            const href = `${base}${rel}`;
            const active = path === href || path.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                prefetch={false}
                aria-current={active ? "page" : undefined}
                className={`shrink-0 ${active ? "btn btn-sm" : "btn-secondary btn-sm"}`}
              >
                <TabLabel label={label} />
              </Link>
            );
          })}
          {scopeBadge && (
            <span className="ml-auto shrink-0 rounded-full border border-accent/35 bg-accent-soft/75 px-2.5 py-0.5 text-xs font-semibold text-accent">
              {scopeBadge}
            </span>
          )}
        </div>

        {canLeft && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-bg/95 to-transparent"
          />
        )}
        {canRight && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-bg/95 to-transparent"
          />
        )}
      </div>
    </nav>
  );
}
