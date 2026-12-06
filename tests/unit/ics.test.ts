import { describe, expect, it } from "vitest";
import { icsEvent } from "@/lib/ics";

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
});
