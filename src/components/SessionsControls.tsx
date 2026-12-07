"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { writeAdminPrefsCookie } from "@/components/PageSizeSelect";
import type { SessionFilter, SessionSort } from "@/lib/admin-prefs";

type Props = {
  filter: SessionFilter;
  sort: SessionSort;
  counts: {
    upcoming: number;
    all: number;
    past: number;
  };
};

/**
 * Filter (Upcoming / All / Past) and sort (Soonest / Latest) segmented toggles for Admin → Sessions.
 * Two sort options read best as a toggle: one click, and the current order is always visible.
 * Persists preferences in a cookie (SSR-safe, no flicker) and syncs URL params.
 */
export function SessionsControls({ filter, sort, counts }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const update = (patch: { filter?: SessionFilter; sort?: SessionSort }) => {
    writeAdminPrefsCookie({
      ...(patch.filter ? { sessionsFilter: patch.filter } : {}),
      ...(patch.sort ? { sessionsSort: patch.sort } : {}),
    });
    const params = new URLSearchParams(searchParams.toString());
    if (patch.filter) params.set("filter", patch.filter);
    if (patch.sort) params.set("sort", patch.sort);
    params.delete("page");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const tabs: { value: SessionFilter; label: string; count: number }[] = [
    { value: "upcoming", label: "Upcoming", count: counts.upcoming },
    { value: "all", label: "All", count: counts.all },
    { value: "past", label: "Past", count: counts.past },
  ];

  const sorts: { value: SessionSort; label: string; hint: string }[] = [
    { value: "soonest", label: "Soonest", hint: "Earliest date first" },
    { value: "latest", label: "Latest", hint: "Latest date first" },
  ];

  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-2.5">
      <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1" role="group" aria-label="Filter sessions">
        {tabs.map((tab) => {
          const active = filter === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              aria-pressed={active}
              onClick={() => update({ filter: tab.value })}
              className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                active
                  ? "bg-surface text-fg shadow-[var(--shadow-xs)]"
                  : "text-muted hover:text-fg"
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

      <div
        className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1"
        role="group"
        aria-label="Sort sessions"
      >
        <span className="muted inline-flex items-center pl-1.5 pr-0.5" title="Sort">
          <Icon name="sort" className="h-3.5 w-3.5" />
        </span>
        {sorts.map((opt) => {
          const active = sort === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={active}
              title={opt.hint}
              onClick={() => update({ sort: opt.value })}
              className={`inline-flex min-h-8 cursor-pointer items-center rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                active ? "bg-surface text-fg shadow-[var(--shadow-xs)]" : "text-muted hover:text-fg"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
