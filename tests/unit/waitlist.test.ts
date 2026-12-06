import { describe, expect, it } from "vitest";
import { groupDays, type ScheduleRow } from "@/lib/schedule";
import {
  buildNotifyCatalog,
  filterEligibleWaitlist,
  maxFreeSeatsForHardware,
  WAITLIST_COOLDOWN_MS,
  type WaitlistRowLike,
} from "@/lib/waitlist";

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const HW_ROBOT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HW_CART = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function makeRow(overrides: Partial<ScheduleRow>): ScheduleRow {
  return {
    turn_id: "t-1",
    session_id: S1,
    session_kind: "official",
    session_room: "B2.14",
    session_note: null,
    session_max_people: null,
    session_starts_at: "2026-12-09T08:45:00Z",
    session_ends_at: "2026-12-09T10:45:00Z",
    lab_group_id: HW_ROBOT,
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

describe("waitlist availability and matching", () => {
  it("computes maxFreeSeatsForHardware respecting room limits and hardware units", () => {
    const nowMs = Date.parse("2026-12-08T10:00:00Z");
    const rows: ScheduleRow[] = [
      // Slot 1: Robot 1 full (5/5), Robot 2 has 3/5 (2 free), Cart 1 empty (5 free), room limit = 9 (only 1 room seat left!)
      makeRow({ turn_id: "t1", kit_label: "Robot 1", seats_taken: 5, letter: "A", session_max_people: 9 }),
      makeRow({ turn_id: "t2", kit_label: "Robot 2", seats_taken: 3, letter: "B", session_max_people: 9 }),
      makeRow({ turn_id: "t3", lab_group_id: HW_CART, lab_group: "Pendulum cart", kit_label: "Cart 1", seats_taken: 0, letter: null, session_max_people: 9 }),
    ];
    const [day] = groupDays(rows, nowMs);
    expect(maxFreeSeatsForHardware(day.slots[0], HW_ROBOT)).toBe(1);
    expect(maxFreeSeatsForHardware(day.slots[0], HW_CART)).toBe(1);
  });

  it("sets hasAnyFullSlot to false when every slot has free seats, and true once any hardware fills up", () => {
    const nowMs = Date.parse("2026-12-08T10:00:00Z");
    const openDays = groupDays([makeRow({ turn_id: "t1", seats_taken: 2, letter: "A" })], nowMs);
    expect(buildNotifyCatalog(openDays, [HW_ROBOT]).hasAnyFullSlot).toBe(false);

    const fullDays = groupDays([makeRow({ turn_id: "t1", seats_taken: 5, letter: "A" })], nowMs);
    const cat = buildNotifyCatalog(fullDays, [HW_ROBOT]);
    expect(cat.hasAnyFullSlot).toBe(true);
    expect(cat.sessions[0].slots[0].freeByHardware[HW_ROBOT]).toBe(0);
  });

  it("matches exact slot, whole-session, and new-session rows while enforcing min_seats, cooldown, and self-exclusion", () => {
    const nowMs = Date.parse("2026-12-09T08:00:00Z");
    const slot1 = "2026-12-09T08:45:00Z";
    const slot2 = "2026-12-09T09:45:00Z";

    const entries: WaitlistRowLike[] = [
      // Exact slot match (wants 2 seats)
      { id: "w-exact-ok", user_id: "u1", lab_group_id: HW_ROBOT, session_id: S1, slot_starts_at: slot1, min_seats: 2, notified_at: null },
      // Exact slot match but wants 4 seats (too many for 2 freed seats)
      { id: "w-exact-too-many", user_id: "u2", lab_group_id: HW_ROBOT, session_id: S1, slot_starts_at: slot1, min_seats: 4, notified_at: null },
      // Different time slot on same day -> must NOT match slot1
      { id: "w-other-slot", user_id: "u3", lab_group_id: HW_ROBOT, session_id: S1, slot_starts_at: slot2, min_seats: 1, notified_at: null },
      // Whole-session subscriber -> matches slot1
      { id: "w-whole-day", user_id: "u4", lab_group_id: HW_ROBOT, session_id: S1, slot_starts_at: null, min_seats: 1, notified_at: null },
      // Any/new-session subscriber -> matches slot1
      { id: "w-any", user_id: "u5", lab_group_id: HW_ROBOT, session_id: null, slot_starts_at: null, min_seats: 1, notified_at: null },
      // Canceller themselves -> excluded!
      { id: "w-self", user_id: "u-actor", lab_group_id: HW_ROBOT, session_id: null, slot_starts_at: null, min_seats: 1, notified_at: null },
      // Inside 10-minute cooldown -> excluded!
      {
        id: "w-cooldown",
        user_id: "u6",
        lab_group_id: HW_ROBOT,
        session_id: S1,
        slot_starts_at: slot1,
        min_seats: 1,
        notified_at: new Date(nowMs - WAITLIST_COOLDOWN_MS + 60_000).toISOString(),
      },
      // Different hardware -> excluded!
      { id: "w-other-hw", user_id: "u7", lab_group_id: HW_CART, session_id: S1, slot_starts_at: slot1, min_seats: 1, notified_at: null },
    ];

    const matched = filterEligibleWaitlist(entries, {
      hardwareId: HW_ROBOT,
      sessionId: S1,
      slotStartsAt: slot1,
      availableSeats: 2,
      excludeUserId: "u-actor",
      nowMs,
    });
    expect(matched.map((m) => m.id)).toEqual(["w-exact-ok", "w-whole-day", "w-any"]);

    // New session trigger only notifies `session_id === null` subscribers
    const newSessMatched = filterEligibleWaitlist(entries, {
      hardwareId: HW_ROBOT,
      sessionId: S2,
      slotStartsAt: null,
      availableSeats: 5,
      onlyNewSessions: true,
      nowMs,
    });
    expect(newSessMatched.map((m) => m.id)).toEqual(["w-any", "w-self"]);
  });
});
