"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useRef, useState } from "react";
import { writeAdminPrefsCookie } from "@/components/PageSizeSelect";
import type { AdminView, AdminViewKey } from "@/lib/admin-prefs";

export type FilterOption = { value: string; label: string };
/** One group of chips in the Filter dialog; its choices live in the URL as `?<key>=a,b`. */
/** `single`: picking one choice replaces the previous one (e.g. one session). */
export type FilterSection = { key: string; label: string; options: FilterOption[]; single?: boolean };
/** Optional free-text search in the Filter dialog; lives in the URL as `?<key>=text`. */
export type FilterSearch = { key: string; label: string; placeholder?: string; value: string };
type Active = Record<string, string[]>;

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
const count = (a: Active) => Object.values(a).reduce((n, l) => n + l.length, 0);

/** Same address with the given filter values (page reset to 1), keeping every other parameter. */
function useFilterHref(anchor?: string) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return (next: Active, search?: { key: string; value: string }) => {
    const qs = new URLSearchParams(searchParams.toString());
    for (const [key, values] of Object.entries(next)) {
      if (values.length) qs.set(key, values.join(","));
      else qs.delete(key);
    }
    if (search) {
      if (search.value.trim()) qs.set(search.key, search.value.trim());
      else qs.delete(search.key);
    }
    qs.delete("page");
    const q = qs.toString();
    return `${pathname}${q ? `?${q}` : ""}${anchor ? `#${anchor}` : ""}`;
  };
}

const chip = (on: boolean) =>
  `min-h-9 cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
    on ? "border-accent bg-accent text-accent-fg" : "border-line-strong bg-surface text-fg hover:border-accent hover:bg-surface-muted"
  }`;

/**
 * Toolbar "Filter" button for admin lists, matching the public schedule's Filter. Sections with fewer
 * than two choices are left out; the button hides itself when nothing is left to filter by.
 */
export function AdminFilterButton({
  title,
  sections,
  active,
  anchor,
  search,
}: {
  title: string;
  sections: FilterSection[];
  active: Active;
  anchor?: string;
  search?: FilterSearch;
}) {
  const router = useRouter();
  const href = useFilterHref(anchor);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const usable = sections.filter((s) => s.options.length >= 2);
  const [draft, setDraft] = useState<Active>(active);
  const [text, setText] = useState(search?.value ?? "");
  if (usable.length === 0 && !search) return null;

  const activeCount = count(active) + (search?.value ? 1 : 0);
  const open = () => {
    setDraft(active);
    setText(search?.value ?? "");
    dialog.current?.showModal();
  };
  const apply = (next: Active) => {
    dialog.current?.close();
    router.push(href(next, search ? { key: search.key, value: text } : undefined), { scroll: false });
  };
  const cleared = Object.fromEntries(usable.map((s) => [s.key, []])) as Active;

  return (
    <>
      <button
        type="button"
        onClick={open}
        className={`${activeCount > 0 ? "btn btn-sm" : "btn-secondary btn-sm"} no-print`}
        aria-label={activeCount > 0 ? `${title} (${activeCount} active)` : title}
      >
        <svg width={15} height={15} viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
        </svg>
        <span>Filter</span>
        {activeCount > 0 && (
          <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[11px] font-bold leading-none tabular-nums">{activeCount}</span>
        )}
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[90dvh] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/40"
      >
        <div className="flex flex-col gap-5 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
              <p className="muted mt-0.5 text-sm">Pick any combination. Filters stay in the address, so you can bookmark or share them.</p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-8 !w-8 !px-0 shrink-0">
              ×
            </button>
          </div>

          {search && (
            <div className="flex flex-col gap-2">
              <label className="label text-xs" htmlFor={`${titleId}-search`}>{search.label}</label>
              <input
                id={`${titleId}-search`}
                type="search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    apply({ ...cleared, ...draft });
                  }
                }}
                placeholder={search.placeholder}
                className="field !min-h-10 !py-1.5 text-sm"
              />
            </div>
          )}

          {usable.map((section) => (
            <div key={section.key} className="flex flex-col gap-2">
              <span className="label text-xs">{section.label}</span>
              <div className="flex flex-wrap gap-1.5">
                {section.options.map((o) => {
                  const on = (draft[section.key] ?? []).includes(o.value);
                  return (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          [section.key]: section.single
                            ? (d[section.key] ?? []).includes(o.value) ? [] : [o.value]
                            : toggle(d[section.key] ?? [], o.value),
                        }))
                      }
                      className={chip(on)}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            {count(draft) > 0 || text ? (
              <button
                type="button"
                className="muted text-xs font-semibold underline-offset-2 hover:text-fg hover:underline"
                onClick={() => {
                  setDraft(cleared);
                  setText("");
                }}
              >
                Reset all
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <button type="button" className="btn btn-sm" onClick={() => apply({ ...cleared, ...draft })}>
                Apply
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}

/** Removable chips for the active filters, shown above the list ("Showing 3 of 13: Workshop × · Cancelled ×"). */
export function AdminActiveFilters({
  sections,
  active,
  shown,
  total,
  noun,
  anchor,
  search,
}: {
  sections: FilterSection[];
  active: Active;
  shown: number;
  total: number;
  noun: [string, string];
  anchor?: string;
  search?: FilterSearch;
}) {
  const href = useFilterHref(anchor);
  if (count(active) === 0 && !search?.value) return null;
  const chips = sections.flatMap((s) =>
    (active[s.key] ?? []).map((v) => ({
      key: `${s.key}-${v}`,
      label: s.options.find((o) => o.value === v)?.label ?? v,
      remove: href({ ...active, [s.key]: (active[s.key] ?? []).filter((x) => x !== v) }),
    })),
  );
  if (search?.value) {
    chips.unshift({ key: "search", label: `“${search.value}”`, remove: href(active, { key: search.key, value: "" }) });
  }
  const cleared = Object.fromEntries(sections.map((s) => [s.key, []])) as Active;
  const clearAll = href(cleared, search ? { key: search.key, value: "" } : undefined);

  return (
    <div className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-muted/50 px-3.5 py-2.5 text-xs">
      <span className="muted font-medium tabular-nums">
        Showing <b className="text-fg">{shown}</b> of {total} {total === 1 ? noun[0] : noun[1]}:
      </span>
      {chips.map((c) => (
        <Link
          key={c.key}
          href={c.remove}
          scroll={false}
          className="inline-flex items-center gap-1.5 rounded-full border border-accent/35 bg-accent-soft px-2.5 py-1 font-semibold text-accent no-underline hover:bg-accent hover:text-accent-fg"
          aria-label={`Remove filter ${c.label}`}
        >
          <span>{c.label}</span>
          <span aria-hidden="true">×</span>
        </Link>
      ))}
      <Link href={clearAll} scroll={false} className="muted ml-auto font-semibold underline-offset-2 hover:text-fg hover:underline">
        Clear all
      </Link>
    </div>
  );
}

export type ViewOption = { value: AdminView; label: string; hint: string };

/** Toolbar "View" button: pick a layout for this list. Saved in the admin preferences cookie, so it renders on the server with no flicker. */
export function AdminViewButton({
  title,
  prefKey,
  value,
  options,
}: {
  title: string;
  prefKey: AdminViewKey;
  value: AdminView;
  options: ViewOption[];
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  const choose = (v: AdminView) => {
    dialog.current?.close();
    if (v === value) return;
    writeAdminPrefsCookie({ [prefKey]: v });
    router.refresh();
  };

  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()} className="btn-secondary btn-sm no-print" aria-label={title}>
        <svg width={14} height={14} viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
          {value === options[0]?.value ? (
            <>
              <rect x="1" y="1" width="6" height="6" rx="1.2" />
              <rect x="9" y="1" width="6" height="6" rx="1.2" />
              <rect x="1" y="9" width="6" height="6" rx="1.2" />
              <rect x="9" y="9" width="6" height="6" rx="1.2" />
            </>
          ) : (
            <>
              <rect x="1" y="2" width="14" height="2.6" rx="1" />
              <rect x="1" y="6.7" width="14" height="2.6" rx="1" />
              <rect x="1" y="11.4" width="14" height="2.6" rx="1" />
            </>
          )}
        </svg>
        <span>View</span>
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/40"
      >
        <div className="flex flex-col gap-4 p-5">
          <div>
            <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
            <p className="muted mt-1 text-sm">Saved for your next visit on this device.</p>
          </div>
          <div className="flex flex-col gap-2" role="radiogroup" aria-labelledby={titleId}>
            {options.map((o) => {
              const on = o.value === value;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => choose(o.value)}
                  className={`flex cursor-pointer flex-col items-start gap-0.5 rounded-xl border px-4 py-3 text-left transition-colors ${
                    on ? "border-accent bg-accent-soft" : "border-line-strong hover:border-accent hover:bg-surface-muted"
                  }`}
                >
                  <span className={`text-sm font-semibold ${on ? "text-accent" : "text-fg"}`}>{o.label}</span>
                  <span className="muted text-xs">{o.hint}</span>
                </button>
              );
            })}
          </div>
          <div className="flex justify-end border-t border-line pt-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Done
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
