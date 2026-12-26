import { addDays } from "@/lib/time";

export type RecurrenceFreq = "daily" | "weekly" | "monthly" | "yearly";
export type MonthlyMode = "day_of_month" | "nth_weekday";
export type EndsType = "never" | "until" | "count";

export type RecurrenceRule = {
  freq: RecurrenceFreq;
  interval: number;
  /** ISO weekdays: 1 = Monday … 7 = Sunday (used when freq === "weekly"). */
  weekdays?: number[] | null;
  /** Used when freq === "monthly". */
  monthlyMode?: MonthlyMode;
  /** First occurrence anchor date (YYYY-MM-DD in Europe/Berlin). */
  startDate: string;
  endsType: EndsType;
  /** Inclusive end date (YYYY-MM-DD) when endsType === "until". */
  endsOn?: string | null;
  /** Total occurrences across the series lifetime when endsType === "count". */
  endsCount?: number | null;
};

export type HolidayRange = {
  /** Inclusive YYYY-MM-DD start date. */
  start: string;
  /** Inclusive YYYY-MM-DD end date (equal to `start` for a single-day holiday). */
  end: string;
  /** Optional display label (e.g. "Easter Break"). */
  label?: string;
};

export type GenerateOptions = {
  /** Only emit dates strictly after this YYYY-MM-DD watermark (used for incremental rolling top-ups). */
  afterDate?: string | null;
  /** Only emit dates on or after this YYYY-MM-DD floor (e.g. today, so paused series never backfill the past). */
  minDate?: string | null;
  /** Hard upper bound (YYYY-MM-DD inclusive, e.g. today + 180 days). */
  maxDate: string;
  /** Maximum number of NEW dates to emit in this call. */
  maxCount: number;
  /** Number of occurrences previously generated for this series (used with endsType === "count"). */
  alreadyGenerated?: number;
  /** Inclusive holiday/closure date ranges to skip completely (skipped days do not consume endsCount). */
  excludedRanges?: HolidayRange[];
};

/** Returns the first holiday range covering `day` (YYYY-MM-DD), or null if none match. */
export function matchingHoliday(day: string, ranges?: HolidayRange[]): HolidayRange | null {
  if (!ranges || ranges.length === 0) return null;
  for (const r of ranges) {
    if (day >= r.start && day <= r.end) return r;
  }
  return null;
}

/** True when `day` (YYYY-MM-DD) falls inside any inclusive holiday range. */
export function isExcludedDate(day: string, ranges?: HolidayRange[]): boolean {
  return matchingHoliday(day, ranges) !== null;
}

const WEEKDAY_SHORT = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const WEEKDAY_LONG = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const ORDINALS = ["", "first", "second", "third", "fourth", "fifth"] as const;

function parseIsoDay(day: string): { y: number; m: number; d: number } {
  const [y, m, d] = day.split("-").map(Number);
  return { y, m, d };
}

function formatIsoDay(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** ISO weekday for a YYYY-MM-DD date: 1 = Monday … 7 = Sunday. */
export function isoWeekday(day: string): number {
  const { y, m, d } = parseIsoDay(day);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

/** Position of this weekday inside its calendar month (e.g. 3rd Wednesday, or last Friday when 5th). */
export function nthWeekdayOfMonth(day: string): { nth: number; weekday: number; useLast: boolean } {
  const { d } = parseIsoDay(day);
  const weekday = isoWeekday(day);
  const nth = Math.floor((d - 1) / 7) + 1;
  // Matches Google Calendar: the 5th occurrence of a weekday repeats on the "last" weekday of each month.
  const useLast = nth >= 5;
  return { nth, weekday, useLast };
}

/** Resolves the nth (1..4) or last (-1) occurrence of `weekday` (1..7) in `(year, month)`. */
function resolveNthWeekday(year: number, month: number, weekday: number, useLast: boolean, nth: number): string | null {
  const dim = daysInMonth(year, month);
  if (useLast) {
    const lastDow = isoWeekday(formatIsoDay(year, month, dim));
    const diff = (lastDow - weekday + 7) % 7;
    return formatIsoDay(year, month, dim - diff);
  }
  const firstDow = isoWeekday(formatIsoDay(year, month, 1));
  const offset = (weekday - firstDow + 7) % 7;
  const targetDay = 1 + offset + (nth - 1) * 7;
  if (targetDay > dim) return null;
  return formatIsoDay(year, month, targetDay);
}

/** Monday of the ISO week containing `day`. */
function weekMonday(day: string): string {
  return addDays(day, -(isoWeekday(day) - 1));
}

function normaliseWeekdays(weekdays: number[] | null | undefined, startDate: string): number[] {
  const clean = [...new Set((weekdays ?? []).filter((w) => Number.isInteger(w) && w >= 1 && w <= 7))].sort((a, b) => a - b);
  return clean.length > 0 ? clean : [isoWeekday(startDate)];
}

/**
 * Generates YYYY-MM-DD occurrence dates for a recurring session rule.
 * Pure calendar math — caller maps each YYYY-MM-DD + local HH:MM through berlinMidnight()
 * so sessions never drift by an hour across Europe/Berlin DST transitions.
 */
export function generateOccurrences(rule: RecurrenceRule, opts: GenerateOptions): string[] {
  const maxCount = Math.max(0, Math.trunc(opts.maxCount));
  if (maxCount === 0) return [];

  const interval = Math.max(1, Math.min(52, Math.trunc(rule.interval || 1)));
  const already = Math.max(0, Math.trunc(opts.alreadyGenerated ?? 0));
  const totalLimit = rule.endsType === "count" ? Math.max(1, Math.trunc(rule.endsCount ?? 1)) : Infinity;
  const remainingByCount = totalLimit === Infinity ? Infinity : Math.max(0, totalLimit - already);
  if (remainingByCount === 0) return [];

  const upperBound = rule.endsType === "until" && rule.endsOn && rule.endsOn < opts.maxDate ? rule.endsOn : opts.maxDate;
  if (upperBound < rule.startDate) return [];

  const afterDate = opts.afterDate ?? null;
  const minDate = opts.minDate ?? null;
  const excludedRanges = opts.excludedRanges;
  const results: string[] = [];
  let seenSinceStart = 0;

  const emit = (candidate: string): boolean => {
    if (candidate < rule.startDate) return true;
    if (candidate > upperBound) return false;
    if (isExcludedDate(candidate, excludedRanges)) return true;
    seenSinceStart += 1;
    if (!afterDate && seenSinceStart > totalLimit) return false;
    if (afterDate && candidate <= afterDate) return true;
    if (minDate && candidate < minDate) return true;
    if (results.length >= maxCount || results.length >= remainingByCount) return false;
    results.push(candidate);
    return results.length < maxCount && results.length < remainingByCount;
  };

  if (rule.freq === "daily") {
    let cur = rule.startDate;
    // Fast-forward past watermark if far behind.
    if (afterDate && afterDate > cur) {
      const a = parseIsoDay(cur);
      const b = parseIsoDay(afterDate);
      const diffDays = Math.floor((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
      if (diffDays > 0) {
        const steps = Math.floor(diffDays / interval);
        cur = addDays(cur, steps * interval);
      }
    }
    for (let guard = 0; guard < 10_000 && cur <= upperBound; guard++) {
      if (!emit(cur)) break;
      cur = addDays(cur, interval);
    }
    return results;
  }

  if (rule.freq === "weekly") {
    const days = normaliseWeekdays(rule.weekdays, rule.startDate);
    let monday = weekMonday(rule.startDate);
    if (afterDate && afterDate > monday) {
      const a = parseIsoDay(monday);
      const b = parseIsoDay(afterDate);
      const diffWeeks = Math.floor((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / (7 * 86_400_000));
      if (diffWeeks > 0) {
        const steps = Math.floor(diffWeeks / interval);
        monday = addDays(monday, steps * interval * 7);
      }
    }
    for (let guard = 0; guard < 2_000 && monday <= upperBound; guard++) {
      for (const wd of days) {
        const candidate = addDays(monday, wd - 1);
        if (candidate > upperBound) return results;
        if (!emit(candidate)) return results;
      }
      monday = addDays(monday, interval * 7);
    }
    return results;
  }

  if (rule.freq === "monthly") {
    const { y: startY, m: startM, d: startD } = parseIsoDay(rule.startDate);
    const mode = rule.monthlyMode ?? "day_of_month";
    const pos = nthWeekdayOfMonth(rule.startDate);
    let step = 0;
    if (afterDate && afterDate > rule.startDate) {
      const b = parseIsoDay(afterDate);
      const diffMonths = (b.y - startY) * 12 + (b.m - startM);
      if (diffMonths > 0) step = Math.max(0, Math.floor(diffMonths / interval) - 1);
    }
    for (let guard = 0; guard < 1_200; guard++, step++) {
      const totalMonths = (startY * 12 + (startM - 1)) + step * interval;
      const y = Math.floor(totalMonths / 12);
      const m = (totalMonths % 12) + 1;
      const monthFirst = formatIsoDay(y, m, 1);
      if (monthFirst > upperBound) break;

      let candidate: string | null = null;
      if (mode === "nth_weekday") {
        candidate = resolveNthWeekday(y, m, pos.weekday, pos.useLast, pos.nth);
      } else if (startD <= daysInMonth(y, m)) {
        candidate = formatIsoDay(y, m, startD);
      }
      if (!candidate) continue;
      if (candidate > upperBound) break;
      if (!emit(candidate)) break;
    }
    return results;
  }

  // yearly
  const { y: startY, m: startM, d: startD } = parseIsoDay(rule.startDate);
  let step = 0;
  if (afterDate && afterDate > rule.startDate) {
    const b = parseIsoDay(afterDate);
    const diffYears = b.y - startY;
    if (diffYears > 0) step = Math.max(0, Math.floor(diffYears / interval) - 1);
  }
  for (let guard = 0; guard < 100; guard++, step++) {
    const y = startY + step * interval;
    const yearFirst = formatIsoDay(y, 1, 1);
    if (yearFirst > upperBound) break;
    if (startD > daysInMonth(y, startM)) continue;
    const candidate = formatIsoDay(y, startM, startD);
    if (candidate > upperBound) break;
    if (!emit(candidate)) break;
  }
  return results;
}

/** Human-readable recurrence summary (e.g. "Every week on Wed, Fri · until 20 Jan 2027"). */
export function describeRecurrence(rule: RecurrenceRule): string {
  const interval = Math.max(1, Math.trunc(rule.interval || 1));
  const { m: startM, d: startD } = parseIsoDay(rule.startDate);
  let base = "";

  if (rule.freq === "daily") {
    base = interval === 1 ? "Every day" : `Every ${interval} days`;
  } else if (rule.freq === "weekly") {
    const days = normaliseWeekdays(rule.weekdays, rule.startDate).map((w) => WEEKDAY_SHORT[w]);
    const prefix = interval === 1 ? "Weekly" : `Every ${interval} weeks`;
    base = `${prefix} on ${days.join(", ")}`;
  } else if (rule.freq === "monthly") {
    const prefix = interval === 1 ? "Monthly" : `Every ${interval} months`;
    if (rule.monthlyMode === "nth_weekday") {
      const pos = nthWeekdayOfMonth(rule.startDate);
      const ord = pos.useLast ? "last" : (ORDINALS[pos.nth] ?? `${pos.nth}th`);
      base = `${prefix} on the ${ord} ${WEEKDAY_LONG[pos.weekday]}`;
    } else {
      base = `${prefix} on day ${startD}`;
    }
  } else {
    const prefix = interval === 1 ? "Annually" : `Every ${interval} years`;
    base = `${prefix} on ${startD} ${MONTH_SHORT[startM - 1]}`;
  }

  if (rule.endsType === "until" && rule.endsOn) {
    const end = parseIsoDay(rule.endsOn);
    return `${base} · until ${end.d} ${MONTH_SHORT[end.m - 1]} ${end.y}`;
  }
  if (rule.endsType === "count" && rule.endsCount) {
    return `${base} · ${rule.endsCount} ${rule.endsCount === 1 ? "session" : "sessions"}`;
  }
  return `${base} · rolling`;
}

/** Short label for the monthly nth-weekday preset option (e.g. "Monthly on the third Wednesday"). */
export function monthlyNthLabel(day: string): string {
  const pos = nthWeekdayOfMonth(day);
  const ord = pos.useLast ? "last" : (ORDINALS[pos.nth] ?? `${pos.nth}th`);
  return `Monthly on the ${ord} ${WEEKDAY_LONG[pos.weekday]}`;
}

/** Weekday full name for a YYYY-MM-DD date (e.g. "Wednesday"). */
export function weekdayLongName(day: string): string {
  return WEEKDAY_LONG[isoWeekday(day)];
}

/** Short day+month label for yearly preset (e.g. "16 Dec"). */
export function dayMonthLabel(day: string): string {
  const { m, d } = parseIsoDay(day);
  return `${d} ${MONTH_SHORT[m - 1]}`;
}

export type TurnSlotPreview = { start: string; end: string; minutes: number };

function fmtMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Computes the exact turn time ranges `_generate_turns` will create for a session window.
 * Matches Postgres `public._generate_turns` 1-to-1 (including stretching the last turn to session end).
 */
export function previewTurnSlots(startTime: string, endTime: string, turnMinutes: number, gapMinutes = 0): TurnSlotPreview[] {
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => !Number.isFinite(n))) return [];
  const start = sh * 60 + sm;
  const end = eh * 60 + em;
  if (end <= start || turnMinutes < 15) return [];

  const slots: TurnSlotPreview[] = [];
  let cur = start;
  while (cur + turnMinutes <= end) {
    let tEnd = cur + turnMinutes;
    if (tEnd + gapMinutes + turnMinutes > end) tEnd = end;
    slots.push({ start: fmtMinutes(cur), end: fmtMinutes(tEnd), minutes: tEnd - cur });
    cur = tEnd + gapMinutes;
  }
  return slots;
}

/**
 * Computes how many turns `_generate_turns` will create for a session window.
 * Matches Postgres `public._generate_turns` 1-to-1 (including stretching the last turn to session end).
 */
export function estimateTurnCount(startTime: string, endTime: string, turnMinutes: number, gapMinutes = 0): number {
  return previewTurnSlots(startTime, endTime, turnMinutes, gapMinutes).length;
}

export type SessionTimeWarning = { code: "early_start" | "late_end" | "long_duration" | "whole_split"; message: string };

/**
 * Plain-English warnings for likely time-entry mistakes (e.g. typing 02:00 instead of 14:00)
 * or >4h "Whole session" windows that split into multiple turns.
 */
export function sessionTimeWarnings(
  startTime: string,
  endTime: string,
  turnMode: "whole" | "fixed",
  turnMinutes: number,
  gapMinutes = 0,
): SessionTimeWarning[] {
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => !Number.isFinite(n))) return [];
  const start = sh * 60 + sm;
  const end = eh * 60 + em;
  if (end <= start) return [];

  const warnings: SessionTimeWarning[] = [];
  const duration = end - start;
  const slots = previewTurnSlots(startTime, endTime, turnMinutes, gapMinutes);

  if (start < 7 * 60) {
    const pmSuggestion = sh >= 1 && sh <= 6 ? ` Did you mean ${fmtMinutes((sh + 12) * 60 + sm)} (${sh}:${String(sm).padStart(2, "0")} PM)?` : " Double-check 24-hour time.";
    warnings.push({
      code: "early_start",
      message: `Starts at ${fmtMinutes(start)} (early morning).${pmSuggestion}`,
    });
  }
  if (end > 22 * 60) {
    warnings.push({
      code: "late_end",
      message: `Ends at ${fmtMinutes(end)} (late evening) — double-check 24-hour time.`,
    });
  }
  if (duration > 8 * 60) {
    const hrs = Math.floor(duration / 60);
    const mins = duration % 60;
    const durLabel = mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
    warnings.push({
      code: "long_duration",
      message: `Unusually long session (${durLabel}, ${fmtMinutes(start)}–${fmtMinutes(end)}). Double-check start and end times.`,
    });
  }
  if (turnMode === "whole" && duration > 240 && slots.length > 1) {
    const ranges = slots.slice(0, 4).map((s) => `${s.start}–${s.end}`).join(", ");
    warnings.push({
      code: "whole_split",
      message: `Turns cap at 4 hours (240 min), so "Whole session" splits this into ${slots.length} separate turns (${ranges}${slots.length > 4 ? ", …" : ""}).`,
    });
  }

  return warnings;
}


