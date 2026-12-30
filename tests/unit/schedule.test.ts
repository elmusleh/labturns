import { describe, expect, it } from "vitest";
import {
  buildSlot,
  fragmentedSeatsInfo,
  groupDays,
  normaliseSessionTypes,
  pickDefaultGroup,
  sessionKindBadgeClass,
  sessionKindLabel,
  sessionKindShortLabel,
  splitGroupName,
  timeKey,
  unitLetter,
  withoutBooking,
  type ScheduleRow,
} from "@/lib/schedule";

const row = (over: Partial<ScheduleRow>): ScheduleRow => ({
  turn_id: "t", session_id: "s1", session_kind: "official", session_room: "Lab room", session_note: null,
  session_max_people: null, session_starts_at: "2026-12-09T08:45:00Z", session_ends_at: "2026-12-09T12:00:00Z",
  lab_group_id: "cart", lab_group: "Pendulum cart · Labs 1–2", lab_group_sort: 1,
  kit_label: "Cart 1", kit_available: true, starts_at: "2026-12-09T10:00:00Z", ends_at: "2026-12-09T11:00:00Z",
  seats_total: 5, seats_taken: 0, closed: false, letter: null, ...over,
});
const robot = { lab_group_id: "robot", lab_group: "Tumbller robot · Lab 3", lab_group_sort: 2 };
const now = Date.parse("2026-12-09T09:00:00Z");

describe("helpers", () => {
  it("splits hardware name and labs", () => {
    expect(splitGroupName("Pendulum cart · Labs 1–2")).toEqual({ name: "Pendulum cart", labs: "Labs 1–2" });
    expect(splitGroupName("Labs 4–7")).toEqual({ name: "Labs 4–7", labs: null });
  });
  it("names letters past Z like the database", () => {
    expect([unitLetter(0), unitLetter(25), unitLetter(26), unitLetter(27)]).toEqual(["A", "Z", "AA", "AB"]);
  });
  it("builds a stable time key", () => {
    expect(timeKey("s1", "2026-12-09T10:00:00+00:00")).toBe("s1|2026-12-09T10:00:00.000Z");
  });
});

describe("buildSlot with different group sizes per hardware", () => {
  // Carts seat 5, robots seat 3. One cart is booked by 2 (group A); one cart and one robot are free.
  const mixed = buildSlot(
    [
      row({ turn_id: "c1", kit_label: "Cart 1", letter: "A", seats_taken: 2 }),
      row({ turn_id: "c2", kit_label: "Cart 2" }),
      row({ turn_id: "r1", kit_label: "Tumbller 1", seats_total: 3, ...robot }),
    ],
    now,
    null,
  );
  const cart = mixed.hardware.find((h) => h.groupId === "cart")!;
  const bot = mixed.hardware.find((h) => h.groupId === "robot")!;

  it("adds up each unit's own size", () => {
    expect(cart.seats).toBe(5);
    expect(bot.seats).toBe(3);
    expect(mixed.capacity).toBe(5 + 5 + 3);
  });
  it("lets a team of 4 start a cart group but not a robot group", () => {
    const empty = mixed.groups.find((g) => !g.turnId)!;
    expect(pickDefaultGroup(mixed.groups, cart, 4)?.turnId).toBeNull();
    expect(pickDefaultGroup(mixed.groups, bot, 4)).toBeUndefined();
    expect(pickDefaultGroup(mixed.groups, bot, 3)?.letter).toBe(empty.letter);
  });
});

describe("buildSlot", () => {
  // 3 carts (one out of service) + 2 robots; Cart 2 is group B (4 booked, open); Tumbller 1 is group A (closed).
  const rows = [
    row({ turn_id: "c1", kit_label: "Cart 1" }),
    row({ turn_id: "c2", kit_label: "Cart 2", letter: "B", seats_taken: 4 }),
    row({ turn_id: "c3", kit_label: "Cart 3", kit_available: false }),
    row({ turn_id: "r1", kit_label: "Tumbller 1", letter: "A", seats_taken: 3, closed: true, ...robot }),
    row({ turn_id: "r2", kit_label: "Tumbller 2", ...robot }),
  ];
  const t = buildSlot(rows, now, null);

  it("offers one neutral group per unit in service, lettered A…", () => {
    expect(t.groups.map((g) => g.letter)).toEqual(["A", "B", "C", "D"]);
    expect(t.groups.map((g) => g.short)).toEqual(["robot", "cart", null, null]);
  });
  it("counts free seats: open groups plus one new group per free unit", () => {
    expect(t.groups.map((g) => g.free)).toEqual([0, 1, 5, 5]);
    expect(t).toMatchObject({ capacity: 20, taken: 7, free: 11, started: false, ended: false });
  });
  it("tracks free units per hardware for the booking page", () => {
    expect(t.hardware.map((h) => [h.name, h.units, h.unitsFree])).toEqual([["Pendulum cart", 2, 1], ["Tumbller robot", 2, 1]]);
  });
  it("never offers more empty groups than free units", () => {
    const busy = buildSlot(
      [row({ turn_id: "c1", letter: "A", seats_taken: 1 }), row({ turn_id: "c2", letter: "B", seats_taken: 5 }), row({ turn_id: "c3", kit_label: "Cart 3" })],
      now,
      null,
    );
    expect(busy.groups.map((g) => g.free)).toEqual([4, 0, 5]);
  });
  it("stays open while in progress and closes once ended", () => {
    const ongoing = buildSlot(rows, Date.parse("2026-12-09T10:55:00Z"), null);
    expect(ongoing).toMatchObject({ started: true, ended: false, free: 11 });
    const ended = buildSlot(rows, Date.parse("2026-12-09T11:00:00Z"), null);
    expect(ended).toMatchObject({ started: true, ended: true, free: 0 });
  });
});

describe("groupDays", () => {
  it("groups by session, sorts days and times, continues group letters across times, and marks past days", () => {
    const days = groupDays(
      [
        row({ turn_id: "t2a", kit_label: "Cart 1", starts_at: "2026-12-09T11:00:00Z", ends_at: "2026-12-09T12:00:00Z" }),
        row({ turn_id: "t2b", kit_label: "Cart 2", starts_at: "2026-12-09T11:00:00Z", ends_at: "2026-12-09T12:00:00Z" }),
        row({ turn_id: "t1a", kit_label: "Cart 1" }),
        row({ turn_id: "t1b", kit_label: "Cart 2" }),
        row({ session_id: "s0", starts_at: "2026-12-02T10:00:00Z", ends_at: "2026-12-02T11:00:00Z" }),
      ],
      now,
    );
    expect(days.map((d) => [d.day, d.past, d.slots.length])).toEqual([["2026-12-02", true, 1], ["2026-12-09", false, 2]]);
    expect(days[1].slots[0].groups.map((g) => g.letter)).toEqual(["A", "B"]);
    expect(days[1].slots[1].groups.map((g) => g.letter)).toEqual(["C", "D"]);
    expect(days[1].free).toBe(20);
  });
});

describe("withoutBooking", () => {
  const base = [
    row({ turn_id: "c1", kit_label: "Cart 1", letter: "A", seats_taken: 2 }),
    row({ turn_id: "c2", kit_label: "Cart 2" }),
    row({ turn_id: "r1", kit_label: "Tumbller 1", letter: "B", seats_taken: 5, ...robot }),
  ];
  const t = buildSlot(base, now, null);

  it("frees your seats in your own group so you can stay in it", () => {
    const shared = buildSlot([{ ...base[0], seats_taken: 4 }, base[1], base[2]], now, null);
    const after = withoutBooking(shared, "c1", 2);
    expect(after.groups[0]).toMatchObject({ letter: "A", short: "cart", taken: 2, free: 3 });
  });
  it("empties your group when you are the only ones in it, so it can switch hardware", () => {
    const after = withoutBooking(t, "c1", 2);
    expect(after.groups[0]).toMatchObject({ letter: "A", turnId: null, short: null, free: 5 });
    expect(after.hardware.find((h) => h.short === "cart")!.unitsFree).toBe(2);
    expect(after.taken).toBe(5);
  });
  it("changes nothing for a booking that isn't at this time", () => {
    expect(withoutBooking(t, "other", 1)).toBe(t);
  });
});

describe("pickDefaultGroup & fragmentedSeatsInfo", () => {
  it("packs solo/pair bookings into the most-filled open group, and gives 3+ teams an empty bench", () => {
    const slot = buildSlot(
      [
        row({ turn_id: "c1", kit_label: "Cart 1", letter: "A", seats_taken: 1 }),
        row({ turn_id: "c2", kit_label: "Cart 2", letter: "B", seats_taken: 4 }),
        row({ turn_id: "c3", kit_label: "Cart 3" }),
      ],
      now,
      null,
    );
    const cart = slot.hardware.find((h) => h.groupId === "cart")!;
    // 1 person → joins B (4/5, fewest free seats) instead of opening empty C.
    expect(pickDefaultGroup(slot.groups, cart, 1)?.letter).toBe("B");
    // 2 people → doesn't fit in B (1 free), so joins A (4 free) instead of opening empty C.
    expect(pickDefaultGroup(slot.groups, cart, 2)?.letter).toBe("A");
    // 3+ people → prefers empty bench C so the team stays together.
    expect(pickDefaultGroup(slot.groups, cart, 3)?.letter).toBe("C");
    expect(pickDefaultGroup(slot.groups, cart, 5)?.letter).toBe("C");
    // Explicit user choice is always respected when valid (soft automation).
    expect(pickDefaultGroup(slot.groups, cart, 1, "C")?.letter).toBe("C");
  });

  it("detects fragmented seats when total free seats cover the team across multiple groups", () => {
    const slot = buildSlot(
      [
        row({ turn_id: "c1", kit_label: "Cart 1", letter: "H", seats_taken: 1 }),
        row({ turn_id: "c2", kit_label: "Cart 2", letter: "I", seats_taken: 3 }),
        row({ turn_id: "c3", kit_label: "Cart 3", letter: "J", seats_taken: 4 }),
      ],
      now,
      null,
    );
    const cart = slot.hardware.find((h) => h.groupId === "cart")!;
    // H(4 free) + I(2 free) + J(1 free) = 7 free, none has 5.
    expect(pickDefaultGroup(slot.groups, cart, 5)).toBeUndefined();
    expect(fragmentedSeatsInfo(slot.groups, cart, 5)).toEqual({ totalFree: 7, letters: ["H", "I", "J"] });
    // 4 people still fit in H → not fragmented.
    expect(pickDefaultGroup(slot.groups, cart, 4)?.letter).toBe("H");
    expect(fragmentedSeatsInfo(slot.groups, cart, 4)).toBeNull();
  });

  it("keeps other empty units bookable when a booked unit has legacy seats_taken > seats_total", () => {
    // Hardware switched from shared bench (5) to 1 team / unit (1) while Unit 1 still holds a 4-seat booking.
    const slot = buildSlot(
      [
        row({ turn_id: "c1", kit_label: "Cart 1", letter: "A", seats_total: 1, seats_taken: 4, booking_mode: "team_unit" }),
        row({ turn_id: "c2", kit_label: "Cart 2", seats_total: 1, seats_taken: 0, booking_mode: "team_unit" }),
        row({ turn_id: "c3", kit_label: "Cart 3", seats_total: 1, seats_taken: 0, booking_mode: "team_unit" }),
      ],
      now,
      null,
    );
    expect(slot.groups.map((g) => g.free)).toEqual([0, 1, 1]);
    expect(slot.free).toBe(2);
    // Explicit room limit still caps remaining free spots.
    const roomCapped = buildSlot(
      [
        row({ turn_id: "c1", kit_label: "Cart 1", letter: "A", seats_total: 1, seats_taken: 4, booking_mode: "team_unit" }),
        row({ turn_id: "c2", kit_label: "Cart 2", seats_total: 1, seats_taken: 0, booking_mode: "team_unit" }),
        row({ turn_id: "c3", kit_label: "Cart 3", seats_total: 1, seats_taken: 0, booking_mode: "team_unit" }),
      ],
      now,
      5,
    );
    expect(roomCapped.free).toBe(1);
    // Freeing part of an over-capacity unit never produces negative group free seats.
    const partial = withoutBooking(slot, "c1", 1);
    expect(partial.groups[0]!.free).toBe(0);
  });
});

describe("custom session types", () => {
  it("maps legacy official/optional cleanly and preserves custom labels", () => {
    expect(sessionKindLabel("official")).toBe("Official session");
    expect(sessionKindLabel("optional")).toBe("Optional slot");
    expect(sessionKindLabel("Workshop")).toBe("Workshop");
    expect(sessionKindLabel("   ")).toBe("");

    expect(sessionKindShortLabel("official")).toBe("Official");
    expect(sessionKindShortLabel("Official session")).toBe("Official");
    expect(sessionKindShortLabel("optional")).toBe("Optional");
    expect(sessionKindShortLabel("Exam prep")).toBe("Exam prep");
  });

  it("deduplicates saved and legacy types without duplicating official/Official session", () => {
    expect(normaliseSessionTypes(["Official session", "official", "Optional slot", "Workshop", "workshop", ""])).toEqual([
      "Official session",
      "Optional slot",
      "Workshop",
    ]);
  });

  it("assigns stable badge tones for legacy and custom types", () => {
    expect(sessionKindBadgeClass("official")).toContain("bg-accent-soft");
    expect(sessionKindBadgeClass("optional")).toContain("bg-warn-bg");
    const saved = ["Official session", "Optional slot", "Workshop", "Exam prep"];
    expect(sessionKindBadgeClass("Workshop", saved)).toContain("bg-good-bg");
    expect(sessionKindBadgeClass("Exam prep", saved)).toContain("bg-surface-muted");
  });
});

describe("multi-course shared sessions, quotas, and per-course hardware modes", () => {
  it("renders other-course benches as closed muted blocks without leaking hardware or seats", () => {
    const slot = buildSlot(
      [
        row({
          turn_id: "r1",
          kit_label: "Tumbller 1",
          letter: "A",
          seats_total: 5,
          seats_taken: 3,
          booking_mode: "seats",
          is_other_course: true,
          ...robot,
        }),
        row({
          turn_id: "r2",
          kit_label: "Tumbller 2",
          letter: null,
          seats_total: 1,
          seats_taken: 0,
          booking_mode: "solo",
          is_other_course: false,
          ...robot,
        }),
      ],
      now,
      null,
    );
    const bot = slot.hardware.find((h) => h.groupId === "robot")!;
    // Option 1A: adopts current course's booking_mode ("solo", 1 seat) even when Group A was booked in "seats" mode by another course.
    expect(bot.bookingMode).toBe("solo");
    expect(bot.seats).toBe(1);
    expect(bot.units).toBe(2);
    expect(bot.unitsFree).toBe(1);

    const groupA = slot.groups.find((g) => g.letter === "A")!;
    expect(groupA.otherCourse).toBe(true);
    expect(groupA.closed).toBe(true);
    expect(groupA.free).toBe(0);
    expect(groupA.hardware).toBeNull();
    expect(groupA.kit).toBeNull();

    const groupB = slot.groups.find((g) => g.letter === "B")!;
    expect(groupB.otherCourse).toBeUndefined();
    expect(groupB.free).toBe(1);
    expect(slot.free).toBe(1);
  });

  it("caps unitsFree by quota_remaining and exposes quotaCap & quotaReleaseAt (Option 4A)", () => {
    const releaseIso = "2026-12-08T10:00:00Z";
    const slot = buildSlot(
      [
        row({ turn_id: "r1", kit_label: "Tumbller 1", seats_total: 1, booking_mode: "solo", quota_remaining: 1, quota_cap: 3, quota_release_at: releaseIso, ...robot }),
        row({ turn_id: "r2", kit_label: "Tumbller 2", seats_total: 1, booking_mode: "solo", quota_remaining: 1, quota_cap: 3, quota_release_at: releaseIso, ...robot }),
        row({ turn_id: "r3", kit_label: "Tumbller 3", seats_total: 1, booking_mode: "solo", quota_remaining: 1, quota_cap: 3, quota_release_at: releaseIso, ...robot }),
      ],
      now,
      null,
    );
    const bot = slot.hardware.find((h) => h.groupId === "robot")!;
    expect(bot.units).toBe(3);
    expect(bot.unitsFree).toBe(1);
    expect(bot.quotaRemaining).toBe(1);
    expect(bot.quotaCap).toBe(3);
    expect(bot.quotaReleaseAt).toBe(releaseIso);
    expect(slot.free).toBe(1);
  });

  it("excludes physically_busy units from unitsFree and sets isSharedSession on grouped days", () => {
    const days = groupDays(
      [
        row({
          turn_id: "r1",
          kit_label: "Tumbller 1",
          seats_total: 1,
          booking_mode: "solo",
          physically_busy: true,
          is_shared_session: true,
          ...robot,
        }),
        row({
          turn_id: "r2",
          kit_label: "Tumbller 2",
          seats_total: 1,
          booking_mode: "solo",
          physically_busy: false,
          is_shared_session: true,
          ...robot,
        }),
      ],
      now,
    );
    expect(days).toHaveLength(1);
    expect(days[0]!.isSharedSession).toBe(true);
    const bot = days[0]!.slots[0]!.hardware[0]!;
    expect(bot.units).toBe(2);
    expect(bot.unitsFree).toBe(1);
    expect(days[0]!.free).toBe(1);
  });
});
