"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useRef, useState } from "react";
import { sessionKindLabel, type ScheduleDay } from "@/lib/schedule";
import {
  buildScheduleFilterHref,
  countActiveFilters,
  EMPTY_FILTERS,
  filterScheduleDays,
  WEEKDAY_LABELS,
  type FilterOptions,
  type ScheduleFilters,
  type TimeOfDay,
} from "@/lib/schedule-filter";

function toggleInList<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

type FilterButtonProps = {
  base: string;
  active: ScheduleFilters;
  options: FilterOptions;
  days: ScheduleDay[];
  mineTurnIds: string[];
  moveId?: string;
  showAll?: boolean;
  tz?: string | null;
};

/**
 * Toolbar "Filter" button (sits alongside Notify me & View) opening a modal to filter
 * the schedule by hardware, free spots, team size, weekday, session type, time of day, room, or own bookings.
 */
export function ScheduleFilterButton({
  base,
  active,
  options,
  days,
  mineTurnIds,
  moveId,
  showAll,
  tz,
}: FilterButtonProps) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [draft, setDraft] = useState<ScheduleFilters>(active);

  const activeCount = countActiveFilters(active);
  const draftCount = countActiveFilters(draft);
  const mineSet = useMemo(() => new Set(mineTurnIds), [mineTurnIds]);
  const previewDays = useMemo(() => filterScheduleDays(days, draft, mineSet, tz), [days, draft, mineSet, tz]);

  const open = () => {
    setDraft(active);
    dialog.current?.showModal();
  };

  const apply = (next: ScheduleFilters) => {
    dialog.current?.close();
    router.push(buildScheduleFilterHref(base, next, { moveId, all: showAll }));
  };

  const chipClass = (on: boolean) =>
    `min-h-9 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
      on
        ? "border-accent bg-accent text-accent-fg"
        : "border-line-strong bg-surface text-fg hover:border-accent hover:bg-surface-muted"
    }`;

  return (
    <>
      <button
        type="button"
        onClick={open}
        className={`${activeCount > 0 ? "btn btn-sm" : "btn-secondary btn-sm"} no-print`}
        aria-label={activeCount > 0 ? `Filter schedule (${activeCount} active)` : "Filter schedule"}
        title="Filter schedule"
      >
        <svg
          width={15}
          height={15}
          viewBox="0 0 24 24"
          className="h-3.5 w-3.5 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
        </svg>
        <span>Filter</span>
        {activeCount > 0 && (
          <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[11px] font-bold leading-none tabular-nums">
            {activeCount}
          </span>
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
              <h2 id={titleId} className="text-xl font-semibold">Filter schedule</h2>
              <p className="muted mt-0.5 text-sm">Narrow down sessions and benches. Filters stay in the URL so you can share them.</p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-8 !w-8 !px-0 shrink-0"
            >
              ×
            </button>
          </div>

          {options.hardware.length >= 2 && (
            <div className="flex flex-col gap-2">
              <span className="label text-xs">Hardware / activity</span>
              <div className="flex flex-wrap gap-2">
                {options.hardware.map((h) => {
                  const on = draft.hw.includes(h.id);
                  return (
                    <button
                      key={h.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setDraft((d) => ({ ...d, hw: toggleInList(d.hw, h.id) }))}
                      className={chipClass(on)}
                    >
                      {h.name}
                      {h.labs ? <span className="ml-1 opacity-75">({h.labs})</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3">
            <span className="label text-xs">Availability &amp; team size</span>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium">
              <input
                type="checkbox"
                checked={draft.free}
                onChange={(e) => setDraft((d) => ({ ...d, free: e.target.checked }))}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Only show times with free spots
            </label>
            <div className="flex flex-col gap-1.5">
              <span className="muted text-xs">Minimum free seats on one bench</span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={draft.seats === null}
                  onClick={() => setDraft((d) => ({ ...d, seats: null }))}
                  className={chipClass(draft.seats === null)}
                >
                  Any
                </button>
                {Array.from({ length: Math.min(options.maxSeats, 8) }, (_, i) => i + 1).map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={draft.seats === n}
                    onClick={() => setDraft((d) => ({ ...d, seats: d.seats === n ? null : n }))}
                    className={chipClass(draft.seats === n)}
                  >
                    {n}+
                  </button>
                ))}
              </div>
            </div>
          </div>

          {options.weekdays.length >= 2 && (
            <div className="flex flex-col gap-2">
              <span className="label text-xs">Day of week</span>
              <div className="flex flex-wrap gap-1.5">
                {options.weekdays.map((day) => {
                  const on = draft.dow.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          dow: toggleInList(d.dow, day).sort((a, b) => a - b),
                        }))
                      }
                      className={chipClass(on)}
                    >
                      {WEEKDAY_LABELS[day] ?? day}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {options.kinds.length >= 2 && (
            <div className="flex flex-col gap-2">
              <span className="label text-xs">Session type</span>
              <div className="flex flex-wrap gap-1.5">
                {options.kinds.map((k) => {
                  const on = draft.kind.includes(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setDraft((d) => ({ ...d, kind: toggleInList(d.kind, k) }))}
                      className={chipClass(on)}
                    >
                      {sessionKindLabel(k) || k}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {options.hasAm && options.hasPm && (
            <div className="flex flex-col gap-2">
              <span className="label text-xs">Time of day</span>
              <div className="grid grid-cols-3 gap-2">
                {([
                  [null, "Any time"],
                  ["am", "Morning"],
                  ["pm", "Afternoon"],
                ] as [TimeOfDay | null, string][]).map(([val, label]) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={draft.tod === val}
                    onClick={() => setDraft((d) => ({ ...d, tod: val }))}
                    className={chipClass(draft.tod === val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {options.rooms.length >= 2 && (
            <div className="flex flex-col gap-2">
              <span className="label text-xs">Room</span>
              <div className="flex flex-wrap gap-1.5">
                {options.rooms.map((r) => {
                  const on = draft.room.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setDraft((d) => ({ ...d, room: toggleInList(d.room, r) }))}
                      className={chipClass(on)}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {mineTurnIds.length > 0 && (
            <label className="flex cursor-pointer items-center gap-2.5 border-t border-line pt-3 text-sm font-medium">
              <input
                type="checkbox"
                checked={draft.mine}
                onChange={(e) => setDraft((d) => ({ ...d, mine: e.target.checked }))}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Only show my booked slots
            </label>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            {draftCount > 0 ? (
              <button
                type="button"
                className="muted text-xs font-semibold underline-offset-2 hover:text-fg hover:underline"
                onClick={() => setDraft(EMPTY_FILTERS)}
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
              <button type="button" className="btn btn-sm" onClick={() => apply(draft)}>
                {previewDays.length === 0
                  ? "Show 0 days"
                  : `Show ${previewDays.length} ${previewDays.length === 1 ? "day" : "days"}`}
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}

/** Compact removable chips bar shown above the schedule whenever ≥ 1 filter is active. */
export function ActiveFilterBar({
  base,
  active,
  options,
  shownCount,
  totalCount,
  moveId,
  showAll,
}: {
  base: string;
  active: ScheduleFilters;
  options: FilterOptions;
  shownCount: number;
  totalCount: number;
  moveId?: string;
  showAll?: boolean;
}) {
  if (countActiveFilters(active) === 0) return null;

  const hwName = new Map(options.hardware.map((h) => [h.id, h.name]));
  const href = (next: ScheduleFilters) => buildScheduleFilterHref(base, next, { moveId, all: showAll });

  const chips: { key: string; label: string; removeHref: string }[] = [];
  for (const id of active.hw) {
    chips.push({
      key: `hw-${id}`,
      label: hwName.get(id) ?? "Hardware",
      removeHref: href({ ...active, hw: active.hw.filter((x) => x !== id) }),
    });
  }
  if (active.free) {
    chips.push({ key: "free", label: "Free spots only", removeHref: href({ ...active, free: false }) });
  }
  if (active.seats !== null) {
    chips.push({ key: "seats", label: `${active.seats}+ seats`, removeHref: href({ ...active, seats: null }) });
  }
  for (const d of active.dow) {
    chips.push({
      key: `dow-${d}`,
      label: WEEKDAY_LABELS[d] ?? String(d),
      removeHref: href({ ...active, dow: active.dow.filter((x) => x !== d) }),
    });
  }
  for (const k of active.kind) {
    chips.push({
      key: `kind-${k}`,
      label: sessionKindLabel(k) || k,
      removeHref: href({ ...active, kind: active.kind.filter((x) => x !== k) }),
    });
  }
  if (active.tod) {
    chips.push({
      key: "tod",
      label: active.tod === "am" ? "Morning" : "Afternoon",
      removeHref: href({ ...active, tod: null }),
    });
  }
  for (const r of active.room) {
    chips.push({
      key: `room-${r}`,
      label: r,
      removeHref: href({ ...active, room: active.room.filter((x) => x !== r) }),
    });
  }
  if (active.mine) {
    chips.push({ key: "mine", label: "My bookings", removeHref: href({ ...active, mine: false }) });
  }

  return (
    <div className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-muted/50 px-3.5 py-2.5 text-xs">
      <span className="muted font-medium tabular-nums">
        Showing <b className="text-fg">{shownCount}</b> of {totalCount} {totalCount === 1 ? "day" : "days"}:
      </span>
      {chips.map((c) => (
        <Link
          key={c.key}
          href={c.removeHref}
          className="inline-flex items-center gap-1.5 rounded-full border border-accent/35 bg-accent-soft px-2.5 py-1 font-semibold text-accent no-underline hover:bg-accent hover:text-accent-fg"
          aria-label={`Remove filter ${c.label}`}
        >
          <span>{c.label}</span>
          <span aria-hidden="true">×</span>
        </Link>
      ))}
      <Link
        href={href(EMPTY_FILTERS)}
        className="muted ml-auto font-semibold underline-offset-2 hover:text-fg hover:underline"
      >
        Clear all
      </Link>
    </div>
  );
}
