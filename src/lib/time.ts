export const TIMEZONE = "Europe/Berlin";

const dayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, weekday: "long", day: "numeric", month: "long" });
const shortDayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, weekday: "short", day: "numeric", month: "short" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, hour: "2-digit", minute: "2-digit", hour12: false });
const isoDayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });

export const formatDay = (iso: string | Date) => dayFmt.format(new Date(iso));
export const formatShortDay = (iso: string | Date) => shortDayFmt.format(new Date(iso));
export const formatTime = (iso: string | Date) => timeFmt.format(new Date(iso));
export const formatRange = (start: string, end: string) => `${formatTime(start)}–${formatTime(end)}`;
/** Calendar day (YYYY-MM-DD) in Berlin time. */
export const berlinDay = (iso: string | Date) => isoDayFmt.format(new Date(iso));

/** UTC instant for 00:00 Berlin time on a YYYY-MM-DD day. */
export function berlinMidnight(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  // Start from UTC midnight, then correct by Berlin's offset on that day.
  const utc = new Date(Date.UTC(y, m - 1, d));
  const offsetMinutes = berlinOffsetMinutes(utc);
  return new Date(utc.getTime() - offsetMinutes * 60_000);
}

function berlinOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((asUtc - at.getTime()) / 60_000);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** Short human-friendly countdown for an upcoming/ongoing turn (e.g. "In progress", "in 25 min", "tomorrow", "in 3 days"). */
export function relativeTurn(startsAt: string, endsAt: string, nowMs: number): string {
  const startMs = Date.parse(startsAt);
  const endMs = Date.parse(endsAt);
  if (nowMs >= endMs) return "ended";
  if (nowMs >= startMs) return "in progress";
  const mins = Math.round((startMs - nowMs) / 60_000);
  if (mins < 60) return `in ${Math.max(mins, 1)} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24 && berlinDay(startsAt) === berlinDay(new Date(nowMs))) {
    return `in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  const today = berlinDay(new Date(nowMs));
  const target = berlinDay(startsAt);
  if (target === addDays(today, 1)) return "tomorrow";
  const days = Math.max(1, Math.round((berlinMidnight(target).getTime() - berlinMidnight(today).getTime()) / 86_400_000));
  return `in ${days} days`;
}
