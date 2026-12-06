import { describe, expect, it } from "vitest";
import {
  addDays,
  berlinDay,
  berlinMidnight,
  formatTime,
  isValidTimeZone,
  localDay,
  localInstant,
  localMidnight,
  safeTimeZone,
} from "@/lib/time";

describe("time helpers", () => {
  it("finds Berlin midnight in winter (UTC+1) and summer (UTC+2)", () => {
    expect(berlinMidnight("2026-12-16").toISOString()).toBe("2026-12-15T23:00:00.000Z");
    expect(berlinMidnight("2027-07-01").toISOString()).toBe("2027-06-30T22:00:00.000Z");
  });

  it("formats times and days in Berlin time by default", () => {
    expect(formatTime("2026-12-16T08:45:00Z")).toBe("09:45");
    expect(berlinDay("2026-12-15T23:30:00Z")).toBe("2026-12-16");
  });

  it("adds days across month ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("supports per-lab IANA timezones (New York, Tokyo, UTC)", () => {
    expect(formatTime("2026-12-16T14:45:00Z", "America/New_York")).toBe("09:45");
    expect(localDay("2026-12-16T03:00:00Z", "America/New_York")).toBe("2026-12-15");
    expect(localMidnight("2026-12-16", "Asia/Tokyo").toISOString()).toBe("2026-12-15T15:00:00.000Z");
    expect(localInstant("2026-12-16", "09:45", "America/New_York")).toBe("2026-12-16T14:45:00.000Z");
    expect(localInstant("2026-12-16", "09:45", "UTC")).toBe("2026-12-16T09:45:00.000Z");
  });

  it("resolves local clock time accurately on DST switch Sunday itself", () => {
    // Sun 2027-03-28: Europe/Berlin springs forward from CET (+01) to CEST (+02) at 02:00.
    // 09:45 local on that morning MUST be 07:45 UTC (not 08:45 UTC!).
    const iso = localInstant("2027-03-28", "09:45", "Europe/Berlin");
    expect(iso).toBe("2027-03-28T07:45:00.000Z");
    expect(formatTime(iso, "Europe/Berlin")).toBe("09:45");
  });

  it("validates IANA timezones and falls back safely", () => {
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("Not/A_Zone")).toBe(false);
    expect(safeTimeZone("Not/A_Zone")).toBe("Europe/Berlin");
  });
});
