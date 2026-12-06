"use client";

import Link from "next/link";
import { useId, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";
import {
  dayMonthLabel,
  describeRecurrence,
  estimateTurnCount,
  generateOccurrences,
  isoWeekday,
  monthlyNthLabel,
  weekdayLongName,
  type EndsType,
  type MonthlyMode,
  type RecurrenceFreq,
  type RecurrenceRule,
} from "@/lib/recurrence";
import { addDays, berlinMidnight, formatShortDay } from "@/lib/time";

type RepeatPreset = "none" | "daily" | "weekly" | "monthly_day" | "monthly_nth" | "yearly" | "custom";

const WEEKDAYS = [
  { iso: 1, short: "M", label: "Monday" },
  { iso: 2, short: "T", label: "Tuesday" },
  { iso: 3, short: "W", label: "Wednesday" },
  { iso: 4, short: "T", label: "Thursday" },
  { iso: 5, short: "F", label: "Friday" },
  { iso: 6, short: "S", label: "Saturday" },
  { iso: 7, short: "S", label: "Sunday" },
] as const;

type Props = {
  action: (formData: FormData) => Promise<void>;
  defaultDate: string;
  defaultTurnMinutes: number;
  defaultSeatsPerTurn: number;
  availableUnits: number;
  rollingLimit: number | null;
  settingsHref: string;
};

/**
 * Google Calendar–inspired modal for creating a single session or a recurring schedule.
 * Uses native <dialog> (focus trap, Esc to close, dimmed backdrop) and live previews for
 * turn counts, seat capacity, and upcoming occurrence dates.
 */
export function AddSessionModal({
  action,
  defaultDate,
  defaultTurnMinutes,
  defaultSeatsPerTurn,
  availableUnits,
  rollingLimit,
  settingsHref,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const headingId = useId();

  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"official" | "optional">("official");
  const [day, setDay] = useState(defaultDate);
  const [start, setStart] = useState("09:45");
  const [end, setEnd] = useState("12:00");
  const [room, setRoom] = useState("Lab room");
  const [note, setNote] = useState("");
  const [turnMinutes, setTurnMinutes] = useState("");
  const [gapMinutes, setGapMinutes] = useState("0");
  const [maxPeople, setMaxPeople] = useState("");
  const [contact, setContact] = useState("");

  // Recurrence state
  const [preset, setPreset] = useState<RepeatPreset>("none");
  const [showCustom, setShowCustom] = useState(false);
  const [freq, setFreq] = useState<RecurrenceFreq>("weekly");
  const [interval, setInterval] = useState(1);
  const [weekdays, setWeekdays] = useState<number[]>(() => [isoWeekday(defaultDate)]);
  const [monthlyMode, setMonthlyMode] = useState<MonthlyMode>("day_of_month");
  const [endsType, setEndsType] = useState<EndsType>("never");
  const [endsOn, setEndsOn] = useState(() => addDays(defaultDate, 90));
  const [endsCount, setEndsCount] = useState(10);

  const repeating = preset !== "none";
  const effectiveTurnMin = Number(turnMinutes) >= 15 ? Number(turnMinutes) : defaultTurnMinutes;
  const effectiveGapMin = Math.max(0, Number(gapMinutes) || 0);
  const effectiveMaxPeople = Number(maxPeople) >= 1 ? Number(maxPeople) : null;

  const open = () => {
    dialog.current?.showModal();
    window.requestAnimationFrame(() => titleInput.current?.focus());
  };

  const handleDayChange = (nextDay: string) => {
    setDay(nextDay);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDay)) return;
    // Keep single-day weekly selection synced when the admin hasn't customized multiple weekdays.
    if (preset !== "custom" || weekdays.length <= 1) {
      setWeekdays([isoWeekday(nextDay)]);
    }
    if (endsOn < nextDay) {
      setEndsOn(addDays(nextDay, 90));
    }
  };

  const handlePresetChange = (next: RepeatPreset) => {
    setPreset(next);
    if (next === "none") {
      setShowCustom(false);
      return;
    }
    if (next === "daily") {
      setFreq("daily");
      setInterval(1);
      setShowCustom(false);
    } else if (next === "weekly") {
      setFreq("weekly");
      setInterval(1);
      setWeekdays([isoWeekday(day)]);
      setShowCustom(false);
    } else if (next === "monthly_day") {
      setFreq("monthly");
      setInterval(1);
      setMonthlyMode("day_of_month");
      setShowCustom(false);
    } else if (next === "monthly_nth") {
      setFreq("monthly");
      setInterval(1);
      setMonthlyMode("nth_weekday");
      setShowCustom(false);
    } else if (next === "yearly") {
      setFreq("yearly");
      setInterval(1);
      setShowCustom(false);
    } else if (next === "custom") {
      setShowCustom(true);
    }
  };

  const toggleWeekday = (iso: number) => {
    setPreset("custom");
    setWeekdays((prev) => {
      if (prev.includes(iso)) {
        // Keep at least one weekday active (matches Google Calendar behavior).
        return prev.length > 1 ? prev.filter((d) => d !== iso) : prev;
      }
      return [...prev, iso].sort((a, b) => a - b);
    });
  };

  const timeInvalid = end <= start;
  const endDateInvalid = repeating && endsType === "until" && (!endsOn || endsOn < day);
  const turnCount = useMemo(
    () => estimateTurnCount(start, end, effectiveTurnMin, effectiveGapMin),
    [start, end, effectiveTurnMin, effectiveGapMin],
  );
  const perTurnCap = availableUnits > 0
    ? (effectiveMaxPeople ? Math.min(effectiveMaxPeople, availableUnits * defaultSeatsPerTurn) : availableUnits * defaultSeatsPerTurn)
    : effectiveMaxPeople;

  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(day);
  const dayNum = validDay ? Number(day.slice(8, 10)) : 1;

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
    return generateOccurrences(rule, { maxDate: addDays(day, 365), maxCount: 4 });
  }, [repeating, validDay, endDateInvalid, rule, day]);

  const effectiveRolling = rollingLimit ?? 10;

  return (
    <>
      <button type="button" className="btn btn-sm" onClick={open}>
        <Icon name="plus" />
        Add session
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[92vh] w-[min(36rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/45"
      >
        <form action={action} className="flex max-h-[92vh] flex-col">
          {/* Hidden fields for structured submission */}
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="repeat_enabled" value={repeating ? "yes" : "no"} />
          <input type="hidden" name="freq" value={freq} />
          <input type="hidden" name="interval" value={String(interval)} />
          <input type="hidden" name="weekdays" value={weekdays.join(",")} />
          <input type="hidden" name="monthly_mode" value={monthlyMode} />
          <input type="hidden" name="ends_type" value={endsType} />
          <input type="hidden" name="ends_on" value={endsType === "until" ? endsOn : ""} />
          <input type="hidden" name="ends_count" value={endsType === "count" ? String(endsCount) : ""} />

          {/* Header: prominent Google Calendar–style title input + close */}
          <div className="flex flex-col gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 id={headingId} className="sr-only">Add session</h2>
                <input
                  ref={titleInput}
                  name="title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={80}
                  placeholder="Add title (optional, e.g. Lab 3: Balance Control)"
                  aria-label="Session title (optional)"
                  className="w-full border-0 border-b-2 border-line bg-transparent px-0 py-1 text-lg font-bold text-fg placeholder:font-normal placeholder:text-muted/75 focus:border-accent focus:outline-none"
                />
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

            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Session type">
              <button
                type="button"
                aria-pressed={kind === "official"}
                onClick={() => setKind("official")}
                className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  kind === "official"
                    ? "border-accent bg-accent-soft text-accent"
                    : "border-line bg-surface text-muted hover:border-line-strong hover:text-fg"
                }`}
              >
                Official session
              </button>
              <button
                type="button"
                aria-pressed={kind === "optional"}
                onClick={() => setKind("optional")}
                className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  kind === "optional"
                    ? "border-warn-border bg-warn-bg text-warn"
                    : "border-line bg-surface text-muted hover:border-line-strong hover:text-fg"
                }`}
              >
                Optional slot
              </button>
            </div>
          </div>

          {/* Scrollable form body */}
          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            {/* Date & Time */}
            <div className="flex items-start gap-3">
              <span className="mt-8 hidden shrink-0 text-muted sm:inline-flex" aria-hidden="true">
                <Icon name="clock" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1.25fr_1fr_1fr]">
                  <div>
                    <label className="label text-xs" htmlFor="modal-day">Date</label>
                    <input
                      id="modal-day"
                      name="day"
                      type="date"
                      required
                      value={day}
                      onChange={(e) => handleDayChange(e.target.value)}
                      className="field !min-h-10 !py-1.5 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:contents">
                    <div>
                      <label className="label text-xs" htmlFor="modal-start">Start</label>
                      <input
                        id="modal-start"
                        name="start"
                        type="time"
                        required
                        value={start}
                        onChange={(e) => setStart(e.target.value)}
                        className="field !min-h-10 !py-1.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor="modal-end">End</label>
                      <input
                        id="modal-end"
                        name="end"
                        type="time"
                        required
                        value={end}
                        onChange={(e) => setEnd(e.target.value)}
                        className="field !min-h-10 !py-1.5 text-sm"
                      />
                    </div>
                  </div>
                </div>

                {timeInvalid ? (
                  <p className="text-xs font-medium text-bad">End time must be after start time.</p>
                ) : turnCount === 0 ? (
                  <p className="text-xs font-medium text-warn">
                    Session is shorter than one {effectiveTurnMin}-minute turn — shorten turn length under options below.
                  </p>
                ) : (
                  <p className="muted text-xs tabular-nums">
                    Creates <b className="text-fg">{turnCount} {turnCount === 1 ? "turn" : "turns"}</b> ({effectiveTurnMin} min
                    {effectiveGapMin > 0 ? ` + ${effectiveGapMin} min break` : ""})
                    {perTurnCap ? ` · up to ${perTurnCap} places/turn` : ""}
                  </p>
                )}
              </div>
            </div>

            {/* Recurrence (Google Calendar style) */}
            <div className="flex items-start gap-3">
              <span className="mt-2.5 hidden shrink-0 text-muted sm:inline-flex" aria-hidden="true">
                <Icon name="repeat" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor="modal-repeat">Repeat</label>
                  <select
                    id="modal-repeat"
                    value={preset}
                    onChange={(e) => handlePresetChange(e.target.value as RepeatPreset)}
                    className="field !min-h-10 !py-1.5 text-sm sm:flex-1"
                  >
                    <option value="none">Does not repeat</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly on {validDay ? weekdayLongName(day) : "selected day"}</option>
                    <option value="monthly_day">Monthly on day {dayNum}</option>
                    <option value="monthly_nth">{validDay ? monthlyNthLabel(day) : "Monthly on weekday"}</option>
                    <option value="yearly">Annually on {validDay ? dayMonthLabel(day) : "this date"}</option>
                    <option value="custom">Custom…</option>
                  </select>
                  {repeating && (
                    <button
                      type="button"
                      onClick={() => setShowCustom((v) => !v)}
                      className="btn-secondary btn-sm shrink-0 text-xs"
                    >
                      {showCustom ? "Hide options" : "Customize"}
                    </button>
                  )}
                </div>

                {repeating && (
                  <div className="flex flex-col gap-3 rounded-xl border border-accent-border/70 bg-accent-soft/35 p-3.5 text-sm">
                    {showCustom && (
                      <div className="flex flex-col gap-3.5 border-b border-line/80 pb-3.5">
                        {/* Repeat every N [unit] */}
                        <div className="flex flex-wrap items-center gap-2">
                          <label htmlFor="rec-interval" className="text-xs font-semibold">Repeat every</label>
                          <input
                            id="rec-interval"
                            type="number"
                            min={1}
                            max={52}
                            value={interval}
                            onChange={(e) => {
                              setPreset("custom");
                              setInterval(Math.max(1, Math.min(52, Math.trunc(Number(e.target.value) || 1))));
                            }}
                            className="field !min-h-9 !w-16 !py-1 text-center text-sm tabular-nums"
                          />
                          <select
                            aria-label="Frequency"
                            value={freq}
                            onChange={(e) => {
                              setPreset("custom");
                              setFreq(e.target.value as RecurrenceFreq);
                            }}
                            className="field !min-h-9 !w-auto !py-1 text-sm"
                          >
                            <option value="daily">{interval === 1 ? "day" : "days"}</option>
                            <option value="weekly">{interval === 1 ? "week" : "weeks"}</option>
                            <option value="monthly">{interval === 1 ? "month" : "months"}</option>
                            <option value="yearly">{interval === 1 ? "year" : "years"}</option>
                          </select>
                        </div>

                        {/* Weekly weekday picker */}
                        {freq === "weekly" && (
                          <div className="flex flex-col gap-1.5">
                            <span className="text-xs font-semibold">Repeat on</span>
                            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Repeat on weekdays">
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
                                    className={`grid h-9 w-9 cursor-pointer place-items-center rounded-full border text-xs font-bold transition-colors ${
                                      active
                                        ? "border-accent bg-accent text-accent-fg"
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

                        {/* Monthly mode selector */}
                        {freq === "monthly" && validDay && (
                          <div className="flex flex-col gap-1.5">
                            <label htmlFor="rec-monthly-mode" className="text-xs font-semibold">Monthly option</label>
                            <select
                              id="rec-monthly-mode"
                              value={monthlyMode}
                              onChange={(e) => {
                                setPreset("custom");
                                setMonthlyMode(e.target.value as MonthlyMode);
                              }}
                              className="field !min-h-9 !py-1 text-sm"
                            >
                              <option value="day_of_month">Monthly on day {dayNum}</option>
                              <option value="nth_weekday">{monthlyNthLabel(day)}</option>
                            </select>
                          </div>
                        )}

                        {/* Ends: Never / On date / After N occurrences */}
                        <fieldset className="flex flex-col gap-2">
                          <legend className="mb-1 text-xs font-semibold">Ends</legend>

                          <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
                            <input
                              type="radio"
                              name="_ends_radio"
                              checked={endsType === "never"}
                              onChange={() => setEndsType("never")}
                            />
                            <span>Never <span className="muted text-xs">(rolling schedule)</span></span>
                          </label>

                          <div className="flex flex-wrap items-center gap-2">
                            <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
                              <input
                                type="radio"
                                name="_ends_radio"
                                checked={endsType === "until"}
                                onChange={() => setEndsType("until")}
                              />
                              <span>On</span>
                            </label>
                            <input
                              type="date"
                              aria-label="Repeat end date"
                              disabled={endsType !== "until"}
                              min={day}
                              value={endsOn}
                              onChange={(e) => setEndsOn(e.target.value)}
                              className="field !min-h-9 !w-auto !py-1 text-sm"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
                              <input
                                type="radio"
                                name="_ends_radio"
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
                              className="field !min-h-9 !w-20 !py-1 text-center text-sm tabular-nums"
                            />
                            <span className="muted text-xs">{endsCount === 1 ? "occurrence" : "occurrences"}</span>
                          </div>

                          {endDateInvalid && (
                            <p className="text-xs font-medium text-bad">End date must be on or after the first session date.</p>
                          )}
                        </fieldset>
                      </div>
                    )}

                    {/* Live summary + preview dates + rolling window note */}
                    <div className="flex flex-col gap-1 text-xs">
                      <p className="font-semibold text-fg">{describeRecurrence(rule)}</p>
                      {previewDates.length > 0 && (
                        <p className="muted">
                          First dates:{" "}
                          {previewDates
                            .slice(0, 3)
                            .map((d) => formatShortDay(berlinMidnight(d)))
                            .join(" · ")}
                          {previewDates.length > 3 ? " …" : ""}
                        </p>
                      )}
                      <p className="muted">
                        Rolling queue keeps up to <b className="text-fg">{effectiveRolling} open sessions</b> ahead and automatically reveals the next one when a session fills up or passes.{" "}
                        <Link className="link" href={settingsHref} onClick={() => dialog.current?.close()}>
                          Change in Settings
                        </Link>
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Location / Room */}
            <div className="flex items-start gap-3">
              <span className="mt-7 hidden shrink-0 text-muted sm:inline-flex" aria-hidden="true">
                <Icon name="pin" />
              </span>
              <div className="min-w-0 flex-1">
                <label className="label text-xs" htmlFor="modal-room">Room / location</label>
                <input
                  id="modal-room"
                  name="room"
                  value={room}
                  onChange={(e) => setRoom(e.target.value)}
                  maxLength={80}
                  placeholder="e.g. Lab room C120"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
              </div>
            </div>

            {/* Description / Note */}
            <div className="flex items-start gap-3">
              <span className="mt-7 hidden shrink-0 text-muted sm:inline-flex" aria-hidden="true">
                <Icon name="menu" />
              </span>
              <div className="min-w-0 flex-1">
                <label className="label text-xs" htmlFor="modal-note">Description / note (optional)</label>
                <textarea
                  id="modal-note"
                  name="note"
                  rows={2}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional instructions shown on the schedule (e.g. Bring a laptop with Arduino IDE)…"
                  className="field !min-h-[4.25rem] !py-2 text-sm"
                />
              </div>
            </div>

            {/* Collapsible Turn & Room Options */}
            <details className="rounded-xl border border-line bg-surface-muted/40 px-3.5 py-2.5">
              <summary className="cursor-pointer text-xs font-semibold text-fg select-none">
                Turn &amp; room options{" "}
                <span className="muted font-normal">
                  · {effectiveTurnMin} min turns · {effectiveGapMin} min break
                  {effectiveMaxPeople ? ` · max ${effectiveMaxPeople} people` : " · no room limit"}
                </span>
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="label text-xs" htmlFor="modal-tm">Turn length (min)</label>
                  <input
                    id="modal-tm"
                    name="turn_minutes"
                    type="number"
                    min={15}
                    max={240}
                    step={5}
                    value={turnMinutes}
                    onChange={(e) => setTurnMinutes(e.target.value)}
                    placeholder={String(defaultTurnMinutes)}
                    className="field !min-h-9 !py-1 text-sm"
                  />
                </div>
                <div>
                  <label className="label text-xs" htmlFor="modal-gap">Break between turns (min)</label>
                  <input
                    id="modal-gap"
                    name="gap_minutes"
                    type="number"
                    min={0}
                    max={120}
                    step={5}
                    value={gapMinutes}
                    onChange={(e) => setGapMinutes(e.target.value)}
                    className="field !min-h-9 !py-1 text-sm"
                  />
                </div>
                <div>
                  <label className="label text-xs" htmlFor="modal-mp">Room limit (optional)</label>
                  <input
                    id="modal-mp"
                    name="max_people"
                    type="number"
                    min={1}
                    max={500}
                    value={maxPeople}
                    onChange={(e) => setMaxPeople(e.target.value)}
                    placeholder="no limit"
                    className="field !min-h-9 !py-1 text-sm"
                  />
                </div>
                <div>
                  <label className="label text-xs" htmlFor="modal-contact">Room contact (optional)</label>
                  <input
                    id="modal-contact"
                    name="contact"
                    maxLength={160}
                    value={contact}
                    onChange={(e) => setContact(e.target.value)}
                    placeholder="e.g. Tutor name / email"
                    className="field !min-h-9 !py-1 text-sm"
                  />
                </div>
              </div>
            </details>
          </div>

          {/* Sticky footer */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <SubmitButton
              className="btn btn-sm"
              disabled={timeInvalid || endDateInvalid}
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
