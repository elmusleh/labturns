export const TIMEZONE = "Europe/Berlin";

/** Curated common IANA timezones for university & shared labs worldwide. */
export const COMMON_TIMEZONES = [
  { id: "Europe/Berlin", label: "Europe / Berlin (CET/CEST)" },
  { id: "Europe/London", label: "Europe / London (GMT/BST)" },
  { id: "Europe/Paris", label: "Europe / Paris (CET/CEST)" },
  { id: "Europe/Zurich", label: "Europe / Zurich (CET/CEST)" },
  { id: "Europe/Amsterdam", label: "Europe / Amsterdam (CET/CEST)" },
  { id: "Europe/Vienna", label: "Europe / Vienna (CET/CEST)" },
  { id: "Europe/Stockholm", label: "Europe / Stockholm (CET/CEST)" },
  { id: "Europe/Warsaw", label: "Europe / Warsaw (CET/CEST)" },
  { id: "Europe/Athens", label: "Europe / Athens (EET/EEST)" },
  { id: "America/New_York", label: "America / New York (Eastern)" },
  { id: "America/Chicago", label: "America / Chicago (Central)" },
  { id: "America/Denver", label: "America / Denver (Mountain)" },
  { id: "America/Los_Angeles", label: "America / Los Angeles (Pacific)" },
  { id: "America/Toronto", label: "America / Toronto (Eastern)" },
  { id: "America/Sao_Paulo", label: "America / São Paulo (BRT)" },
  { id: "Asia/Dubai", label: "Asia / Dubai (GST)" },
  { id: "Asia/Kolkata", label: "Asia / Kolkata (IST)" },
  { id: "Asia/Singapore", label: "Asia / Singapore (SGT)" },
  { id: "Asia/Tokyo", label: "Asia / Tokyo (JST)" },
  { id: "Asia/Seoul", label: "Asia / Seoul (KST)" },
  { id: "Australia/Sydney", label: "Australia / Sydney (AEST/AEDT)" },
  { id: "Pacific/Auckland", label: "Pacific / Auckland (NZST/NZDT)" },
  { id: "UTC", label: "UTC" },
] as const;

type Formatters = {
  day: Intl.DateTimeFormat;
  shortDay: Intl.DateTimeFormat;
  weekday: Intl.DateTimeFormat;
  time: Intl.DateTimeFormat;
  isoDay: Intl.DateTimeFormat;
  parts: Intl.DateTimeFormat;
};

const fmtCache = new Map<string, Formatters>();

/** True if `tz` is a valid IANA timezone recognized by the JS runtime. */
export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz || typeof tz !== "string" || tz.trim().length === 0 || tz.length > 60) return false;
  if (fmtCache.has(tz)) return true;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Returns a validated IANA timezone, falling back to Europe/Berlin. */
export function safeTimeZone(tz?: string | null): string {
  return isValidTimeZone(tz) ? tz : TIMEZONE;
}

function getFmt(tz?: string | null): Formatters {
  const zone = safeTimeZone(tz);
  let entry = fmtCache.get(zone);
  if (!entry) {
    entry = {
      day: new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "long" }),
      shortDay: new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short" }),
      weekday: new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long" }),
      time: new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }),
      isoDay: new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }),
      parts: new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
      }),
    };
    fmtCache.set(zone, entry);
  }
  return entry;
}

export const formatDay = (iso: string | Date, tz?: string | null) => getFmt(tz).day.format(new Date(iso));
export const formatShortDay = (iso: string | Date, tz?: string | null) => getFmt(tz).shortDay.format(new Date(iso));
export const formatWeekday = (iso: string | Date, tz?: string | null) => getFmt(tz).weekday.format(new Date(iso));
export const formatTime = (iso: string | Date, tz?: string | null) => getFmt(tz).time.format(new Date(iso));
export const formatRange = (start: string, end: string, tz?: string | null) => `${formatTime(start, tz)}–${formatTime(end, tz)}`;

/** Calendar day (YYYY-MM-DD) in the lab's timezone (defaults to Europe/Berlin). */
export const localDay = (iso: string | Date, tz?: string | null) => getFmt(tz).isoDay.format(new Date(iso));
/** Alias preserved for existing callers; pass `tz` for per-lab timezones. */
export const berlinDay = localDay;

function zoneOffsetMinutes(at: Date, tz?: string | null): number {
  const parts = getFmt(tz).parts.formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** UTC instant for 00:00 local time on a YYYY-MM-DD day in `tz` (defaults to Europe/Berlin). */
export function localMidnight(day: string, tz?: string | null): Date {
  const [y, m, d] = day.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const off1 = zoneOffsetMinutes(utc, tz);
  const guess = new Date(utc.getTime() - off1 * 60_000);
  const off2 = zoneOffsetMinutes(guess, tz);
  return new Date(utc.getTime() - off2 * 60_000);
}
/** Alias preserved for existing callers; pass `tz` for per-lab timezones. */
export const berlinMidnight = localMidnight;

/**
 * Converts a local calendar date ("2026-12-16") + local clock time ("09:45" or "09:45:00")
 * in `tz` into a UTC ISO timestamp, accurately handling DST switch days via two-pass offset lookup.
 */
export function localInstant(day: string, time: string, tz?: string | null): string {
  const [y, m, d] = day.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  const naiveUtc = Date.UTC(y, m - 1, d, h, min, 0, 0);
  const off1 = zoneOffsetMinutes(new Date(naiveUtc), tz);
  const guess = new Date(naiveUtc - off1 * 60_000);
  const off2 = zoneOffsetMinutes(guess, tz);
  return new Date(naiveUtc - off2 * 60_000).toISOString();
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** Short human-friendly countdown for an upcoming/ongoing turn (e.g. "In progress", "in 25 min", "tomorrow", "in 3 days"). */
export function relativeTurn(startsAt: string, endsAt: string, nowMs: number, tz?: string | null): string {
  const startMs = Date.parse(startsAt);
  const endMs = Date.parse(endsAt);
  if (nowMs >= endMs) return "ended";
  if (nowMs >= startMs) return "in progress";
  const mins = Math.round((startMs - nowMs) / 60_000);
  if (mins < 60) return `in ${Math.max(mins, 1)} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24 && localDay(startsAt, tz) === localDay(new Date(nowMs), tz)) {
    return `in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  const today = localDay(new Date(nowMs), tz);
  const target = localDay(startsAt, tz);
  if (target === addDays(today, 1)) return "tomorrow";
  const days = Math.max(1, Math.round((localMidnight(target, tz).getTime() - localMidnight(today, tz).getTime()) / 86_400_000));
  return `in ${days} days`;
}
