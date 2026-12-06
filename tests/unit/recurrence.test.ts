import { describe, expect, it } from "vitest";
import {
  applyRollingScheduleWindow,
  describeRecurrence,
  estimateTurnCount,
  generateOccurrences,
  isoWeekday,
  monthlyNthLabel,
  nthWeekdayOfMonth,
  type RecurrenceRule,
} from "@/lib/recurrence";
import { berlinMidnight, formatTime } from "@/lib/time";

describe("calendar helpers", () => {
  it("computes ISO weekday (1=Mon .. 7=Sun)", () => {
    expect(isoWeekday("2026-12-07")).toBe(1); // Mon
    expect(isoWeekday("2026-12-09")).toBe(3); // Wed
    expect(isoWeekday("2026-12-13")).toBe(7); // Sun
  });

  it("identifies nth weekday and last weekday for 5th occurrence", () => {
    expect(nthWeekdayOfMonth("2026-12-16")).toEqual({ nth: 3, weekday: 3, useLast: false });
    expect(monthlyNthLabel("2026-12-16")).toBe("Monthly on the third Wednesday");
    expect(nthWeekdayOfMonth("2026-12-30")).toEqual({ nth: 5, weekday: 3, useLast: true });
    expect(monthlyNthLabel("2026-12-30")).toBe("Monthly on the last Wednesday");
  });
});

describe("generateOccurrences", () => {
  it("generates daily occurrences with interval and count limit", () => {
    const rule: RecurrenceRule = {
      freq: "daily",
      interval: 2,
      startDate: "2026-12-09",
      endsType: "count",
      endsCount: 4,
    };
    expect(generateOccurrences(rule, { maxDate: "2027-06-01", maxCount: 20 })).toEqual([
      "2026-12-09",
      "2026-12-11",
      "2026-12-13",
      "2026-12-15",
    ]);
  });

  it("generates weekly occurrences across multiple weekdays and biweekly intervals", () => {
    const rule: RecurrenceRule = {
      freq: "weekly",
      interval: 2,
      weekdays: [1, 3, 5], // Mon, Wed, Fri
      startDate: "2026-12-09", // Wed — Monday Dec 7 must be skipped
      endsType: "until",
      endsOn: "2026-12-26",
    };
    expect(generateOccurrences(rule, { maxDate: "2027-06-01", maxCount: 20 })).toEqual([
      "2026-12-09",
      "2026-12-11",
      "2026-12-21",
      "2026-12-23",
      "2026-12-25",
    ]);
  });

  it("skips months lacking the 31st for monthly day_of_month", () => {
    const rule: RecurrenceRule = {
      freq: "monthly",
      interval: 1,
      monthlyMode: "day_of_month",
      startDate: "2027-01-31",
      endsType: "count",
      endsCount: 4,
    };
    expect(generateOccurrences(rule, { maxDate: "2027-12-31", maxCount: 10 })).toEqual([
      "2027-01-31",
      "2027-03-31",
      "2027-05-31",
      "2027-07-31",
    ]);
  });

  it("generates monthly nth_weekday (e.g. 3rd Wednesday & last Wednesday)", () => {
    const thirdWed: RecurrenceRule = {
      freq: "monthly",
      interval: 1,
      monthlyMode: "nth_weekday",
      startDate: "2026-12-16",
      endsType: "count",
      endsCount: 3,
    };
    expect(generateOccurrences(thirdWed, { maxDate: "2027-06-01", maxCount: 10 })).toEqual([
      "2026-12-16",
      "2027-01-20",
      "2027-02-17",
    ]);

    const lastWed: RecurrenceRule = {
      freq: "monthly",
      interval: 1,
      monthlyMode: "nth_weekday",
      startDate: "2026-12-30", // 5th Wednesday → last Wednesday
      endsType: "count",
      endsCount: 3,
    };
    expect(generateOccurrences(lastWed, { maxDate: "2027-06-01", maxCount: 10 })).toEqual([
      "2026-12-30",
      "2027-01-27",
      "2027-02-24",
    ]);
  });

  it("generates yearly occurrences and skips Feb 29 on non-leap years", () => {
    const rule: RecurrenceRule = {
      freq: "yearly",
      interval: 1,
      startDate: "2028-02-29",
      endsType: "count",
      endsCount: 2,
    };
    expect(generateOccurrences(rule, { maxDate: "2035-01-01", maxCount: 5 })).toEqual([
      "2028-02-29",
      "2032-02-29",
    ]);
  });

  it("supports incremental rolling top-ups without regenerating deleted dates", () => {
    const rule: RecurrenceRule = {
      freq: "weekly",
      interval: 1,
      weekdays: [3], // Wed
      startDate: "2026-12-09",
      endsType: "count",
      endsCount: 5,
    };
    const batch1 = generateOccurrences(rule, { maxDate: "2027-06-01", maxCount: 3, alreadyGenerated: 0 });
    expect(batch1).toEqual(["2026-12-09", "2026-12-16", "2026-12-23"]);

    // Even if admin deletes 2026-12-16, watermark is 2026-12-23 and alreadyGenerated is 3 → only 2 remain.
    const batch2 = generateOccurrences(rule, {
      afterDate: "2026-12-23",
      maxDate: "2027-06-01",
      maxCount: 10,
      alreadyGenerated: 3,
    });
    expect(batch2).toEqual(["2026-12-30", "2027-01-06"]);

    const batch3 = generateOccurrences(rule, {
      afterDate: "2027-01-06",
      maxDate: "2027-06-01",
      maxCount: 10,
      alreadyGenerated: 5,
    });
    expect(batch3).toEqual([]);
  });

  it("never backfills dates before minDate when resuming a paused series", () => {
    const rule: RecurrenceRule = {
      freq: "weekly",
      interval: 1,
      weekdays: [3],
      startDate: "2026-12-09",
      endsType: "never",
    };
    const next = generateOccurrences(rule, {
      afterDate: "2026-12-16",
      minDate: "2027-01-10",
      maxDate: "2027-03-01",
      maxCount: 3,
    });
    expect(next).toEqual(["2027-01-13", "2027-01-20", "2027-01-27"]);
  });

  it("preserves Berlin local start time across EU spring DST switch", () => {
    const rule: RecurrenceRule = {
      freq: "weekly",
      interval: 1,
      weekdays: [3], // Wed
      startDate: "2027-03-24", // CET (+01:00); DST starts Sun 2027-03-28 (CEST +02:00)
      endsType: "count",
      endsCount: 2,
    };
    const days = generateOccurrences(rule, { maxDate: "2027-05-01", maxCount: 2 });
    const times = days.map((d) => {
      const instant = new Date(berlinMidnight(d).getTime() + (9 * 60 + 45) * 60_000).toISOString();
      return formatTime(instant);
    });
    expect(times).toEqual(["09:45", "09:45"]);
  });
});

describe("describeRecurrence", () => {
  it("formats readable summaries for each mode", () => {
    expect(describeRecurrence({ freq: "daily", interval: 1, startDate: "2026-12-09", endsType: "never" })).toBe("Every day · rolling");
    expect(describeRecurrence({ freq: "weekly", interval: 2, weekdays: [1, 3], startDate: "2026-12-09", endsType: "count", endsCount: 8 }))
      .toBe("Every 2 weeks on Mon, Wed · 8 sessions");
    expect(describeRecurrence({ freq: "monthly", interval: 1, monthlyMode: "nth_weekday", startDate: "2026-12-16", endsType: "until", endsOn: "2027-06-30" }))
      .toBe("Monthly on the third Wednesday · until 30 Jun 2027");
    expect(describeRecurrence({ freq: "yearly", interval: 1, startDate: "2026-12-16", endsType: "never" }))
      .toBe("Annually on 16 Dec · rolling");
  });
});

describe("estimateTurnCount", () => {
  it("matches Postgres _generate_turns including gap and tail stretching", () => {
    // 09:45 -> 13:00 (195 min), 90 min turn + 15 min break = 90 + 15 + 90 = 195 → 2 turns.
    expect(estimateTurnCount("09:45", "13:00", 90, 15)).toBe(2);
    // 09:45 -> 12:00 (135 min), 60 min turn, 0 break → 60 + 75 (stretched) = 2 turns.
    expect(estimateTurnCount("09:45", "12:00", 60, 0)).toBe(2);
    // Invalid range
    expect(estimateTurnCount("12:00", "09:45", 60, 0)).toBe(0);
  });
});

describe("applyRollingScheduleWindow", () => {
  const days = Array.from({ length: 14 }, (_, i) => ({
    day: `2027-01-${String(i + 1).padStart(2, "0")}`,
    free: i === 1 || i === 4 ? 0 : 10, // day 2 and day 5 are completely full
  }));

  it("keeps 10 open sessions visible, auto-expanding past full sessions", () => {
    const res = applyRollingScheduleWindow(days, 10, new Set(), false);
    // 2 full days + 10 open days = 12 visible, 2 hidden.
    expect(res.visible).toHaveLength(12);
    expect(res.visible.filter((d) => d.free > 0)).toHaveLength(10);
    expect(res.hiddenCount).toBe(2);
  });

  it("always keeps days where the student already has a booking", () => {
    const res = applyRollingScheduleWindow(days, 3, new Set(["2027-01-14"]), false);
    // Day 1 (open #1), Day 2 (full), Day 3 (open #2), Day 4 (open #3) + pinned Day 14 = 5 visible.
    expect(res.visible.map((d) => d.day)).toEqual([
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
      "2027-01-04",
      "2027-01-14",
    ]);
    expect(res.hiddenCount).toBe(9);
  });

  it("shows everything when openLimit is null or showAll is true", () => {
    expect(applyRollingScheduleWindow(days, null, new Set(), false)).toEqual({ visible: days, hiddenCount: 0 });
    expect(applyRollingScheduleWindow(days, 5, new Set(), true)).toEqual({ visible: days, hiddenCount: 0 });
  });
});
