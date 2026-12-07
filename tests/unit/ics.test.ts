import { describe, expect, it } from "vitest";
import { googleCalendarUrl, icsCalendar, icsEvent, outlookCalendarUrl } from "@/lib/ics";

describe("icsEvent", () => {
  const ics = icsEvent(
    { uid: "b1@labturns", start: "2026-12-09T10:30:00Z", end: "2026-12-09T12:00:00Z", summary: "Control lab; group C, pendulum cart", location: "Lab room, C120", url: "https://x/me" },
    "2026-12-05T08:00:00Z",
  );
  it("writes UTC times, escapes commas and semicolons, and ends lines with CRLF", () => {
    expect(ics).toContain("DTSTART:20261209T103000Z\r\n");
    expect(ics).toContain("DTEND:20261209T120000Z\r\n");
    expect(ics).toContain("SUMMARY:Control lab\\; group C\\, pendulum cart\r\n");
    expect(ics).toContain("LOCATION:Lab room\\, C120\r\n");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
  });
  it("folds long lines", () => {
    const long = icsEvent({ uid: "u", start: "2026-12-09T10:30:00Z", end: "2026-12-09T12:00:00Z", summary: "x".repeat(200) });
    expect(long.split("\r\n").every((l) => l.length <= 75)).toBe(true);
  });
  it("writes X-WR-CALNAME when calName is provided", () => {
    const cal = icsCalendar([], "2026-12-05T08:00:00Z", "MRO-M-1 Lab");
    expect(cal).toContain("X-WR-CALNAME:MRO-M-1 Lab\r\n");
  });
});

describe("direct calendar URLs", () => {
  const ev = {
    start: "2026-12-09T10:30:00Z",
    end: "2026-12-09T12:00:00Z",
    summary: "MRO-M-1: Group A · Robot",
    location: "Lab B2.14",
    description: "Booked for 2 people.",
  };

  it("builds a 1-click Google Calendar template URL", () => {
    const url = new URL(googleCalendarUrl(ev));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("dates")).toBe("20261209T103000Z/20261209T120000Z");
    expect(url.searchParams.get("text")).toBe(ev.summary);
    expect(url.searchParams.get("location")).toBe(ev.location);
    expect(url.searchParams.get("details")).toBe(ev.description);
  });

  it("builds a 1-click Outlook / Office 365 compose URL", () => {
    const url = new URL(outlookCalendarUrl(ev));
    expect(url.origin + url.pathname).toBe("https://outlook.office.com/calendar/0/deeplink/compose");
    expect(url.searchParams.get("subject")).toBe(ev.summary);
    expect(url.searchParams.get("startdt")).toBe("2026-12-09T10:30:00.000Z");
    expect(url.searchParams.get("enddt")).toBe("2026-12-09T12:00:00.000Z");
    expect(url.searchParams.get("location")).toBe(ev.location);
    expect(url.searchParams.get("body")).toBe(ev.description);
  });
});
