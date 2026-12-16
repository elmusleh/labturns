"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type ScopeTab = { value: string; label: string; count: number };

/**
 * Upcoming / All / Past style toggle for admin lists, styled like the Sessions toolbar.
 * Writes `?<param>=value`, goes back to page 1, and drops params listed in `clear`
 * (e.g. a single session picked for the previous scope).
 */
export function AdminScopeTabs({
  param,
  value,
  tabs,
  label,
  clear = [],
  anchor,
}: {
  param: string;
  value: string;
  tabs: ScopeTab[];
  label: string;
  clear?: string[];
  anchor?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const pick = (next: string) => {
    const qs = new URLSearchParams(searchParams.toString());
    qs.set(param, next);
    qs.delete("page");
    for (const key of clear) qs.delete(key);
    router.replace(`${pathname}?${qs.toString()}${anchor ? `#${anchor}` : ""}`, { scroll: false });
  };

  return (
    <div className="no-print inline-flex flex-wrap items-center gap-1 rounded-xl border border-line-strong bg-surface-muted/60 p-1" role="group" aria-label={label}>
      {tabs.map((tab) => {
        const active = value === tab.value;
        return (
          <button
            key={tab.value}
            type="button"
            aria-pressed={active}
            onClick={() => pick(tab.value)}
            className={`inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors sm:min-h-8 ${
              active ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent text-muted hover:text-fg"
            }`}
          >
            <span>{tab.label}</span>
            <span className={`tabular-nums ${active ? "text-accent" : "text-muted"}`}>{tab.count}</span>
          </button>
        );
      })}
    </div>
  );
}
