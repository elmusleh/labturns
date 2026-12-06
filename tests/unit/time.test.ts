import { describe, expect, it } from "vitest";
import { addDays, berlinDay, berlinMidnight, formatTime } from "@/lib/time";

describe("Berlin time helpers", () => {
  it("finds Berlin midnight in winter (UTC+1) and summer (UTC+2)", () => {
    expect(berlinMidnight("2026-12-16").toISOString()).toBe("2026-12-15T23:00:00.000Z");
    expect(berlinMidnight("2027-07-01").toISOString()).toBe("2027-06-30T22:00:00.000Z");
  });
  it("formats times and days in Berlin time", () => {
    expect(formatTime("2026-12-16T08:45:00Z")).toBe("09:45");
    expect(berlinDay("2026-12-15T23:30:00Z")).toBe("2026-12-16");
  });
  it("adds days across month ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});
