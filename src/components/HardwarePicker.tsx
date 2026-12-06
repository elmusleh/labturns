"use client";

import { useId, useMemo, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import {
  normalizeIncludedGroupIds,
  summarizeHardwareSelection,
  type HardwareOption,
} from "@/lib/hardware-selection";

type DialogBodyProps = {
  headingId: string;
  title: string;
  subtitle?: string;
  groups: HardwareOption[];
  seatsPerTurn: number;
  mode: "all" | "custom";
  setMode: (m: "all" | "custom") => void;
  selected: Set<string>;
  setSelected: (next: Set<string>) => void;
  lockedCounts?: Record<string, number>;
  query: string;
  setQuery: (q: string) => void;
  onClose: () => void;
  footer: React.ReactNode;
};

function HardwarePickerBody({
  headingId,
  title,
  subtitle,
  groups,
  seatsPerTurn,
  mode,
  setMode,
  selected,
  setSelected,
  lockedCounts = {},
  query,
  setQuery,
  onClose,
  footer,
}: DialogBodyProps) {
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q) return groups;
    return groups.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.labs && g.labs.toLowerCase().includes(q)),
    );
  }, [groups, q]);

  const effectiveGroups = useMemo(
    () => (mode === "all" ? groups : groups.filter((g) => selected.has(g.id))),
    [groups, mode, selected],
  );
  const totalUnits = effectiveGroups.reduce((sum, g) => sum + g.units, 0);
  const totalSeats = totalUnits * seatsPerTurn;

  const toggle = (id: string) => {
    if ((lockedCounts[id] ?? 0) > 0 && selected.has(id)) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const selectAll = () => setSelected(new Set(groups.map((g) => g.id)));
  const clearUnlocked = () => {
    const kept = new Set<string>();
    for (const [id, count] of Object.entries(lockedCounts)) {
      if (count > 0) kept.add(id);
    }
    setSelected(kept);
  };

  return (
    <div className="flex max-h-[90dvh] flex-col">
      <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-muted/35 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h3 id={headingId} className="text-lg font-extrabold">{title}</h3>
          {subtitle && <p className="muted mt-0.5 text-xs">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="btn-secondary btn-sm !min-h-9 !w-9 !px-0 shrink-0"
        >
          ×
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-4 sm:px-5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Hardware mode">
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border-2 p-3 transition-colors ${
              mode === "all"
                ? "border-accent bg-accent-soft/60"
                : "border-line bg-surface hover:border-line-strong"
            }`}
          >
            <input
              type="radio"
              checked={mode === "all"}
              onChange={() => setMode("all")}
              className="mt-0.5"
            />
            <span className="flex flex-col">
              <span className="text-sm font-semibold">All hardware</span>
              <span className="muted text-xs">Default · includes any hardware added later</span>
            </span>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border-2 p-3 transition-colors ${
              mode === "custom"
                ? "border-accent bg-accent-soft/60"
                : "border-line bg-surface hover:border-line-strong"
            }`}
          >
            <input
              type="radio"
              checked={mode === "custom"}
              onChange={() => setMode("custom")}
              className="mt-0.5"
            />
            <span className="flex flex-col">
              <span className="text-sm font-semibold">Selected only</span>
              <span className="muted text-xs">Pick specific hardware or lab visits</span>
            </span>
          </label>
        </div>

        {mode === "custom" && (
          <div className="flex flex-col gap-2.5">
            {groups.length >= 2 && (
              <div>
                <label className="sr-only" htmlFor={`${headingId}-search`}>Search hardware</label>
                <input
                  id={`${headingId}-search`}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search hardware or “Used for”…"
                  className="field !min-h-9 !py-1.5 text-sm"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-3">
                <button type="button" onClick={selectAll} className="link font-semibold">
                  Select all
                </button>
                <button type="button" onClick={clearUnlocked} className="link font-semibold">
                  Clear
                </button>
              </div>
              <span className="muted tabular-nums">
                <b className="text-fg">{selected.size}</b> of {groups.length} selected ·{" "}
                <b className="text-fg">{totalUnits}</b> {totalUnits === 1 ? "unit" : "units"} ({totalSeats} seats/turn)
              </span>
            </div>

            {groups.length === 0 ? (
              <p className="muted rounded-lg border border-line bg-surface-muted/40 p-3 text-xs">
                No hardware configured yet. Add hardware on the Hardware page first.
              </p>
            ) : filtered.length === 0 ? (
              <p className="muted rounded-lg border border-line bg-surface-muted/40 p-3 text-xs">
                No hardware matches &ldquo;{query.trim()}&rdquo;.
              </p>
            ) : (
              <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto rounded-lg border border-line bg-surface-muted/25 p-2">
                {filtered.map((g) => {
                  const checked = selected.has(g.id);
                  const bookedCount = lockedCounts[g.id] ?? 0;
                  const locked = bookedCount > 0 && checked;
                  return (
                    <li key={g.id}>
                      <label
                        className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm transition-colors ${
                          locked
                            ? "cursor-not-allowed border-line bg-surface-muted/60"
                            : checked
                              ? "cursor-pointer border-accent/50 bg-accent-soft/45"
                              : "cursor-pointer border-transparent bg-surface hover:border-line"
                        }`}
                        title={locked ? "Has active bookings in this session — cancel or move them in Bookings first" : undefined}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={locked}
                            onChange={() => toggle(g.id)}
                          />
                          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="truncate font-semibold">{g.name}</span>
                            {g.labs && (
                              <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[11px] font-medium text-muted">
                                {g.labs}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
                          {bookedCount > 0 && (
                            <span className="rounded bg-warn-bg px-1.5 py-0.5 text-[11px] font-semibold text-warn">
                              {bookedCount} booked
                            </span>
                          )}
                          <span className={g.units > 0 ? "muted" : "text-warn"}>
                            {g.units} {g.units === 1 ? "unit" : "units"}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}

            {selected.size === 0 && groups.length > 0 && (
              <p className="text-xs font-medium text-warn">
                Select at least one hardware option, or switch back to All hardware.
              </p>
            )}
            {Object.values(lockedCounts).some((n) => n > 0) && (
              <p className="muted text-xs">
                Hardware with active bookings stays checked so student reservations aren&apos;t disrupted.
              </p>
            )}
          </div>
        )}

        {mode === "all" && (
          <p className="muted rounded-lg border border-line bg-surface-muted/35 px-3 py-2.5 text-xs">
            All <b className="text-fg">{groups.length}</b> hardware {groups.length === 1 ? "group" : "groups"} (
            <b className="text-fg">{totalUnits}</b> {totalUnits === 1 ? "unit" : "units"} · {totalSeats} seats/turn) will be available in this session.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-muted/30 px-4 py-3 sm:px-5">
        {footer}
      </div>
    </div>
  );
}

/**
 * Compact form field + stacked modal dialog for selecting hardware inside AddSessionModal / EditSeriesModal.
 * Emits hidden inputs `hardware_mode` ("all" | "custom") and `included_group_ids` (comma-separated UUIDs).
 */
export function HardwarePickerField({
  groups,
  seatsPerTurn,
  value,
  onChange,
  subtitle = "Choose which hardware options students can book in this session.",
}: {
  groups: HardwareOption[];
  seatsPerTurn: number;
  value: string[] | null;
  onChange: (next: string[] | null) => void;
  subtitle?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [draftMode, setDraftMode] = useState<"all" | "custom">(value ? "custom" : "all");
  const [draftSelected, setDraftSelected] = useState<Set<string>>(() => new Set(value ?? groups.map((g) => g.id)));
  const [query, setQuery] = useState("");

  const summary = useMemo(() => summarizeHardwareSelection(value, groups), [value, groups]);

  const open = () => {
    const normalized = normalizeIncludedGroupIds(value, groups);
    setDraftMode(normalized ? "custom" : "all");
    setDraftSelected(new Set(normalized ?? groups.map((g) => g.id)));
    setQuery("");
    dialog.current?.showModal();
  };

  const confirm = () => {
    if (draftMode === "all") {
      onChange(null);
    } else {
      const normalized = normalizeIncludedGroupIds([...draftSelected], groups);
      onChange(normalized);
    }
    dialog.current?.close();
  };

  const canConfirm = draftMode === "all" || draftSelected.size > 0 || groups.length === 0;

  return (
    <div className="flex flex-col gap-1.5">
      <input type="hidden" name="hardware_mode" value={summary.isCustom ? "custom" : "all"} />
      <input type="hidden" name="included_group_ids" value={summary.isCustom && value ? value.join(",") : ""} />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-muted/30 px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">Hardware</span>
          <span
            title={summary.tooltip}
            className={`max-w-[16rem] truncate rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
              summary.isCustom
                ? "border-accent/40 bg-accent-soft text-accent"
                : "border-line bg-surface text-fg"
            }`}
          >
            {summary.label}
          </span>
          {groups.length > 0 && (
            <span className="muted text-xs tabular-nums">
              {summary.totalUnits} {summary.totalUnits === 1 ? "unit" : "units"}
            </span>
          )}
        </div>
        {groups.length > 0 && (
          <button type="button" onClick={open} className="btn-secondary btn-sm !min-h-8 !py-1 text-xs">
            Customize…
          </button>
        )}
      </div>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/55"
      >
        <HardwarePickerBody
          headingId={headingId}
          title="Hardware for this session"
          subtitle={subtitle}
          groups={groups}
          seatsPerTurn={seatsPerTurn}
          mode={draftMode}
          setMode={setDraftMode}
          selected={draftSelected}
          setSelected={setDraftSelected}
          query={query}
          setQuery={setQuery}
          onClose={() => dialog.current?.close()}
          footer={
            <>
              <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-sm disabled:cursor-not-allowed disabled:opacity-45"
                disabled={!canConfirm}
                onClick={confirm}
              >
                Confirm
              </button>
            </>
          }
        />
      </dialog>
    </div>
  );
}

/**
 * Standalone button + modal dialog for editing hardware on an existing session card.
 */
export function SessionHardwareModal({
  action,
  sessionId,
  sessionLabel,
  groups,
  seatsPerTurn,
  includedGroupIds,
  bookedCounts,
}: {
  action: (formData: FormData) => Promise<void>;
  sessionId: string;
  sessionLabel: string;
  groups: HardwareOption[];
  seatsPerTurn: number;
  includedGroupIds: string[] | null;
  bookedCounts: Record<string, number>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [draftMode, setDraftMode] = useState<"all" | "custom">(includedGroupIds ? "custom" : "all");
  const [draftSelected, setDraftSelected] = useState<Set<string>>(() => new Set(includedGroupIds ?? groups.map((g) => g.id)));
  const [query, setQuery] = useState("");

  const summary = useMemo(() => summarizeHardwareSelection(includedGroupIds, groups), [includedGroupIds, groups]);

  const open = () => {
    const normalized = normalizeIncludedGroupIds(includedGroupIds, groups);
    setDraftMode(normalized ? "custom" : "all");
    const initial = new Set(normalized ?? groups.map((g) => g.id));
    for (const [id, count] of Object.entries(bookedCounts)) {
      if (count > 0) initial.add(id);
    }
    setDraftSelected(initial);
    setQuery("");
    dialog.current?.showModal();
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const canSave = draftMode === "all" || draftSelected.size > 0 || groups.length === 0;

  return (
    <>
      <button
        type="button"
        onClick={open}
        title={summary.tooltip}
        className="btn-secondary btn-sm"
      >
        <span>Hardware</span>
        {summary.isCustom && (
          <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-accent">
            {summary.selectedCount}/{groups.length}
          </span>
        )}
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/55"
      >
        <form action={handleAction}>
          <input type="hidden" name="sessionId" value={sessionId} />
          <input type="hidden" name="hardware_mode" value={draftMode} />
          <input
            type="hidden"
            name="included_group_ids"
            value={draftMode === "custom" ? [...draftSelected].join(",") : ""}
          />
          <HardwarePickerBody
            headingId={headingId}
            title="Session hardware"
            subtitle={sessionLabel}
            groups={groups}
            seatsPerTurn={seatsPerTurn}
            mode={draftMode}
            setMode={setDraftMode}
            selected={draftSelected}
            setSelected={setDraftSelected}
            lockedCounts={bookedCounts}
            query={query}
            setQuery={setQuery}
            onClose={() => dialog.current?.close()}
            footer={
              <>
                <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
                  Cancel
                </button>
                <SubmitButton
                  className="btn btn-sm disabled:cursor-not-allowed disabled:opacity-45"
                  pendingLabel="Saving…"
                  disabled={!canSave}
                >
                  Save hardware
                </SubmitButton>
              </>
            }
          />
        </form>
      </dialog>
    </>
  );
}
