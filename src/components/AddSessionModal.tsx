"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { HardwarePickerField } from "@/components/HardwarePicker";
import { SubmitButton } from "@/components/SubmitButton";
import { summarizeHardwareSelection, type HardwareOption } from "@/lib/hardware-selection";
import {
  describeRecurrence,
  generateOccurrences,
  isoWeekday,
  matchingHoliday,
  monthlyNthLabel,
  previewTurnSlots,
  sessionTimeWarnings,
  type EndsType,
  type HolidayRange,
  type MonthlyMode,
  type RecurrenceFreq,
  type RecurrenceRule,
} from "@/lib/recurrence";
import { sessionKindLabel } from "@/lib/schedule";
import type { RetentionMode } from "@/lib/retention";
import { addDays, berlinMidnight, formatShortDay } from "@/lib/time";

type RepeatMode = "none" | RecurrenceFreq;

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

export type SessionDraft = {
  title?: string;
  kind?: string;
  day?: string;
  start?: string;
  end?: string;
  room?: string;
  note?: string;
  turnMinutes?: string;
  gapMinutes?: string;
  maxPeople?: string;
  contact?: string;
  includedGroupIds?: string[] | null;
};

type Props = {
  action: (formData: FormData) => Promise<void>;
  defaultDate: string;
  /** Lab default turn length; null = every session sets its own. */
  defaultTurnMinutes: number | null;
  /** Lab default break between turns; null = no break. */
  defaultGapMinutes?: number | null;
  /** Units in service across all hardware (kept for callers; capacity now comes from each hardware type). */
  availableUnits?: number;
  hardwareGroups?: HardwareOption[];
  rollingLimit: number | null;
  sessionTypes: string[];
  knownRooms: string[];
  /** Staff suggested for the contact field ("Lab assistant · email"); any text still works. */
  contactSuggestions?: string[];
  retentionMode?: RetentionMode;
  deleteAfter?: string | null;
  timezone?: string | null;
  holidays?: HolidayRange[];
  /** Other labs this admin also manages, offered in the optional "Share with other labs" picker. */
  shareableLabs?: { id: string; label: string }[];
  initialSharedLabIds?: string[];
  /** Optional prefilled values (used for "Duplicate" on an existing session card). */
  initial?: SessionDraft;
  triggerLabel?: string;
  triggerClassName?: string;
  triggerIcon?: IconName;
  dialogTitle?: string;
};

/**
 * Framed, responsive modal dialog for creating or duplicating a session (one-off or recurring).
 * Features custom per-lab session types, a unified step-by-step repeat flow (no separate
 * "Customize" step), an empty room field with history suggestions, and live turn/date previews.
 */
export function AddSessionModal({
  action,
  defaultDate,
  defaultTurnMinutes,
  defaultGapMinutes = null,
  hardwareGroups = [],
  rollingLimit,
  sessionTypes,
  knownRooms,
  contactSuggestions = [],
  retentionMode = "semester",
  deleteAfter = null,
  timezone = null,
  holidays = [],
  shareableLabs = [],
  initialSharedLabIds = [],
  initial,
  triggerLabel = "Add session",
  triggerClassName = "btn btn-sm",
  triggerIcon = "plus",
  dialogTitle = "Add a session",
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const customTypeInput = useRef<HTMLInputElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const roomListId = `${uid}-rooms`;

  const initDay = initial?.day ?? defaultDate;
  const initKindLabel = initial?.kind !== undefined ? sessionKindLabel(initial.kind) : (sessionTypes[0] ?? "");
  const availableTypes = useMemo(() => {
    if (!initKindLabel) return sessionTypes;
    if (sessionTypes.some((t) => t.toLowerCase() === initKindLabel.toLowerCase())) return sessionTypes;
    return [initKindLabel, ...sessionTypes];
  }, [sessionTypes, initKindLabel]);

  const initStart = initial?.start ?? "09:45";
  const initEnd = initial?.end ?? "12:00";
  const initSessionMin = Math.max(0, (Date.parse(`2000-01-01T${initEnd}:00Z`) - Date.parse(`2000-01-01T${initStart}:00Z`)) / 60_000) || 0;
  const computeInitTurnMode = (): "whole" | "fixed" => {
    const raw = initial?.turnMinutes ? Number(initial.turnMinutes) : defaultTurnMinutes;
    if (!raw) return "whole";
    if (initSessionMin > 0 && raw >= initSessionMin) return "whole";
    return "fixed";
  };
  const computeInitTurnVal = () => String(initial?.turnMinutes ? Number(initial.turnMinutes) : (defaultTurnMinutes ?? 60));
  const computeInitGapMode = (): "none" | "custom" => {
    const raw = initial?.gapMinutes !== undefined ? Number(initial.gapMinutes) : (defaultGapMinutes ?? 0);
    return raw > 0 ? "custom" : "none";
  };
  const computeInitGapVal = () => {
    const raw = initial?.gapMinutes !== undefined ? Number(initial.gapMinutes) : (defaultGapMinutes ?? 0);
    return String(raw > 0 ? raw : 15);
  };

  const [title, setTitle] = useState(initial?.title ?? "");
  const [selectedType, setSelectedType] = useState<string>(initKindLabel);
  const [customType, setCustomType] = useState("");
  const [day, setDay] = useState(initDay);
  const [start, setStart] = useState(initStart);
  const [end, setEnd] = useState(initEnd);
  const [room, setRoom] = useState(initial?.room ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [turnMode, setTurnMode] = useState<"whole" | "fixed">(computeInitTurnMode);
  const [turnMinutes, setTurnMinutes] = useState(computeInitTurnVal);
  const [gapMode, setGapMode] = useState<"none" | "custom">(computeInitGapMode);
  const [gapMinutes, setGapMinutes] = useState(computeInitGapVal);
  const [maxPeople, setMaxPeople] = useState(initial?.maxPeople ?? "");
  const [contact, setContact] = useState(initial?.contact ?? "");
  const [includedGroupIds, setIncludedGroupIds] = useState<string[] | null>(initial?.includedGroupIds ?? null);
  const [sharedLabIds, setSharedLabIds] = useState<string[]>(initialSharedLabIds);

  // Unified step-by-step recurrence state
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("none");
  const [interval, setInterval] = useState(1);
  const [weekdays, setWeekdays] = useState<number[]>(() => [isoWeekday(initDay)]);
  const [weekdaysCustomized, setWeekdaysCustomized] = useState(false);
  const [monthlyMode, setMonthlyMode] = useState<MonthlyMode>("day_of_month");
  const [endsType, setEndsType] = useState<EndsType>("never");
  const [endsOn, setEndsOn] = useState(() => addDays(initDay, 90));
  const [endsCount, setEndsCount] = useState(10);

  const repeating = repeatMode !== "none";
  const addingCustomType = selectedType === ADD_NEW_TYPE;
  const effectiveKind = addingCustomType ? customType.trim() : selectedType;
  const sessionMinutes = Math.max(0, (Date.parse(`2000-01-01T${end}:00Z`) - Date.parse(`2000-01-01T${start}:00Z`)) / 60_000) || 0;
  const wholeSessionMin = Math.max(15, Math.min(240, Math.round(sessionMinutes) || 60));
  const effectiveTurnMin =
    turnMode === "whole"
      ? wholeSessionMin
      : Number(turnMinutes) >= 15
        ? Number(turnMinutes)
        : 60;
  const submittedTurnMinutes = turnMode === "whole" ? String(wholeSessionMin) : turnMinutes;
  const effectiveGapMin = gapMode === "none" ? 0 : Math.max(0, Number(gapMinutes) || 0);
  const effectiveMaxPeople = Number(maxPeople) >= 1 ? Number(maxPeople) : null;
  const segBtn = (active: boolean) =>
    `min-h-10 sm:min-h-8 flex-1 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
      active ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
    }`;

  const open = () => {
    setTitle(initial?.title ?? "");
    setSelectedType(initKindLabel);
    setCustomType("");
    setDay(initDay);
    setStart(initial?.start ?? "09:45");
    setEnd(initial?.end ?? "12:00");
    setRoom(initial?.room ?? "");
    setNote(initial?.note ?? "");
    setTurnMode(computeInitTurnMode());
    setTurnMinutes(computeInitTurnVal());
    setGapMode(computeInitGapMode());
    setGapMinutes(computeInitGapVal());
    setMaxPeople(initial?.maxPeople ?? "");
    setContact(initial?.contact ?? "");
    setIncludedGroupIds(initial?.includedGroupIds ?? null);
    setSharedLabIds(initialSharedLabIds);
    setRepeatMode("none");
    setInterval(1);
    setWeekdays([isoWeekday(initDay)]);
    setWeekdaysCustomized(false);
    setMonthlyMode("day_of_month");
    setEndsType("never");
    setEndsOn(addDays(initDay, 90));
    setEndsCount(10);
    dialog.current?.showModal();
    window.requestAnimationFrame(() => titleInput.current?.focus());
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const handleTypeSelect = (val: string) => {
    setSelectedType(val);
    if (val === ADD_NEW_TYPE) {
      window.requestAnimationFrame(() => customTypeInput.current?.focus());
    }
  };

  const handleDayChange = (nextDay: string) => {
    setDay(nextDay);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDay)) return;
    if (!weekdaysCustomized) {
      setWeekdays([isoWeekday(nextDay)]);
    }
    if (endsOn < nextDay) {
      setEndsOn(addDays(nextDay, 90));
    }
  };

  const handleRepeatChange = (next: RepeatMode) => {
    setRepeatMode(next);
    if (next === "weekly" && !weekdaysCustomized && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
      setWeekdays([isoWeekday(day)]);
    }
  };

  const toggleWeekday = (iso: number) => {
    setWeekdaysCustomized(true);
    setWeekdays((prev) => {
      if (prev.includes(iso)) {
        return prev.length > 1 ? prev.filter((d) => d !== iso) : prev;
      }
      return [...prev, iso].sort((a, b) => a - b);
    });
  };

  const timeInvalid = end <= start;
  const endDateInvalid = repeating && endsType === "until" && (!endsOn || endsOn < day);
  const customTypeInvalid = addingCustomType && customType.trim().length === 0;
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(day);
  const dayNum = validDay ? Number(day.slice(8, 10)) : 1;
  const holidayMatch = useMemo(
    () => (!repeating && validDay ? matchingHoliday(day, holidays) : null),
    [repeating, validDay, day, holidays],
  );

  const turnSlots = useMemo(
    () => previewTurnSlots(start, end, effectiveTurnMin, effectiveGapMin),
    [start, end, effectiveTurnMin, effectiveGapMin],
  );
  const turnCount = turnSlots.length;
  const timeWarnings = useMemo(
    () => (!timeInvalid ? sessionTimeWarnings(start, end, turnMode, effectiveTurnMin, effectiveGapMin) : []),
    [timeInvalid, start, end, turnMode, effectiveTurnMin, effectiveGapMin],
  );
  const toggleSharedLab = (labId: string) =>
    setSharedLabIds((prev) => (prev.includes(labId) ? prev.filter((id) => id !== labId) : [...prev, labId]));
  const selection = useMemo(
    () => (hardwareGroups.length > 0 ? summarizeHardwareSelection(includedGroupIds, hardwareGroups) : null),
    [hardwareGroups, includedGroupIds],
  );
  // Each unit seats its own hardware type's group size.
  const seatsPerSlot = selection?.totalSeats ?? 0;
  const perTurnCap = seatsPerSlot > 0
    ? (effectiveMaxPeople ? Math.min(effectiveMaxPeople, seatsPerSlot) : seatsPerSlot)
    : effectiveMaxPeople;

  const freq: RecurrenceFreq = repeatMode === "none" ? "weekly" : repeatMode;

  const rule: RecurrenceRule = useMemo(
    () => ({
      freq,
      interval,
      weekdays: freq === "weekly" ? weekdays : undefined,
      monthlyMode,
      startDate: validDay ? day : defaultDate,
      endsType,
      endsOn: endsType === "until" ? endsOn : null,
      endsCount: endsType === "count" ? endsCount : null,
    }),
    [freq, interval, weekdays, monthlyMode, validDay, day, defaultDate, endsType, endsOn, endsCount],
  );

  const previewDates = useMemo(() => {
    if (!repeating || !validDay || endDateInvalid) return [];
    return generateOccurrences(rule, { maxDate: addDays(day, 365), maxCount: 4, excludedRanges: holidays });
  }, [repeating, validDay, endDateInvalid, rule, day, holidays]);

  const effectiveRolling = rollingLimit ?? 10;
  const [unitSingular, unitPlural] = FREQ_UNITS[freq];

  return (
    <>
      <button type="button" className={triggerClassName} onClick={open}>
        <Icon name={triggerIcon} />
        {triggerLabel}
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
          {/* Structured hidden fields */}
          <input type="hidden" name="kind" value={effectiveKind} />
          <input type="hidden" name="repeat_enabled" value={repeating ? "yes" : "no"} />
          <input type="hidden" name="freq" value={freq} />
          <input type="hidden" name="interval" value={String(interval)} />
          <input type="hidden" name="weekdays" value={weekdays.join(",")} />
          <input type="hidden" name="monthly_mode" value={monthlyMode} />
          <input type="hidden" name="ends_type" value={endsType} />
          <input type="hidden" name="ends_on" value={endsType === "until" ? endsOn : ""} />
          <input type="hidden" name="ends_count" value={endsType === "count" ? String(endsCount) : ""} />
          <input type="hidden" name="shared_project_ids" value={sharedLabIds.join(",")} />

          {/* Modal Header */}
          <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-muted/35 px-4 py-3.5 sm:px-6 sm:py-4">
            <div className="min-w-0">
              <p className="eyebrow">Schedule</p>
              <h2 id={headingId} className="text-xl font-extrabold">{dialogTitle}</h2>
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

          {/* Scrollable Body */}
          <div className="flex flex-col gap-5 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            {/* Section 1: Title & Custom Session Type */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[1.35fr_1fr]">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-title`}>Title (optional)</label>
                <input
                  ref={titleInput}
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
              <div className="-mt-2 rounded-xl border border-accent-border bg-accent-soft/40 p-3.5">
                <label className="label text-xs" htmlFor={`${uid}-custom-type`}>New session type name</label>
                <input
                  ref={customTypeInput}
                  id={`${uid}-custom-type`}
                  type="text"
                  maxLength={40}
                  required
                  value={customType}
                  onChange={(e) => setCustomType(e.target.value)}
                  placeholder="e.g. Official, Workshop, Open practice, Exam prep"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
                <p className="muted mt-1.5 text-xs">
                  Saved automatically to this lab&apos;s dropdown so you can reuse or remove it anytime on the Sessions page.
                </p>
              </div>
            )}

            {/* Section 2: Date & Time */}
            <div className="flex flex-col gap-2.5 border-t border-line pt-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
                <Icon name="clock" className="h-3.5 w-3.5" />
                <span>Date &amp; time</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.35fr_1fr_1fr]">
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-day`}>Date</label>
                  <input
                    id={`${uid}-day`}
                    name="day"
                    type="date"
                    required
                    max={retentionMode === "semester" && deleteAfter ? deleteAfter : undefined}
                    value={day}
                    onChange={(e) => handleDayChange(e.target.value)}
                    className="field text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3 sm:contents">
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-start`}>Start</label>
                    <input
                      id={`${uid}-start`}
                      name="start"
                      type="time"
                      required
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                      className="field text-sm"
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
                      className="field text-sm"
                    />
                  </div>
                </div>
              </div>

              {holidayMatch && (
                <p role="note" className="rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
                  <b>Holiday:</b> This date falls during{" "}
                  <b>{holidayMatch.label?.trim() || "a configured holiday"}</b>. You can still save it if this is an intentional extra session.
                </p>
              )}

              {timeInvalid ? (
                <p className="text-xs font-medium text-bad">End time must be after start time.</p>
              ) : turnCount === 0 ? (
                <p className="text-xs font-medium text-warn">
                  Session is shorter than one {effectiveTurnMin}-minute turn — shorten turn length under Turn length below.
                </p>
              ) : (
                <p className="muted text-xs tabular-nums">
                  Creates <b className="text-fg">{turnCount} {turnCount === 1 ? "turn" : "turns"}</b> (
                  {turnSlots.slice(0, 5).map((s) => `${s.start}–${s.end}`).join(", ")}
                  {turnSlots.length > 5 ? ", …" : ""})
                  {effectiveGapMin > 0 ? ` · ${effectiveGapMin} min break` : ""}
                  {perTurnCap ? ` · up to ${perTurnCap} seats per turn` : ""}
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

            {/* Section 3: Unified Step-by-Step Repeat */}
            <div className="flex flex-col gap-3 border-t border-line pt-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
                <Icon name="repeat" className="h-3.5 w-3.5" />
                <span>Repeat</span>
              </div>

              <div>
                <label className="sr-only" htmlFor={`${uid}-repeat`}>Repeat frequency</label>
                <select
                  id={`${uid}-repeat`}
                  value={repeatMode}
                  onChange={(e) => handleRepeatChange(e.target.value as RepeatMode)}
                  className="field text-sm"
                >
                  <option value="none">Does not repeat</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </div>

              {repeating && (
                <div className="flex flex-col gap-4 rounded-xl border border-accent-border/80 bg-accent-soft/35 p-4 text-sm">
                  {/* Step 1: Interval */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label htmlFor={`${uid}-interval`} className="text-xs font-semibold">Repeat every</label>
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

                  {/* Step 2: Frequency-specific "When" */}
                  {repeatMode === "weekly" && (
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

                  {repeatMode === "monthly" && validDay && (
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={`${uid}-monthly-mode`} className="text-xs font-semibold">Repeat on</label>
                      <select
                        id={`${uid}-monthly-mode`}
                        value={monthlyMode}
                        onChange={(e) => setMonthlyMode(e.target.value as MonthlyMode)}
                        className="field !min-h-10 !py-1.5 text-sm"
                      >
                        <option value="day_of_month">Same day of month (day {dayNum})</option>
                        <option value="nth_weekday">Same weekday position ({monthlyNthLabel(day).replace(/^Monthly on the /, "")})</option>
                      </select>
                    </div>
                  )}

                  {/* Step 3: Ends */}
                  <fieldset className="flex flex-col gap-2.5 border-t border-line/70 pt-3">
                    <legend className="mb-1 text-xs font-semibold">Ends</legend>

                    <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
                      <input
                        type="radio"
                        name={`${uid}_ends_radio`}
                        checked={endsType === "never"}
                        onChange={() => setEndsType("never")}
                      />
                      <span>
                        Never{" "}
                        <span className="muted text-xs">
                          {retentionMode === "semester" && deleteAfter
                            ? `(rolling schedule · stops after ${deleteAfter})`
                            : "(rolling schedule)"}
                        </span>
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
                        <input
                          type="radio"
                          name={`${uid}_ends_radio`}
                          checked={endsType === "until"}
                          onChange={() => setEndsType("until")}
                        />
                        <span>On date</span>
                      </label>
                      <input
                        type="date"
                        aria-label="Repeat end date"
                        disabled={endsType !== "until"}
                        min={day}
                        max={retentionMode === "semester" && deleteAfter ? deleteAfter : undefined}
                        value={endsOn}
                        onChange={(e) => setEndsOn(e.target.value)}
                        className="field !min-h-10 !w-auto !py-1.5 text-sm"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
                        <input
                          type="radio"
                          name={`${uid}_ends_radio`}
                          checked={endsType === "count"}
                          onChange={() => setEndsType("count")}
                        />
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
                        className="field !min-h-10 !w-20 !py-1 text-center text-sm tabular-nums"
                      />
                      <span className="muted text-xs">{endsCount === 1 ? "occurrence" : "occurrences"}</span>
                    </div>

                    {endDateInvalid && (
                      <p className="text-xs font-medium text-bad">End date must be on or after the first session date.</p>
                    )}
                  </fieldset>

                  {/* Live summary */}
                  <div className="flex flex-col gap-1 border-t border-line/70 pt-3 text-xs">
                    <p className="font-semibold text-fg">{describeRecurrence(rule)}</p>
                    {previewDates.length > 0 && (
                      <p className="muted">
                        First dates:{" "}
                        {previewDates
                          .slice(0, 3)
                          .map((d) => formatShortDay(berlinMidnight(d, timezone), timezone))
                          .join(" · ")}
                        {previewDates.length > 3 ? " …" : ""}
                      </p>
                    )}
                    <p className="muted">
                      Rolling queue keeps up to <b className="text-fg">{effectiveRolling} open sessions</b> ahead and reveals the next one automatically when a session fills up or passes (adjustable in <b className="text-fg">Session settings</b>).
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Section 4: Turns & breaks (always visible, explicit default vs custom) */}
            <div className="flex flex-col gap-3.5 border-t border-line pt-4">
              <input type="hidden" name="turn_minutes" value={submittedTurnMinutes} />
              <input type="hidden" name="gap_minutes" value={String(effectiveGapMin)} />
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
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
                      <input
                        id={`${uid}-tm`}
                        type="number"
                        min={15}
                        max={240}
                        step={5}
                        required
                        value={turnMinutes}
                        onChange={(e) => setTurnMinutes(e.target.value)}
                        className="field !min-h-10 !py-1.5 text-sm tabular-nums"
                      />
                      <span className="muted shrink-0 text-xs">min</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-2">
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
                      <input
                        id={`${uid}-gap`}
                        type="number"
                        min={5}
                        max={120}
                        step={5}
                        required
                        value={gapMinutes}
                        onChange={(e) => setGapMinutes(e.target.value)}
                        className="field !min-h-10 !py-1.5 text-sm tabular-nums"
                      />
                      <span className="muted shrink-0 text-xs">min</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Section 5: Hardware selection */}
            {hardwareGroups.length > 0 && (
              <div className="border-t border-line pt-4">
                <HardwarePickerField
                  groups={hardwareGroups}
                  value={includedGroupIds}
                  onChange={setIncludedGroupIds}
                  subtitle={repeating
                    ? "Choose which hardware options are available across this recurring schedule."
                    : "Choose which hardware options students can book in this session."}
                />
              </div>
            )}

            {/* Section 5b: Optional cross-lab sharing */}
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
                  Useful for shared optional sessions: students in the checked lab(s) see this session on their schedule and book from this lab&apos;s hardware pool using their own lab&apos;s access rules.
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

            {/* Section 6: Room, Room limit, Contact & Description (all visible, no hidden accordion) */}
            <div className="flex flex-col gap-3.5 border-t border-line pt-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                    className="field !min-h-10 !py-1.5 text-sm"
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
                    className="field !min-h-10 !py-1.5 text-sm tabular-nums"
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
                  className="field !min-h-10 !py-1.5 text-sm"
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
                  placeholder="Optional instructions shown on the schedule (e.g. Bring a laptop with Arduino IDE)…"
                  className="field !min-h-[4.5rem] !py-2 text-sm"
                />
              </div>
            </div>
          </div>

          {/* Sticky Footer */}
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
              disabled={timeInvalid || endDateInvalid || customTypeInvalid}
              pendingLabel={repeating ? "Creating…" : "Adding…"}
            >
              {repeating ? "Create recurring schedule" : "Add session"}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
