"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { HardwarePickerField } from "@/components/HardwarePicker";
import { SubmitButton } from "@/components/SubmitButton";
import type { HardwareOption } from "@/lib/hardware-selection";
import {
  describeRecurrence,
  generateOccurrences,
  isoWeekday,
  monthlyNthLabel,
  previewTurnSlots,
  sessionTimeWarnings,
  type EndsType,
  type HolidayRange,
  type MonthlyMode,
  type RecurrenceFreq,
  type RecurrenceRule,
} from "@/lib/recurrence";
import type { RetentionMode } from "@/lib/retention";
import { sessionKindLabel } from "@/lib/schedule";
import { addDays, berlinMidnight, formatShortDay } from "@/lib/time";

const ADD_NEW_TYPE = "__add_new__";

const WEEKDAYS = [
  { iso: 1, short: "M", label: "Monday" },
  { iso: 2, short: "T", label: "Tuesday" },
  { iso: 3, short: "W", label: "Wednesday" },
  { iso: 4, short: "T", label: "Thursday" },
  { iso: 5, short: "F", label: "Friday" },
  { iso: 6, short: "S", label: "Saturday" },
  { iso: 7, short: "S", label: "Sunday" },
] as const;

const FREQ_UNITS: Record<RecurrenceFreq, [string, string]> = {
  daily: ["day", "days"],
  weekly: ["week", "weeks"],
  monthly: ["month", "months"],
  yearly: ["year", "years"],
};

export type EditableSeries = {
  id: string;
  title: string | null;
  kind: string;
  start_time: string;
  end_time: string;
  turn_minutes: number | null;
  gap_minutes: number;
  freq: string;
  interval_n: number;
  weekdays: number[] | null;
  monthly_mode: string;
  start_date: string;
  ends_type: string;
  ends_on: string | null;
  ends_count: number | null;
  room: string | null;
  max_people: number | null;
  contact: string | null;
  note: string | null;
  included_group_ids: string[] | null;
  scheduleLabel: string;
};

type Props = {
  action: (formData: FormData) => Promise<void>;
  series: EditableSeries;
  upcomingCount: number;
  upcomingBookedCount?: number;
  defaultTurnMinutes?: number | null;
  retentionMode?: RetentionMode;
  deleteAfter?: string | null;
  timezone?: string | null;
  today: string;
  holidays?: HolidayRange[];
  sessionTypes: string[];
  knownRooms: string[];
  hardwareGroups?: HardwareOption[];
  /** Other labs this admin manages, offered for optional cross-lab session sharing. */
  shareableLabs?: { id: string; label: string }[];
  initialSharedLabIds?: string[];
  /** Staff suggested for the contact field ("Lab assistant · email"); any text still works. */
  contactSuggestions?: string[];
};

const shortTime = (t: string) => t.slice(0, 5);

/**
 * Full recurring schedule editor: edits time window, turn length, break, repeat pattern,
 * end condition, hardware, and metadata. Syncs unbooked upcoming sessions safely while
 * never cancelling or rescheduling any session that already has active bookings.
 */
export function EditSeriesModal({
  action,
  series,
  upcomingCount,
  upcomingBookedCount = 0,
  defaultTurnMinutes = null,
  retentionMode = "semester",
  deleteAfter = null,
  timezone = null,
  today,
  holidays = [],
  sessionTypes,
  knownRooms,
  hardwareGroups = [],
  shareableLabs = [],
  initialSharedLabIds = [],
  contactSuggestions = [],
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const startInput = useRef<HTMLInputElement>(null);
  const customTypeInput = useRef<HTMLInputElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const roomListId = `${uid}-rooms`;

  const initKindLabel = sessionKindLabel(series.kind);
  const initStart = shortTime(series.start_time);
  const initEnd = shortTime(series.end_time);
  const availableTypes = useMemo(() => {
    if (!initKindLabel) return sessionTypes;
    if (sessionTypes.some((t) => t.toLowerCase() === initKindLabel.toLowerCase())) return sessionTypes;
    return [initKindLabel, ...sessionTypes];
  }, [sessionTypes, initKindLabel]);

  const computeTurnMode = (): "whole" | "fixed" => {
    const resolved = series.turn_minutes ?? defaultTurnMinutes;
    if (resolved === null) return "whole";
    const dur = Math.max(0, (Date.parse(`2000-01-01T${initEnd}:00Z`) - Date.parse(`2000-01-01T${initStart}:00Z`)) / 60_000);
    if (dur > 0 && resolved >= Math.round(dur)) return "whole";
    return "fixed";
  };

  const computeGapMode = (): "none" | "custom" => (series.gap_minutes > 0 ? "custom" : "none");

  const [start, setStart] = useState(initStart);
  const [end, setEnd] = useState(initEnd);
  const [turnMode, setTurnMode] = useState<"whole" | "fixed">(computeTurnMode);
  const [turnVal, setTurnVal] = useState(String(series.turn_minutes ?? defaultTurnMinutes ?? 60));
  const [gapMode, setGapMode] = useState<"none" | "custom">(computeGapMode);
  const [gapVal, setGapVal] = useState(String(series.gap_minutes > 0 ? series.gap_minutes : 15));

  const [freq, setFreq] = useState<RecurrenceFreq>((series.freq as RecurrenceFreq) || "weekly");
  const [interval, setInterval] = useState(Math.max(1, series.interval_n || 1));
  const [weekdays, setWeekdays] = useState<number[]>(
    series.weekdays && series.weekdays.length > 0 ? [...series.weekdays].sort((a, b) => a - b) : [isoWeekday(series.start_date)],
  );
  const [monthlyMode, setMonthlyMode] = useState<MonthlyMode>((series.monthly_mode as MonthlyMode) || "day_of_month");
  const [endsType, setEndsType] = useState<EndsType>((series.ends_type as EndsType) || "never");
  const [endsOn, setEndsOn] = useState(series.ends_on ?? addDays(today, 90));
  const [endsCount, setEndsCount] = useState(series.ends_count ?? 10);

  const [title, setTitle] = useState(series.title ?? "");
  const [selectedType, setSelectedType] = useState(initKindLabel);
  const [customType, setCustomType] = useState("");
  const [room, setRoom] = useState(series.room ?? "");
  const [maxPeople, setMaxPeople] = useState(series.max_people ? String(series.max_people) : "");
  const [contact, setContact] = useState(series.contact ?? "");
  const [note, setNote] = useState(series.note ?? "");
  const [includedGroupIds, setIncludedGroupIds] = useState<string[] | null>(series.included_group_ids ?? null);
  const [sharedLabIds, setSharedLabIds] = useState<string[]>(initialSharedLabIds);
  const [applyFuture, setApplyFuture] = useState(upcomingCount > 0);

  const addingCustomType = selectedType === ADD_NEW_TYPE;
  const effectiveKind = addingCustomType ? customType.trim() : selectedType;
  const customTypeInvalid = addingCustomType && customType.trim().length === 0;
  const timeInvalid = end <= start;
  const endDateInvalid = endsType === "until" && (!endsOn || endsOn < series.start_date);
  const roomChanged = (room.trim() || null) !== (series.room?.trim() || null);

  const sessionMinutes = Math.max(0, (Date.parse(`2000-01-01T${end}:00Z`) - Date.parse(`2000-01-01T${start}:00Z`)) / 60_000) || 0;
  const wholeSessionMin = Math.max(15, Math.min(240, Math.round(sessionMinutes) || 60));
  const effectiveTurnMin =
    turnMode === "whole"
      ? wholeSessionMin
      : Number(turnVal) >= 15
        ? Number(turnVal)
        : 60;
  const submittedTurnMinutes = turnMode === "whole" ? String(wholeSessionMin) : turnVal;
  const effectiveGapMin = gapMode === "none" ? 0 : Math.max(0, Number(gapVal) || 0);

  const turnSlots = useMemo(
    () => (!timeInvalid ? previewTurnSlots(start, end, effectiveTurnMin, effectiveGapMin) : []),
    [timeInvalid, start, end, effectiveTurnMin, effectiveGapMin],
  );
  const turnCount = turnSlots.length;
  const timeWarnings = useMemo(
    () => (!timeInvalid ? sessionTimeWarnings(start, end, turnMode, effectiveTurnMin, effectiveGapMin) : []),
    [timeInvalid, start, end, turnMode, effectiveTurnMin, effectiveGapMin],
  );
  const toggleSharedLab = (labId: string) =>
    setSharedLabIds((prev) => (prev.includes(labId) ? prev.filter((id) => id !== labId) : [...prev, labId]));

  const rule: RecurrenceRule = useMemo(
    () => ({
      freq,
      interval,
      weekdays: freq === "weekly" ? weekdays : undefined,
      monthlyMode,
      startDate: series.start_date,
      endsType,
      endsOn: endsType === "until" ? endsOn : null,
      endsCount: endsType === "count" ? endsCount : null,
    }),
    [freq, interval, weekdays, monthlyMode, series.start_date, endsType, endsOn, endsCount],
  );

  const nextDatesPreview = useMemo(() => {
    if (endDateInvalid) return { dates: [] as string[], skippedHolidays: 0 };
    const horizon = addDays(today, 365);
    const withHolidays = generateOccurrences(rule, { minDate: today, maxDate: horizon, maxCount: 4, excludedRanges: holidays });
    const withoutHolidays = holidays.length > 0 ? generateOccurrences(rule, { minDate: today, maxDate: horizon, maxCount: 4 }) : withHolidays;
    const withSet = new Set(withHolidays);
    const skippedHolidays = withoutHolidays.filter((d) => !withSet.has(d)).length;
    return { dates: withHolidays, skippedHolidays };
  }, [rule, today, holidays, endDateInvalid]);

  const [unitSingular, unitPlural] = FREQ_UNITS[freq];
  const dayNum = Number(series.start_date.slice(8, 10)) || 1;
  const segBtn = (active: boolean) =>
    `min-h-10 sm:min-h-8 flex-1 cursor-pointer rounded-md border px-2 py-1.5 text-xs font-semibold transition-colors ${
      active ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
    }`;

  const toggleWeekday = (iso: number) => {
    setWeekdays((prev) => {
      if (prev.includes(iso)) {
        return prev.length > 1 ? prev.filter((d) => d !== iso) : prev;
      }
      return [...prev, iso].sort((a, b) => a - b);
    });
  };

  const open = () => {
    setStart(initStart);
    setEnd(initEnd);
    setTurnMode(computeTurnMode());
    setTurnVal(String(series.turn_minutes ?? defaultTurnMinutes ?? 60));
    setGapMode(computeGapMode());
    setGapVal(String(series.gap_minutes > 0 ? series.gap_minutes : 15));
    setFreq((series.freq as RecurrenceFreq) || "weekly");
    setInterval(Math.max(1, series.interval_n || 1));
    setWeekdays(series.weekdays && series.weekdays.length > 0 ? [...series.weekdays].sort((a, b) => a - b) : [isoWeekday(series.start_date)]);
    setMonthlyMode((series.monthly_mode as MonthlyMode) || "day_of_month");
    setEndsType((series.ends_type as EndsType) || "never");
    setEndsOn(series.ends_on ?? addDays(today, 90));
    setEndsCount(series.ends_count ?? 10);
    setTitle(series.title ?? "");
    setSelectedType(initKindLabel);
    setCustomType("");
    setRoom(series.room ?? "");
    setMaxPeople(series.max_people ? String(series.max_people) : "");
    setContact(series.contact ?? "");
    setNote(series.note ?? "");
    setIncludedGroupIds(series.included_group_ids ?? null);
    setSharedLabIds(initialSharedLabIds);
    setApplyFuture(upcomingCount > 0);
    dialog.current?.showModal();
    window.requestAnimationFrame(() => startInput.current?.focus());
  };

  const handleTypeSelect = (val: string) => {
    setSelectedType(val);
    if (val === ADD_NEW_TYPE) {
      window.requestAnimationFrame(() => customTypeInput.current?.focus());
    }
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const unbookedUpcoming = Math.max(0, upcomingCount - upcomingBookedCount);

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="edit" className="h-3.5 w-3.5 shrink-0" />
        <span>Edit</span>
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(42rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <form action={handleAction} className="flex max-h-[94dvh] flex-col">
          <input type="hidden" name="seriesId" value={series.id} />
          <input type="hidden" name="kind" value={effectiveKind} />
          <input type="hidden" name="apply_future" value={applyFuture ? "yes" : "no"} />
          <input type="hidden" name="turn_minutes" value={submittedTurnMinutes} />
          <input type="hidden" name="gap_minutes" value={String(effectiveGapMin)} />
          <input type="hidden" name="freq" value={freq} />
          <input type="hidden" name="interval" value={String(interval)} />
          <input type="hidden" name="weekdays" value={weekdays.join(",")} />
          <input type="hidden" name="monthly_mode" value={monthlyMode} />
          <input type="hidden" name="ends_type" value={endsType} />
          <input type="hidden" name="ends_on" value={endsType === "until" ? endsOn : ""} />
          <input type="hidden" name="ends_count" value={endsType === "count" ? String(endsCount) : ""} />
          {shareableLabs.length > 0 && (
            <>
              <input type="hidden" name="shared_project_ids_present" value="1" />
              <input type="hidden" name="shared_project_ids" value={sharedLabIds.join(",")} />
            </>
          )}

          <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-muted/35 px-4 py-3.5 sm:px-6 sm:py-4">
            <div className="min-w-0">
              <p className="eyebrow">Recurring schedule</p>
              <h2 id={headingId} className="text-xl font-extrabold">Edit recurring schedule</h2>
              <p className="muted mt-0.5 text-xs">{series.scheduleLabel}</p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-9 sm:!w-9"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            {/* Section 1: Time & Turns */}
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
                <Icon name="clock" className="h-3.5 w-3.5" />
                <span>Time &amp; turns</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-start`}>Start</label>
                  <input
                    ref={startInput}
                    id={`${uid}-start`}
                    name="start"
                    type="time"
                    required
                    value={start}
                    onChange={(e) => setStart(e.target.value)}
                    className="field text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-end`}>End</label>
                  <input
                    id={`${uid}-end`}
                    name="end"
                    type="time"
                    required
                    value={end}
                    onChange={(e) => setEnd(e.target.value)}
                    className="field text-sm tabular-nums"
                  />
                </div>
              </div>
              {timeInvalid && <p className="text-xs font-medium text-bad">End time must be after start time.</p>}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <span className="label text-xs">Turn length</span>
                  <div className="inline-flex rounded-lg border border-line-strong bg-surface-muted p-0.5" role="group" aria-label="Turn length">
                    <button type="button" aria-pressed={turnMode === "whole"} onClick={() => setTurnMode("whole")} className={segBtn(turnMode === "whole")}>
                      Whole session
                    </button>
                    <button type="button" aria-pressed={turnMode === "fixed"} onClick={() => setTurnMode("fixed")} className={segBtn(turnMode === "fixed")}>
                      Fixed (min)
                    </button>
                  </div>
                  {turnMode === "fixed" && (
                    <div className="flex items-center gap-2">
                      <label className="sr-only" htmlFor={`${uid}-tm`}>Turn length in minutes</label>
                      <input id={`${uid}-tm`} type="number" min={15} max={240} step={5} required value={turnVal} onChange={(e) => setTurnVal(e.target.value)} className="field !min-h-10 !py-1.5 text-sm tabular-nums" />
                      <span className="muted shrink-0 text-xs">min</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="label text-xs">Break between turns</span>
                  <div className="inline-flex rounded-lg border border-line-strong bg-surface-muted p-0.5" role="group" aria-label="Break between turns">
                    <button type="button" aria-pressed={gapMode === "none"} onClick={() => setGapMode("none")} className={segBtn(gapMode === "none")}>
                      None
                    </button>
                    <button type="button" aria-pressed={gapMode === "custom"} onClick={() => setGapMode("custom")} className={segBtn(gapMode === "custom")}>
                      Custom (min)
                    </button>
                  </div>
                  {gapMode === "custom" && (
                    <div className="flex items-center gap-2">
                      <label className="sr-only" htmlFor={`${uid}-gap`}>Break between turns in minutes</label>
                      <input id={`${uid}-gap`} type="number" min={5} max={120} step={5} required value={gapVal} onChange={(e) => setGapVal(e.target.value)} className="field !min-h-10 !py-1.5 text-sm tabular-nums" />
                      <span className="muted shrink-0 text-xs">min</span>
                    </div>
                  )}
                </div>
              </div>
              {!timeInvalid && turnCount > 0 && (
                <p className="muted text-xs tabular-nums">
                  Creates <b className="text-fg">{turnCount} {turnCount === 1 ? "turn" : "turns"}</b> per unit (
                  {turnSlots.slice(0, 5).map((s) => `${s.start}–${s.end}`).join(", ")}
                  {turnSlots.length > 5 ? ", …" : ""})
                  {effectiveGapMin > 0 ? ` · ${effectiveGapMin} min break` : ""}
                </p>
              )}
              {timeWarnings.length > 0 && (
                <div role="note" className="flex flex-col gap-1 rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
                  <p className="font-semibold">Please double-check the session times:</p>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {timeWarnings.map((w) => (
                      <li key={w.code}>{w.message}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Section 2: Repeat Pattern */}
            <div className="flex flex-col gap-3 border-t border-line pt-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
                <Icon name="repeat" className="h-3.5 w-3.5" />
                <span>Repeat pattern</span>
              </div>

              <div className="flex flex-col gap-3.5 rounded-xl border border-accent-border/80 bg-accent-soft/30 p-3.5 text-sm">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-freq`}>Frequency</label>
                    <select
                      id={`${uid}-freq`}
                      value={freq}
                      onChange={(e) => setFreq(e.target.value as RecurrenceFreq)}
                      className="field !min-h-10 !py-1.5 text-sm"
                    >
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-interval`}>Repeat every</label>
                    <div className="flex items-center gap-2">
                      <input
                        id={`${uid}-interval`}
                        type="number"
                        min={1}
                        max={52}
                        value={interval}
                        onChange={(e) => setInterval(Math.max(1, Math.min(52, Math.trunc(Number(e.target.value) || 1))))}
                        className="field !min-h-10 !w-20 !py-1 text-center text-sm tabular-nums"
                      />
                      <span className="text-sm font-medium">{interval === 1 ? unitSingular : unitPlural}</span>
                    </div>
                  </div>
                </div>

                {freq === "weekly" && (
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold">Repeat on</span>
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Repeat on weekdays">
                      {WEEKDAYS.map((wd) => {
                        const active = weekdays.includes(wd.iso);
                        return (
                          <button
                            key={wd.iso}
                            type="button"
                            aria-label={wd.label}
                            aria-pressed={active}
                            title={wd.label}
                            onClick={() => toggleWeekday(wd.iso)}
                            className={`grid h-10 w-10 cursor-pointer place-items-center rounded-full border text-xs font-bold transition-colors sm:h-9 sm:w-9 ${
                              active
                                ? "border-accent bg-accent text-accent-fg shadow-[var(--shadow-xs)]"
                                : "border-line-strong bg-surface text-fg hover:border-accent"
                            }`}
                          >
                            {wd.short}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {freq === "monthly" && (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={`${uid}-monthly-mode`} className="text-xs font-semibold">Repeat on</label>
                    <select
                      id={`${uid}-monthly-mode`}
                      value={monthlyMode}
                      onChange={(e) => setMonthlyMode(e.target.value as MonthlyMode)}
                      className="field !min-h-10 !py-1.5 text-sm"
                    >
                      <option value="day_of_month">Same day of month (day {dayNum})</option>
                      <option value="nth_weekday">Same weekday position ({monthlyNthLabel(series.start_date).replace(/^Monthly on the /, "")})</option>
                    </select>
                  </div>
                )}

                <fieldset className="flex flex-col gap-2 border-t border-line/70 pt-3">
                  <legend className="mb-1 text-xs font-semibold">Ends</legend>
                  <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm">
                    <input type="radio" name={`${uid}_ends`} checked={endsType === "never"} onChange={() => setEndsType("never")} />
                    <span>
                      Never{" "}
                      <span className="muted text-xs">
                        {retentionMode === "semester" && deleteAfter ? `(rolling · stops after ${deleteAfter})` : "(rolling)"}
                      </span>
                    </span>
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm">
                      <input type="radio" name={`${uid}_ends`} checked={endsType === "until"} onChange={() => setEndsType("until")} />
                      <span>On date</span>
                    </label>
                    <input
                      type="date"
                      aria-label="Repeat end date"
                      disabled={endsType !== "until"}
                      min={series.start_date}
                      max={retentionMode === "semester" && deleteAfter ? deleteAfter : undefined}
                      value={endsOn}
                      onChange={(e) => setEndsOn(e.target.value)}
                      className="field !min-h-9 !w-auto !py-1 text-sm"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm">
                      <input type="radio" name={`${uid}_ends`} checked={endsType === "count"} onChange={() => setEndsType("count")} />
                      <span>After</span>
                    </label>
                    <input
                      type="number"
                      aria-label="Number of occurrences"
                      disabled={endsType !== "count"}
                      min={1}
                      max={200}
                      value={endsCount}
                      onChange={(e) => setEndsCount(Math.max(1, Math.min(200, Math.trunc(Number(e.target.value) || 1))))}
                      className="field !min-h-9 !w-20 !py-1 text-center text-sm tabular-nums"
                    />
                    <span className="muted text-xs">{endsCount === 1 ? "occurrence" : "occurrences"}</span>
                  </div>
                  {endDateInvalid && (
                    <p className="text-xs font-medium text-bad">End date must be on or after the series start date ({series.start_date}).</p>
                  )}
                </fieldset>

                <div className="flex flex-col gap-1 border-t border-line/70 pt-2.5 text-xs">
                  <p className="font-semibold text-fg">{describeRecurrence(rule)}</p>
                  {nextDatesPreview.dates.length > 0 && (
                    <p className="muted">
                      Next dates:{" "}
                      {nextDatesPreview.dates
                        .slice(0, 3)
                        .map((d) => formatShortDay(berlinMidnight(d, timezone), timezone))
                        .join(" · ")}
                      {nextDatesPreview.dates.length > 3 ? " …" : ""}
                      {nextDatesPreview.skippedHolidays > 0 ? ` (skips ${nextDatesPreview.skippedHolidays} holiday ${nextDatesPreview.skippedHolidays === 1 ? "day" : "days"})` : ""}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Section 3: Hardware */}
            {hardwareGroups.length > 0 && (
              <div className="border-t border-line pt-4">
                <HardwarePickerField
                  groups={hardwareGroups}
                  value={includedGroupIds}
                  onChange={setIncludedGroupIds}
                  subtitle="Choose which hardware options are available in this recurring schedule. Booked hardware on existing sessions is always preserved."
                />
              </div>
            )}

            {/* Section 3b: Optional cross-lab sharing */}
            {shareableLabs.length > 0 && (
              <div className="flex flex-col gap-2 border-t border-line pt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="label text-xs">Share with other labs (optional)</span>
                  {sharedLabIds.length > 0 && (
                    <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                      Shared with {sharedLabIds.length}
                    </span>
                  )}
                </div>
                <p className="muted text-xs">
                  New occurrences (and upcoming sessions when &ldquo;Also apply to upcoming&rdquo; is checked) will appear on the checked lab&apos;s schedule using this lab&apos;s hardware pool.
                </p>
                <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface-muted/35 p-3">
                  {shareableLabs.map((lab) => (
                    <label key={lab.id} className="flex cursor-pointer items-center gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        checked={sharedLabIds.includes(lab.id)}
                        onChange={() => toggleSharedLab(lab.id)}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <span className="min-w-0 truncate">{lab.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Section 4: Details */}
            <div className="flex flex-col gap-3.5 border-t border-line pt-4">
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[1.35fr_1fr]">
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-title`}>Title (optional)</label>
                  <input
                    id={`${uid}-title`}
                    name="title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={80}
                    placeholder="e.g. Lab 3: Balance Control"
                    className="field text-sm"
                  />
                </div>

                <div>
                  <label className="label text-xs" htmlFor={`${uid}-type`}>Session type</label>
                  <select
                    id={`${uid}-type`}
                    value={selectedType}
                    onChange={(e) => handleTypeSelect(e.target.value)}
                    className="field text-sm"
                  >
                    {availableTypes.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                    <option value="">No label</option>
                    <option value={ADD_NEW_TYPE}>+ Add new type…</option>
                  </select>
                </div>
              </div>

              {addingCustomType && (
                <div className="-mt-1 rounded-xl border border-accent-border bg-accent-soft/40 p-3.5">
                  <label className="label text-xs" htmlFor={`${uid}-custom-type`}>New session type name</label>
                  <input
                    ref={customTypeInput}
                    id={`${uid}-custom-type`}
                    type="text"
                    maxLength={40}
                    required
                    value={customType}
                    onChange={(e) => setCustomType(e.target.value)}
                    placeholder="e.g. Official, Workshop, Open practice"
                    className="field !min-h-10 !py-1.5 text-sm"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[1.35fr_1fr]">
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-room`}>Room / location (optional)</label>
                  <input
                    id={`${uid}-room`}
                    name="room"
                    list={knownRooms.length > 0 ? roomListId : undefined}
                    value={room}
                    onChange={(e) => setRoom(e.target.value)}
                    maxLength={80}
                    placeholder="e.g. Room C120, Robotics Lab"
                    className="field text-sm"
                  />
                  {knownRooms.length > 0 && (
                    <datalist id={roomListId}>
                      {knownRooms.map((r) => (
                        <option key={r} value={r} />
                      ))}
                    </datalist>
                  )}
                </div>

                <div>
                  <label className="label text-xs" htmlFor={`${uid}-mp`}>Room limit (people at once)</label>
                  <input
                    id={`${uid}-mp`}
                    name="max_people"
                    type="number"
                    min={1}
                    max={500}
                    value={maxPeople}
                    onChange={(e) => setMaxPeople(e.target.value)}
                    placeholder="No limit"
                    className="field text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="label text-xs" htmlFor={`${uid}-contact`}>Contact on the day (optional)</label>
                <input
                  id={`${uid}-contact`}
                  name="contact"
                  maxLength={160}
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  list={contactSuggestions.length > 0 ? `${uid}-contacts` : undefined}
                  placeholder="Pick a staff member or type an email"
                  className="field text-sm"
                />
                {contactSuggestions.length > 0 && (
                  <datalist id={`${uid}-contacts`}>
                    {contactSuggestions.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                )}
              </div>

              <div>
                <label className="label text-xs" htmlFor={`${uid}-note`}>Description / note (optional)</label>
                <textarea
                  id={`${uid}-note`}
                  name="note"
                  rows={2}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional instructions shown on the schedule…"
                  className="field !min-h-[4.5rem] !py-2 text-sm"
                />
              </div>
            </div>

            {upcomingCount > 0 && (
              <div className="rounded-xl border border-line bg-surface-muted/45 p-3.5 text-sm">
                <label className="flex cursor-pointer items-start gap-2.5 font-medium">
                  <input
                    type="checkbox"
                    checked={applyFuture}
                    onChange={(e) => setApplyFuture(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                  />
                  <span>
                    Also apply to upcoming sessions ({upcomingCount} scheduled
                    {upcomingBookedCount > 0 ? `, ${unbookedUpcoming} unbooked` : ""})
                  </span>
                </label>
                <p className="muted mt-1.5 pl-6 text-xs">
                  {upcomingBookedCount > 0
                    ? `${upcomingBookedCount} upcoming ${upcomingBookedCount === 1 ? "session already has" : "sessions already have"} active bookings and will NEVER be cancelled or rescheduled — only room, details, and newly added hardware update. Unbooked sessions sync to the new time, turns, and repeat days automatically.`
                    : "Unbooked upcoming sessions update to the new time, turns, repeat days, and details automatically. Past sessions are never modified."}
                  {applyFuture && roomChanged ? " Students with active bookings are emailed about the room change." : ""}
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-line bg-surface-muted/25 px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-6">
            <button
              type="button"
              className="btn-secondary btn-sm w-full sm:w-auto"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <SubmitButton
              className="btn btn-sm w-full sm:w-auto"
              disabled={customTypeInvalid || timeInvalid || endDateInvalid}
              pendingLabel="Saving…"
            >
              {applyFuture && upcomingCount > 0
                ? `Save & update upcoming`
                : "Save schedule"}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
