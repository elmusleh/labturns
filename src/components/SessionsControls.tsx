"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageSizeSelect, writeAdminPrefsCookie } from "@/components/PageSizeSelect";
import type { SessionFilter, SessionSort } from "@/lib/admin-prefs";

type Props = {
  filter: SessionFilter;
  sort: SessionSort;
  perPage: number;
  showPageSize: boolean;
  counts: {
    upcoming: number;
    all: number;
    past: number;
  };
};

/**
 * Compact view/filter/sort + per-page toolbar for Admin → Sessions.
 * Persists preferences in a cookie (SSR-safe, no flicker) and syncs URL params.
 */
export function SessionsControls({ filter, sort, perPage, showPageSize, counts }: Props) {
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

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center gap-1.5 text-xs">
          <label className="muted whitespace-nowrap font-medium" htmlFor="sessions-sort">
            Sort
          </label>
          <select
            id="sessions-sort"
            value={sort}
            onChange={(e) => update({ sort: e.target.value as SessionSort })}
            className="field !min-h-8 !w-auto !px-2 !py-0.5 text-xs font-semibold"
          >
            <option value="soonest">Soonest first</option>
            <option value="latest">Latest first</option>
          </select>
        </div>

        {showPageSize && (
          <PageSizeSelect value={perPage} prefKey="sessionsPerPage" id="sessions-per-page" />
        )}
      </div>
    </div>
  );
}
