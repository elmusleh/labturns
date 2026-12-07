import { PLATFORM_NAME } from "./brand";
/** Minimal iCalendar (RFC 5545) event for one booking, for "Add to calendar". */
export type IcsEvent = { uid: string; start: string; end: string; summary: string; location?: string | null; description?: string; url?: string };

const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Lines longer than 75 octets are folded as the standard requires. */
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}

function vevent(e: IcsEvent, now: string): string[] {
  return [
    "BEGIN:VEVENT",
    `UID:${e.uid}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(e.start)}`,
    `DTEND:${stamp(e.end)}`,
    `SUMMARY:${escape(e.summary)}`,
    ...(e.location ? [`LOCATION:${escape(e.location)}`] : []),
    ...(e.description ? [`DESCRIPTION:${escape(e.description)}`] : []),
    ...(e.url ? [`URL:${e.url}`] : []),
    "BEGIN:VALARM",
    "TRIGGER:-PT30M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escape(e.summary)}`,
    "END:VALARM",
    "END:VEVENT",
  ];
}

export function icsCalendar(events: IcsEvent[], now = new Date().toISOString(), calName?: string): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//${PLATFORM_NAME}//EN`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...(calName ? [`X-WR-CALNAME:${escape(calName)}`] : []),
    ...events.flatMap((e) => vevent(e, now)),
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function icsEvent(e: IcsEvent, now = new Date().toISOString()): string {
  return icsCalendar([e], now);
}

export type CalendarLinkInput = Pick<IcsEvent, "start" | "end" | "summary" | "location" | "description">;

/** 1-click Google Calendar template URL (opens directly in Google Calendar web/app with no file download). */
export function googleCalendarUrl(e: CalendarLinkInput): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: e.summary,
    dates: `${stamp(e.start)}/${stamp(e.end)}`,
  });
  if (e.location) q.set("location", e.location);
  if (e.description) q.set("details", e.description);
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** 1-click Outlook / Microsoft 365 web calendar compose URL. */
export function outlookCalendarUrl(e: CalendarLinkInput): string {
  const q = new URLSearchParams({
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: e.summary,
    startdt: new Date(e.start).toISOString(),
    enddt: new Date(e.end).toISOString(),
  });
  if (e.location) q.set("location", e.location);
  if (e.description) q.set("body", e.description);
  return `https://outlook.office.com/calendar/0/deeplink/compose?${q.toString()}`;
}
