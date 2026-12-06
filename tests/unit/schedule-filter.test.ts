import { describe, expect, it } from "vitest";
import { groupDays, type ScheduleRow } from "@/lib/schedule";
import {
  buildScheduleFilterHref,
  countActiveFilters,
  EMPTY_FILTERS,
  extractFilterOptions,
  filterScheduleDays,
  parseScheduleFilters,
} from "@/lib/schedule-filter";

const NOW = Date.parse("2026-12-06T08:00:00Z");

function makeRow(overrides: Partial<ScheduleRow>): ScheduleRow {
  return {
    turn_id: "t-1",
    session_id: "s-1",
    session_kind: "official",
    session_room: "Lab B2.14",
    session_title: null,
    session_note: null,
    session_contact: null,
    session_max_people: null,
    session_starts_at: "2026-12-09T08:45:00Z", // Wed 09:45 Berlin
    session_ends_at: "2026-12-09T11:45:00Z",
    lab_group_id: "hw-robot",
    lab_group: "Tumbller robot · Lab 3",
    lab_group_sort: 1,
    kit_label: "Robot 1",
    kit_available: true,
    starts_at: "2026-12-09T08:45:00Z",
    ends_at: "2026-12-09T09:45:00Z",
    seats_total: 5,
    seats_taken: 0,
    closed: false,
    letter: null,
    ...overrides,
  };
}

describe("schedule filtering", () => {
  const sampleDays = groupDays(
    [
      // Wed 9 Dec 09:45 (Morning, Official, Lab B2.14):
      // Robot 1 booked 3/5 (Group A), Robot 2 free (empty), Cart 1 booked 2/5 (Group B)
      makeRow({ turn_id: "t-r1", lab_group_id: "hw-robot", kit_label: "Robot 1", seats_taken: 3, letter: "A" }),
      makeRow({ turn_id: "t-r2", lab_group_id: "hw-robot", kit_label: "Robot 2", seats_taken: 0, letter: null }),
      makeRow({ turn_id: "t-c1", lab_group_id: "hw-cart", lab_group: "Pendulum cart · Labs 1–2", lab_group_sort: 2, kit_label: "Cart 1", seats_taken: 2, letter: "B" }),

      // Fri 11 Dec 14:00 (Afternoon, Optional, Lab C1.02, room limit 10):
      // Robot 1 full 5/5 (Group A), Cart 1 full 5/5 (Group B) -> 0 free overall
      makeRow({
        turn_id: "t-f1",
        session_id: "s-2",
        session_kind: "optional",
        session_room: "Lab C1.02",
        session_max_people: 10,
        session_starts_at: "2026-12-11T13:00:00Z", // Fri 14:00 Berlin
        session_ends_at: "2026-12-11T15:00:00Z",
        starts_at: "2026-12-11T13:00:00Z",
        ends_at: "2026-12-11T14:00:00Z",
        lab_group_id: "hw-robot",
        kit_label: "Robot 1",
        seats_taken: 5,
        letter: "A",
      }),
      makeRow({
        turn_id: "t-f2",
        session_id: "s-2",
        session_kind: "optional",
        session_room: "Lab C1.02",
        session_max_people: 10,
        session_starts_at: "2026-12-11T13:00:00Z",
        session_ends_at: "2026-12-11T15:00:00Z",
        starts_at: "2026-12-11T13:00:00Z",
        ends_at: "2026-12-11T14:00:00Z",
        lab_group_id: "hw-cart",
        lab_group: "Pendulum cart · Labs 1–2",
        lab_group_sort: 2,
        kit_label: "Cart 1",
        seats_taken: 5,
        letter: "B",
      }),
    ],
    NOW,
  );

  it("extracts hardware, weekdays, kinds, rooms, and AM/PM facets", () => {
    const opts = extractFilterOptions(sampleDays);
    expect(opts.hardware.map((h) => h.id)).toEqual(["hw-robot", "hw-cart"]);
    expect(opts.weekdays).toEqual([3, 5]); // Wed, Fri
    expect(opts.kinds).toEqual(["official", "optional"]);
    expect(opts.rooms).toEqual(["Lab B2.14", "Lab C1.02"]);
    expect(opts.hasAm).toBe(true);
    expect(opts.hasPm).toBe(true);
    expect(opts.maxSeats).toBe(5);
  });

  it("filters by hardware while preserving empty benches available for that hardware", () => {
    const robotOnly = filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, hw: ["hw-robot"] });
    expect(robotOnly).toHaveLength(2);
    // On Wed: Robot has Group A (3/5, 2 free) + 1 empty bench (5 free) = 7 free, Cart's Group B is hidden
    const wedSlot = robotOnly[0].slots[0];
    expect(wedSlot.groups.map((g) => g.letter)).toEqual(["A", "C"]);
    expect(wedSlot.free).toBe(7);

    // Cart has NO free units left on Wed (only its booked Group B with 3 free), so empty bench C must NOT appear
    const cartOnly = filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, hw: ["hw-cart"] });
    const wedCart = cartOnly[0].slots[0];
    expect(wedCart.groups.map((g) => g.letter)).toEqual(["B"]);
    expect(wedCart.free).toBe(3);
  });

  it("filters by free spots, minimum seats on one bench, weekday, kind, time of day, room, and own bookings", () => {
    // Only free spots drops full Friday
    expect(filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, free: true }).map((d) => d.day)).toEqual(["2026-12-09"]);

    // 4+ seats on one bench: Wed Robot has an empty 5-seat bench (passes), Cart only has 3 free (fails)
    expect(filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, hw: ["hw-robot"], seats: 4 })).toHaveLength(1);
    expect(filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, hw: ["hw-cart"], seats: 4 })).toHaveLength(0);

    // Weekday & time of day
    expect(filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, dow: [5] }).map((d) => d.day)).toEqual(["2026-12-11"]);
    expect(filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, tod: "am" }).map((d) => d.day)).toEqual(["2026-12-09"]);
    expect(filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, tod: "pm" }).map((d) => d.day)).toEqual(["2026-12-11"]);

    // Session kind & room
    expect(filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, kind: ["optional"] }).map((d) => d.day)).toEqual(["2026-12-11"]);
    expect(filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, room: ["Lab C1.02"] }).map((d) => d.day)).toEqual(["2026-12-11"]);

    // My bookings only
    const mineOnly = filterScheduleDays(sampleDays, { ...EMPTY_FILTERS, mine: true }, new Set(["t-f1"]));
    expect(mineOnly.map((d) => d.day)).toEqual(["2026-12-11"]);
  });

  it("parses and serializes URL filter query params cleanly", () => {
    const parsed = parseScheduleFilters({
      hw: "hw-robot,hw-cart",
      free: "1",
      seats: "3",
      dow: "5,1,99",
      kind: "official",
      tod: "pm",
      room: "Lab B2.14",
      mine: "1",
    });
    expect(parsed).toEqual({
      hw: ["hw-robot", "hw-cart"],
      free: true,
      seats: 3,
      dow: [1, 5],
      kind: ["official"],
      tod: "pm",
      room: ["Lab B2.14"],
      mine: true,
    });
    expect(countActiveFilters(parsed)).toBe(10);

    const href = buildScheduleFilterHref("/rob-101-f26", parsed, { moveId: "m1", all: true });
    expect(href).toContain("/rob-101-f26?");
    expect(href).toContain("move=m1");
    expect(href).toContain("all=1");
    expect(href).toContain("hw=hw-robot%2Chw-cart");
    expect(href).toContain("seats=3");
    expect(buildScheduleFilterHref("/rob-101-f26", EMPTY_FILTERS)).toBe("/rob-101-f26");
  });
});
