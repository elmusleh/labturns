import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPublicSchedule } from "@/lib/public";
import {
  generateOccurrences,
  type EndsType,
  type HolidayRange,
  type MonthlyMode,
  type RecurrenceFreq,
  type RecurrenceRule,
} from "@/lib/recurrence";
import { effectiveSeriesMaxDate, type RetentionMode } from "@/lib/retention";
import { groupDays } from "@/lib/schedule";
import { addDays, localDay, localInstant, localMidnight } from "@/lib/time";

export const DEFAULT_OPEN_SESSIONS_LIMIT = 10;
export const SERIES_LOOKAHEAD_DAYS = 180;

export type SeriesRow = {
  id: string;
  project_id: string;
  title: string | null;
  kind: string;
  start_time: string;
  end_time: string;
  room: string | null;
  contact: string | null;
  note: string | null;
  turn_minutes: number | null;
  gap_minutes: number;
  max_people: number | null;
  included_group_ids: string[] | null;
  course_ids?: string[] | null;
  freq: string;
  interval_n: number;
  weekdays: number[] | null;
  monthly_mode: string;
  start_date: string;
  ends_type: string;
  ends_on: string | null;
  ends_count: number | null;
  active: boolean;
  generated_count: number;
  last_generated_date: string | null;
};

/** "2026-12-16" + "09:45" (or "09:45:00" from Postgres time) in the lab's timezone → ISO instant. */
export function berlinInstant(day: string, time: string, tz?: string | null): string {
  return localInstant(day, time, tz);
}

export function seriesToRule(s: SeriesRow): RecurrenceRule {
  return {
    freq: s.freq as RecurrenceFreq,
    interval: s.interval_n,
    weekdays: s.weekdays,
    monthlyMode: (s.monthly_mode as MonthlyMode) || "day_of_month",
    startDate: s.start_date,
    endsType: s.ends_type as EndsType,
    endsOn: s.ends_on,
    endsCount: s.ends_count,
  };
}

/** True when a finite series has already emitted its last occurrence (or passed its end date). */
export function isSeriesExhausted(
  s: SeriesRow,
  today = localDay(new Date()),
  holidays?: HolidayRange[],
): boolean {
  if (s.ends_type === "count" && s.ends_count !== null) {
    return s.generated_count >= s.ends_count;
  }
  if (s.ends_type === "until" && s.ends_on !== null) {
    const watermark = s.last_generated_date;
    if (today > s.ends_on) return true;
    if (watermark && watermark >= s.ends_on) return true;
    const probe = generateOccurrences(seriesToRule(s), {
      afterDate: watermark,
      minDate: watermark ? today : null,
      maxDate: s.ends_on,
      maxCount: 1,
      alreadyGenerated: s.generated_count,
      excludedRanges: holidays,
    });
    return probe.length === 0;
  }
  return false;
}

/** Loads all holiday ranges configured for one project. */
export async function getProjectHolidayRanges(projectId: string): Promise<HolidayRange[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("project_holidays")
    .select("start_date, end_date")
    .eq("project_id", projectId)
    .order("start_date");
  return (data ?? []).map((h) => ({ start: h.start_date, end: h.end_date }));
}

/**
 * Ensures an active recurring series has up to `targetOpen` upcoming non-full sessions materialized
 * (within SERIES_LOOKAHEAD_DAYS), skipping configured lab holidays.
 * Idempotent and race-safe via the unique (series_id, series_occurrence_date) key.
 * Pass `resyncFromToday: true` only when the admin changes the series' recurrence pattern itself
 * (e.g. adding weekdays) so newly matching dates between today and the old watermark are filled.
 */
export async function materializeSeries(
  seriesId: string,
  opts?: { resyncFromToday?: boolean; onlyDatesInRange?: HolidayRange },
): Promise<number> {
  const admin = createAdminClient();
  const { data: series } = await admin
    .from("session_series")
    .select("*")
    .eq("id", seriesId)
    .maybeSingle();

  if (!series || !series.active) return 0;

  const [{ data: project }, holidays] = await Promise.all([
    admin
      .from("projects")
      .select("id, status, timezone, schedule_open_sessions_limit, retention_mode, delete_after")
      .eq("id", series.project_id)
      .maybeSingle(),
    getProjectHolidayRanges(series.project_id),
  ]);

  if (!project || project.status === "archived") return 0;

  const tz = project.timezone;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const today = localDay(new Date(nowMs), tz);
  const retentionMode: RetentionMode = project.retention_mode === "rolling" ? "rolling" : "semester";
  const maxDate = effectiveSeriesMaxDate(today, SERIES_LOOKAHEAD_DAYS, retentionMode, project.delete_after);
  if (maxDate < today) return 0;
  const targetOpen = Math.max(1, Math.min(50, project.schedule_open_sessions_limit ?? DEFAULT_OPEN_SESSIONS_LIMIT));
  const maxFutureCeiling = Math.max(targetOpen + 15, 25);

  const [{ data: upcomingRows }, { count: availableKitsCount }] = await Promise.all([
    admin
      .from("sessions")
      .select("id, starts_at, ends_at, series_occurrence_date")
      .eq("series_id", series.id)
      .eq("project_id", series.project_id)
      .eq("cancelled", false)
      .gt("ends_at", nowIso),
    admin
      .from("kits")
      .select("id", { count: "exact", head: true })
      .eq("project_id", series.project_id)
      .eq("available", true),
  ]);

  const upcoming = upcomingRows ?? [];
  const existingUpcomingDates = new Set(
    upcoming.map((u) => u.series_occurrence_date).filter((d): d is string => Boolean(d)),
  );
  let openUpcomingCount = upcoming.length;

  // When hardware units are configured, count only upcoming sessions that still have free seats.
  if (upcoming.length > 0 && (availableKitsCount ?? 0) > 0) {
    const schedRows = await getPublicSchedule(
      localMidnight(today, tz),
      localMidnight(addDays(today, 195), tz),
      series.project_id,
      { fresh: true },
    );
    const freeBySession = new Map(groupDays(schedRows, nowMs, tz).map((d) => [d.sessionId, d.free]));
    openUpcomingCount = upcoming.filter((u) => (freeBySession.get(u.id) ?? 0) > 0).length;
  }

  let dates: string[];
  if (opts?.onlyDatesInRange) {
    // Reopening a removed holiday: only fill valid dates strictly inside that range (>= today) that don't exist yet.
    const rangeStart = opts.onlyDatesInRange.start > today ? opts.onlyDatesInRange.start : today;
    const rangeEnd = opts.onlyDatesInRange.end < maxDate ? opts.onlyDatesInRange.end : maxDate;
    if (rangeEnd < rangeStart) return 0;
    dates = generateOccurrences(seriesToRule(series), {
      afterDate: null,
      minDate: rangeStart,
      maxDate: rangeEnd,
      maxCount: Math.max(0, maxFutureCeiling - upcoming.length),
      alreadyGenerated: 0,
      excludedRanges: holidays,
    }).filter((d) => !existingUpcomingDates.has(d));
  } else {
    const needed = Math.max(0, targetOpen - openUpcomingCount);
    const allowed = Math.max(0, Math.min(needed, maxFutureCeiling - upcoming.length));
    if (allowed === 0) return 0;

    if (opts?.resyncFromToday) {
      const candidates = generateOccurrences(seriesToRule(series), {
        afterDate: null,
        minDate: today,
        maxDate,
        maxCount: allowed + existingUpcomingDates.size,
        alreadyGenerated: 0,
        excludedRanges: holidays,
      });
      dates = candidates.filter((d) => !existingUpcomingDates.has(d)).slice(0, allowed);
    } else {
      dates = generateOccurrences(seriesToRule(series), {
        afterDate: series.last_generated_date,
        minDate: series.last_generated_date ? today : null,
        maxDate,
        maxCount: allowed,
        alreadyGenerated: series.generated_count,
        excludedRanges: holidays,
      });
    }
  }
  if (dates.length === 0) return 0;

  const toInsert = dates.map((day) => ({
    project_id: series.project_id,
    series_id: series.id,
    series_occurrence_date: day,
    title: series.title,
    kind: series.kind,
    starts_at: berlinInstant(day, series.start_time, tz),
    ends_at: berlinInstant(day, series.end_time, tz),
    room: series.room,
    contact: series.contact,
    note: series.note,
    turn_minutes: series.turn_minutes,
    gap_minutes: series.gap_minutes,
    max_people: series.max_people,
    included_group_ids: series.included_group_ids,
    course_ids: series.course_ids ?? null,
  }));

  const { data: inserted, error } = await admin
    .from("sessions")
    .upsert(toInsert, { onConflict: "series_id,series_occurrence_date", ignoreDuplicates: true })
    .select("id, series_occurrence_date");

  if (error) {
    console.error("series: materialize failed", error.message);
    return 0;
  }

  // Copy any series hardware quotas onto newly materialized sessions.
  const addedIds = (inserted ?? []).map((s) => s.id);
  if (addedIds.length > 0) {
    const { data: seriesQuotas } = await admin
      .from("session_series_hardware_quotas")
      .select("lab_group_id, course_id, max_units, release_before_hours")
      .eq("series_id", series.id);
    if (seriesQuotas && seriesQuotas.length > 0) {
      const quotaRows = addedIds.flatMap((sessionId) =>
        seriesQuotas.map((q) => ({
          project_id: series.project_id,
          session_id: sessionId,
          lab_group_id: q.lab_group_id,
          course_id: q.course_id,
          max_units: q.max_units,
          release_before_hours: q.release_before_hours,
        })),
      );
      await admin.from("session_hardware_quotas").insert(quotaRows);
    }
  }

  const addedCount = inserted?.length ?? 0;
  const lastDate = dates[dates.length - 1];
  const nextWatermark =
    !series.last_generated_date || lastDate > series.last_generated_date
      ? lastDate
      : series.last_generated_date;

  await admin
    .from("session_series")
    .update({
      last_generated_date: nextWatermark,
      generated_count: series.generated_count + addedCount,
    })
    .eq("id", series.id);

  return addedCount;
}

/** Tops up every active recurring series in one project (used by cron and when admin increases the rolling limit). */
export async function topUpProjectSeries(
  projectId: string,
  opts?: { onlyDatesInRange?: HolidayRange },
): Promise<number> {
  const admin = createAdminClient();
  const { data: rows } = await admin
    .from("session_series")
    .select("id")
    .eq("project_id", projectId)
    .eq("active", true);
  let total = 0;
  for (const r of rows ?? []) {
    total += await materializeSeries(r.id, opts);
  }
  return total;
}

/**
 * Fast hook called after bookings fill seats in a session.
 * If the session belongs to a recurring series and is now full, immediately reveals the next occurrence ahead.
 * Never throws so a top-up issue can never disrupt a student booking.
 */
export async function topUpSeriesForSession(sessionId: string): Promise<number> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("sessions")
      .select("series_id")
      .eq("id", sessionId)
      .maybeSingle();
    if (!data?.series_id) return 0;
    return await materializeSeries(data.series_id);
  } catch (err) {
    console.error("series: topUpSeriesForSession error", err);
    return 0;
  }
}
