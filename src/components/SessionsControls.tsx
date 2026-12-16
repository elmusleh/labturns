"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { writeAdminPrefsCookie } from "@/components/PageSizeSelect";
import type { SessionFilter } from "@/lib/admin-prefs";

type Props = {
  filter: SessionFilter;
  /** Filter and View buttons, shown on the right. */
  children?: ReactNode;
  counts: {
    upcoming: number;
    all: number;
    past: number;
  };
};

/**
 * Admin → Sessions toolbar: the Upcoming / All / Past toggle on the left, Filter and View on the right.
 * Order is fixed: upcoming and all run soonest first, past runs most recent first.
 * Persists preferences in a cookie (SSR-safe, no flicker) and syncs URL params.
 */
export function SessionsControls({ filter, counts, children }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const update = (patch: { filter: SessionFilter }) => {
    writeAdminPrefsCookie({ sessionsFilter: patch.filter });
    const params = new URLSearchParams(searchParams.toString());
    params.set("filter", patch.filter);
    params.delete("sort");
    params.delete("page");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const tabs: { value: SessionFilter; label: string; count: number }[] = [
    { value: "upcoming", label: "Upcoming", count: counts.upcoming },
    { value: "all", label: "All", count: counts.all },
    { value: "past", label: "Past", count: counts.past },
  ];

  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-2.5">
      <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line-strong bg-surface-muted/60 p-1" role="group" aria-label="Show sessions">
        {tabs.map((tab) => {
          const active = filter === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              aria-pressed={active}
              onClick={() => update({ filter: tab.value })}
              className={`inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors sm:min-h-8 ${
                active
                  ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]"
                  : "border-transparent text-muted hover:text-fg"
              }`}
            >
              <span>{tab.label}</span>
              <span className={`tabular-nums ${active ? "text-accent" : "text-muted"}`}>
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
