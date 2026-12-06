"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/Icon";
import { LogoMark } from "@/components/LogoMark";
import { PLATFORM_NAME } from "@/lib/brand";
import { projectHref } from "@/lib/paths";

const MAX_DROPDOWN_LABS = 3;
const RECENT_ORDER_KEY = "labturns:recent-lab-order";
const RECENT_ORDER_EVENT = "labturns:recent-lab-order-changed";
const MAX_STORED_RECENT = 24;

function rawRecentOrder(): string {
  if (typeof window === "undefined") return "[]";
  try {
    return window.localStorage.getItem(RECENT_ORDER_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function parseRecentOrder(text: string): string[] {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

function recordRecentLab(slug: string): void {
  if (typeof window === "undefined" || !slug) return;
  try {
    const prev = parseRecentOrder(rawRecentOrder());
    if (prev[0] === slug) return;
    const next = [slug, ...prev.filter((s) => s !== slug)].slice(0, MAX_STORED_RECENT);
    window.localStorage.setItem(RECENT_ORDER_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(RECENT_ORDER_EVENT));
  } catch {
    // Ignore storage errors in private browsing.
  }
}

function subscribeRecentOrder(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === RECENT_ORDER_KEY || e.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(RECENT_ORDER_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(RECENT_ORDER_EVENT, onChange);
  };
}

export type SwitcherLab = {
  slug: string;
  shortLabel: string;
  fullLabel: string;
  courseName: string;
};

/**
 * Split workspace/lab switcher in the top-left header across the whole site:
 *  - Inside a lab: left side shows the lab name and goes to that lab's schedule.
 *  - On root/platform pages (current = null): left side shows "LabTurns" and goes to "/".
 *  - Clicking the right arrow expands the whole button downward into a connected menu
 *    of your labs + "All labs / Open by code" + "Create a lab".
 */
export function LabSwitcher({
  current,
  signedIn,
}: {
  current: SwitcherLab | null;
  signedIn: boolean;
}) {
  const pathname = usePathname();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [fetchedLabs, setFetchedLabs] = useState<SwitcherLab[] | null>(null);
  const [loading, setLoading] = useState(false);
  const fetchedForSignedIn = useRef<boolean>(false);
  const inflight = useRef<boolean>(false);

  const open = openPath === pathname;
  const setOpen = (next: boolean | ((v: boolean) => boolean)) => {
    setOpenPath((prev) => {
      const wasOpen = prev === pathname;
      const shouldOpen = typeof next === "function" ? next(wasOpen) : next;
      return shouldOpen ? pathname : null;
    });
  };
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // Clear ref flag when signed out without calling setState synchronously inside an effect.
  useEffect(() => {
    if (!signedIn) fetchedForSignedIn.current = false;
  }, [signedIn]);

  const loadLabs = () => {
    if (!signedIn || fetchedForSignedIn.current || inflight.current) return;
    inflight.current = true;
    setLoading(true);
    const qs = current ? `?current=${encodeURIComponent(current.slug)}` : "";
    fetch(`/api/my-labs${qs}`, { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { labs?: SwitcherLab[] } | null) => {
        if (body && Array.isArray(body.labs)) {
          fetchedForSignedIn.current = true;
          setFetchedLabs(body.labs);
        }
      })
      .catch(() => {
        // Silently keep fallback (current lab + directory links) on network hiccup.
      })
      .finally(() => {
        inflight.current = false;
        setLoading(false);
      });
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpenPath(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPath(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Record the current lab as most recently visited whenever the user opens or switches into it.
  const currentSlug = current?.slug ?? null;
  useEffect(() => {
    if (currentSlug) recordRecentLab(currentSlug);
  }, [currentSlug]);

  const recentRaw = useSyncExternalStore(subscribeRecentOrder, rawRecentOrder, () => "[]");
  const recentOrder = useMemo(() => parseRecentOrder(recentRaw), [recentRaw]);

  // Combine cached labs with current lab, ordered by: current first, then most recently visited, then alphabetical.
  const labs: SwitcherLab[] = (() => {
    const base = signedIn && fetchedLabs ? [...fetchedLabs] : [];
    if (current && !base.some((l) => l.slug === current.slug)) {
      base.unshift(current);
    }
    const rank = (slug: string) => {
      const idx = recentOrder.indexOf(slug);
      return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
    };
    base.sort(
      (a, b) =>
        Number(Boolean(current && b.slug === current.slug)) -
          Number(Boolean(current && a.slug === current.slug)) ||
        rank(a.slug) - rank(b.slug) ||
        a.courseName.localeCompare(b.courseName),
    );
    return base;
  })();

  const visibleLabs = labs.slice(0, MAX_DROPDOWN_LABS);
  const hiddenCount = Math.max(0, labs.length - visibleLabs.length);
  const menuItem =
    "flex min-h-10 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold no-underline transition hover:bg-accent-soft hover:text-accent";

  return (
    <div ref={rootRef} className="relative flex w-56 min-w-0 max-w-[calc(100vw-8.5rem)] sm:w-72">
      <div
        className={`flex w-full min-w-0 items-stretch border transition-colors duration-150 ${
          open
            ? "z-50 rounded-t-xl rounded-b-none border-line-strong border-b-line bg-surface shadow-sm"
            : "rounded-xl border-line bg-surface-muted shadow-[var(--shadow-xs)] hover:border-line-strong"
        }`}
      >
        <Link
          href={current ? projectHref(current.slug) : "/"}
          onClick={() => setOpen(false)}
          title={current ? `${current.courseName} — Go to lab schedule` : `${PLATFORM_NAME} — Labs home`}
          className={`flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-fg no-underline transition hover:bg-accent-soft/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            open ? "rounded-tl-xl" : "rounded-l-xl"
          }`}
        >
          <LogoMark className="h-6 w-6 shrink-0" />
          {current ? (
            <>
              <span className="truncate font-display text-sm font-extrabold tracking-tight sm:hidden">{current.shortLabel}</span>
              <span className="hidden truncate font-display text-sm font-extrabold tracking-tight sm:inline">{current.fullLabel}</span>
            </>
          ) : (
            <span className="truncate font-display text-sm font-extrabold tracking-tight">{PLATFORM_NAME}</span>
          )}
        </Link>

        <button
          type="button"
          onClick={() => {
            if (!open) loadLabs();
            setOpen((v) => !v);
          }}
          onMouseEnter={loadLabs}
          onFocus={loadLabs}
          aria-expanded={open}
          aria-controls={menuId}
          aria-haspopup="menu"
          aria-label="Switch lab or go to LabTurns home"
          title="Switch lab"
          className={`flex shrink-0 cursor-pointer items-center justify-center border-l border-line px-2.5 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            open
              ? "rounded-tr-xl bg-accent-soft/50 text-accent"
              : "rounded-r-xl text-muted hover:bg-accent-soft/60 hover:text-accent"
          }`}
        >
          <svg
            width={14}
            height={14}
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`h-3.5 w-3.5 transition-transform duration-200 ease-out ${open ? "rotate-180" : ""}`}
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </button>
      </div>

      <div
        id={menuId}
        role="menu"
        aria-hidden={!open}
        className={`absolute left-0 right-0 top-full z-40 -mt-px flex w-full origin-top flex-col gap-1 rounded-b-xl border border-line-strong bg-surface p-2 shadow-xl transition-all duration-150 ease-out ${
          open
            ? "pointer-events-auto translate-y-0 scale-y-100 opacity-100"
            : "pointer-events-none -translate-y-1 scale-y-95 opacity-0"
        }`}
      >
        {(labs.length > 0 || (signedIn && loading)) && (
          <>
            <p className="muted px-3 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider">
              {labs.length > 1 || !current ? (hiddenCount > 0 ? `Recent labs (${visibleLabs.length} of ${labs.length})` : "Your labs") : "Current lab"}
            </p>
            <ul className="flex flex-col gap-0.5">
              {visibleLabs.map((lab) => {
                const isCurrent = current?.slug === lab.slug;
                return (
                  <li key={lab.slug}>
                    <Link
                      href={projectHref(lab.slug)}
                      role="menuitem"
                      tabIndex={open ? 0 : -1}
                      onClick={() => {
                        recordRecentLab(lab.slug);
                        setOpen(false);
                      }}
                      aria-current={isCurrent ? "page" : undefined}
                      className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 no-underline transition ${
                        isCurrent ? "bg-accent-soft text-accent" : "text-fg hover:bg-accent-soft/60 hover:text-accent"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{lab.fullLabel}</span>
                        <span className="muted block truncate text-xs">{lab.courseName}</span>
                      </span>
                      {isCurrent && (
                        <span aria-hidden="true" className="shrink-0 text-xs font-bold">✓</span>
                      )}
                    </Link>
                  </li>
                );
              })}
              {signedIn && loading && (
                <li aria-hidden="true" className="px-3 py-2">
                  <span className="block h-3.5 w-28 animate-pulse rounded bg-line/70" />
                  <span className="mt-1.5 block h-2.5 w-40 animate-pulse rounded bg-surface-muted" />
                </li>
              )}
            </ul>
            {hiddenCount > 0 && (
              <Link
                href="/"
                role="menuitem"
                tabIndex={open ? 0 : -1}
                onClick={() => setOpen(false)}
                className="muted mt-0.5 block rounded-lg px-3 py-1.5 text-xs font-semibold no-underline transition hover:bg-accent-soft/60 hover:text-accent"
              >
                View all {labs.length} labs →
              </Link>
            )}
            <div className="my-1 border-t border-line" />
          </>
        )}

        <Link
          href="/"
          role="menuitem"
          tabIndex={open ? 0 : -1}
          onClick={() => setOpen(false)}
          aria-current={!current && pathname === "/" ? "page" : undefined}
          className={`${menuItem} ${!current && pathname === "/" ? "bg-accent-soft text-accent" : "text-fg"}`}
        >
          <Icon name="grid" />
          <span className="flex-1">All labs / Open by code</span>
          {!current && pathname === "/" && <span aria-hidden="true" className="text-xs font-bold">✓</span>}
        </Link>
        <Link
          href={signedIn ? "/new" : "/login?next=%2Fnew"}
          role="menuitem"
          tabIndex={open ? 0 : -1}
          onClick={() => setOpen(false)}
          className={`${menuItem} text-fg`}
        >
          <Icon name="plus" />
          Create a lab
        </Link>
      </div>
    </div>
  );
}
