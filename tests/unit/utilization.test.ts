import { describe, expect, it } from "vitest";
import type { ScheduleDay } from "@/lib/schedule";
import { summarizeUtilizationFromSchedule, summarizeUtilizationFromTurns } from "@/lib/utilization";

const makeDay = (
  sessionId: string,
  day: string,
  slots: ScheduleDay["slots"],
): ScheduleDay => ({
  day,
  sessionId,
  first: slots[0]?.at ?? `${day}T08:00:00.000Z`,
  last: slots[slots.length - 1]?.end ?? `${day}T10:00:00.000Z`,
  sessionStart: slots[0]?.at ?? `${day}T08:00:00.000Z`,
  sessionEnd: slots[slots.length - 1]?.end ?? `${day}T10:00:00.000Z`,
  kind: "Official session",
  room: "Lab 101",
  note: null,
  contact: null,
  maxPeople: null,
  past: false,
  free: slots.reduce((n, s) => n + s.free, 0),
  slots,
});

describe("utilization summary (anonymous)", () => {
  it("aggregates totals, hardware breakdown, and peak time windows from ScheduleDay[]", () => {
    const days: ScheduleDay[] = [
      makeDay("s1", "2026-12-09", [
        {
          sessionId: "s1",
          at: "2026-12-09T08:45:00.000Z", // 09:45 Berlin
          end: "2026-12-09T09:45:00.000Z", // 10:45 Berlin
          capacity: 15,
          taken: 10,
          free: 5,
          started: false,
          ended: false,
          hardware: [
            { groupId: "h1", name: "Pendulum cart", short: "cart", labs: null, sort: 1, units: 2, unitsFree: 0, seats: 5 },
            { groupId: "h2", name: "Robot arm", short: "arm", labs: null, sort: 2, units: 1, unitsFree: 1, seats: 5 },
          ],
          groups: [
            { letter: "A", turnId: "t1", hardwareId: "h1", hardware: "Pendulum cart", short: "cart", kit: "Cart 1", total: 5, taken: 5, closed: false, free: 0 },
            { letter: "B", turnId: "t2", hardwareId: "h1", hardware: "Pendulum cart", short: "cart", kit: "Cart 2", total: 5, taken: 5, closed: false, free: 0 },
            { letter: "C", turnId: null, hardwareId: null, hardware: null, short: null, kit: null, total: 5, taken: 0, closed: false, free: 5 },
          ],
        },
        {
          sessionId: "s1",
          at: "2026-12-09T09:45:00.000Z", // 10:45 Berlin
          end: "2026-12-09T10:45:00.000Z", // 11:45 Berlin
          capacity: 15,
          taken: 15,
          free: 0,
          started: false,
          ended: false,
          hardware: [
            { groupId: "h1", name: "Pendulum cart", short: "cart", labs: null, sort: 1, units: 2, unitsFree: 0, seats: 5 },
            { groupId: "h2", name: "Robot arm", short: "arm", labs: null, sort: 2, units: 1, unitsFree: 0, seats: 5 },
          ],
          groups: [
            { letter: "A", turnId: "t3", hardwareId: "h1", hardware: "Pendulum cart", short: "cart", kit: "Cart 1", total: 5, taken: 5, closed: false, free: 0 },
            { letter: "B", turnId: "t4", hardwareId: "h1", hardware: "Pendulum cart", short: "cart", kit: "Cart 2", total: 5, taken: 5, closed: false, free: 0 },
            { letter: "C", turnId: "t5", hardwareId: "h2", hardware: "Robot arm", short: "arm", kit: "Arm 1", total: 5, taken: 5, closed: false, free: 0 },
          ],
        },
      ]),
    ];

    const summary = summarizeUtilizationFromSchedule(days, "Europe/Berlin");
    expect(summary.totalSessions).toBe(1);
    expect(summary.totalSlots).toBe(2);
    expect(summary.fullSlots).toBe(1);
    expect(summary.seatsBooked).toBe(25);
    expect(summary.seatsCapacity).toBe(30);
    expect(summary.fillRatePct).toBe(83);

    expect(summary.byHardware).toEqual([
      { hardware: "Pendulum cart", turnsBooked: 4, turnsOffered: 4, seatsBooked: 20, seatsCapacity: 20, fillRatePct: 100 },
      { hardware: "Robot arm", turnsBooked: 1, turnsOffered: 2, seatsBooked: 5, seatsCapacity: 10, fillRatePct: 50 },
    ]);

    // Sorted by fill rate descending: 10:45–11:45 (100%) before 09:45–10:45 (67%)
    expect(summary.byTimeWindow[0]).toEqual({
      timeWindow: "10:45–11:45",
      slotCount: 1,
      seatsBooked: 15,
      seatsCapacity: 15,
      fillRatePct: 100,
    });
    expect(summary.byTimeWindow[1]).toEqual({
      timeWindow: "09:45–10:45",
      slotCount: 1,
      seatsBooked: 10,
      seatsCapacity: 15,
      fillRatePct: 67,
    });
  });

  it("uses each hardware type's own group size", () => {
    const base = { sessionId: "s1", startsAt: "2026-12-09T09:00:00Z", endsAt: "2026-12-09T10:00:00Z", kitAvailable: true };
    const summary = summarizeUtilizationFromTurns(
      [
        { ...base, hardware: "Robot", seatsTaken: 3, capacity: 3 },
        { ...base, hardware: "Robot", seatsTaken: 0, capacity: 3 },
        { ...base, hardware: "Lab visit", seatsTaken: 5, capacity: 20 },
      ],
      5,
    );
    expect(summary.seatsCapacity).toBe(26);
    expect(summary.byHardware.find((h) => h.hardware === "Robot")).toMatchObject({ seatsCapacity: 6, seatsBooked: 3 });
    expect(summary.byHardware.find((h) => h.hardware === "Lab visit")).toMatchObject({ seatsCapacity: 20, seatsBooked: 5 });
  });

  it("aggregates from anonymous turn rows and respects session room limits and custom timezones", () => {
    const summary = summarizeUtilizationFromTurns(
      [
        {
          sessionId: "s1",
          startsAt: "2026-12-09T14:00:00.000Z", // 09:00 New York (EST)
          endsAt: "2026-12-09T15:00:00.000Z",   // 10:00 New York (EST)
          hardware: "Oscilloscope",
          kitAvailable: true,
          seatsTaken: 4,
          sessionMaxPeople: 6,
        },
        {
          sessionId: "s1",
          startsAt: "2026-12-09T14:00:00.000Z",
          endsAt: "2026-12-09T15:00:00.000Z",
          hardware: "Function generator",
          kitAvailable: true,
          seatsTaken: 2,
          sessionMaxPeople: 6,
        },
      ],
      5,
      "America/New_York",
    );

    expect(summary.totalSessions).toBe(1);
    expect(summary.totalSlots).toBe(1);
    // Two kits * 5 seats = 10, capped by sessionMaxPeople = 6 -> 6/6 = 100% full!
    expect(summary.seatsBooked).toBe(6);
    expect(summary.seatsCapacity).toBe(6);
    expect(summary.fullSlots).toBe(1);
    expect(summary.fillRatePct).toBe(100);
    expect(summary.byTimeWindow[0]?.timeWindow).toBe("09:00–10:00");
  });

  it("handles empty inputs gracefully", () => {
    const empty = summarizeUtilizationFromSchedule([]);
    expect(empty.totalSessions).toBe(0);
    expect(empty.fillRatePct).toBe(0);
    expect(empty.byHardware).toEqual([]);
    expect(empty.byTimeWindow).toEqual([]);
  });
});
