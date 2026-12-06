import { describe, expect, it } from "vitest";
import {
  buildDemoScheduleDays,
  createFreshDemoState,
  demoAddHardwareGroup,
  demoAddSession,
  demoBookTurn,
  demoCancelBooking,
  demoMoveBooking,
  demoSetUnitCount,
  demoSimulateTeammateClaim,
  demoToggleKitAvailable,
  demoToggleSessionCancelled,
  demoToggleWaitlist,
  demoUpdateSettings,
  demoUpdateSeats,
} from "@/lib/demo-sandbox";

const FIXED_NOW = new Date("2026-12-06T10:00:00Z");

describe("browser-local demo sandbox", () => {
  it("creates an upcoming schedule with hardware, a visit option, and pre-seeded benches", () => {
    const state = createFreshDemoState(FIXED_NOW);
    const days = buildDemoScheduleDays(state, FIXED_NOW.getTime());
    expect(days.length).toBe(3);
    expect(days.every((d) => !d.past)).toBe(true);
    // Session 1 slot 1 has Group A full (5/5), Group B 3/5, Group C 2/5
    const s1Slot1 = days[0].slots[0];
    expect(s1Slot1.groups[0].taken).toBe(5);
    expect(s1Slot1.groups[1].taken).toBe(3);
    expect(s1Slot1.groups[2].taken).toBe(2);
    // Session 2 slot 2 hits the 20-person room limit so visitors can test the waitlist
    expect(days[1].slots[1].free).toBe(0);
  });

  it("enforces booking cap, overlap prevention, and room limits", () => {
    const base = createFreshDemoState(FIXED_NOW);
    const days = buildDemoScheduleDays(base, FIXED_NOW.getTime());
    const slot1 = days[0].slots[0];
    const slot2 = days[0].slots[1];
    const slot3 = days[0].slots[2];

    // Book 2 seats into open Group B (already 3/5 on hw-robot)
    const b1 = demoBookTurn(base, {
      sessionId: slot1.sessionId,
      slotAt: slot1.at,
      hardwareId: "hw-robot",
      letter: "B",
      seats: 2,
    }, FIXED_NOW.getTime());
    expect(b1.ok).toBe(true);
    if (!b1.ok) return;

    // Overlapping time is rejected
    const overlap = demoBookTurn(b1.state, {
      sessionId: slot1.sessionId,
      slotAt: slot1.at,
      hardwareId: "hw-visit",
      letter: "D",
      seats: 1,
    }, FIXED_NOW.getTime());
    expect(overlap.ok).toBe(false);

    // Second booking in next slot succeeds (maxUpcomingBookings = 2)
    const b2 = demoBookTurn(b1.state, {
      sessionId: slot2.sessionId,
      slotAt: slot2.at,
      hardwareId: "hw-cart",
      letter: "H",
      seats: 3,
    }, FIXED_NOW.getTime());
    expect(b2.ok).toBe(true);
    if (!b2.ok) return;

    // Third booking hits maxUpcomingBookings = 2
    const b3 = demoBookTurn(b2.state, {
      sessionId: slot3.sessionId,
      slotAt: slot3.at,
      hardwareId: "hw-visit",
      letter: "M",
      seats: 1,
    }, FIXED_NOW.getTime());
    expect(b3.ok).toBe(false);

    // Full room-limited slot rejects booking
    const fullSlot = days[1].slots[1];
    const fullRes = demoBookTurn(base, {
      sessionId: fullSlot.sessionId,
      slotAt: fullSlot.at,
      hardwareId: "hw-cart",
      letter: "K",
      seats: 1,
    }, FIXED_NOW.getTime());
    expect(fullRes.ok).toBe(false);
  });

  it("supports resizing, simulating teammate claim, atomic move, cancel, and waitlist", () => {
    const base = createFreshDemoState(FIXED_NOW);
    const days = buildDemoScheduleDays(base, FIXED_NOW.getTime());
    const slot1 = days[0].slots[0];
    const slot2 = days[0].slots[1];

    const booked = demoBookTurn(base, {
      sessionId: slot1.sessionId,
      slotAt: slot1.at,
      hardwareId: "hw-robot",
      letter: "D",
      seats: 3,
    }, FIXED_NOW.getTime());
    expect(booked.ok).toBe(true);
    if (!booked.ok || !booked.data) return;

    // Resize 3 -> 4
    const resized = demoUpdateSeats(booked.state, booked.data.id, 4);
    expect(resized.ok).toBe(true);
    if (!resized.ok) return;
    expect(resized.state.bookings.find((b) => b.id === booked.data!.id)?.seats).toBe(4);

    // Simulate teammate claim: 4 -> 3 + 1 teammate booking
    const claimed = demoSimulateTeammateClaim(resized.state, booked.data.id);
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;
    expect(claimed.state.bookings.find((b) => b.id === booked.data!.id)?.seats).toBe(3);
    expect(claimed.state.bookings.some((b) => b.ownerLabel === "teammate@example.edu")).toBe(true);

    // Atomic move to slot 2
    const moved = demoMoveBooking(claimed.state, booked.data.id, {
      sessionId: slot2.sessionId,
      slotAt: slot2.at,
      hardwareId: "hw-cart",
      letter: "H",
    }, FIXED_NOW.getTime());
    expect(moved.ok).toBe(true);
    if (!moved.ok || !moved.data) return;
    expect(moved.data.letter).toBe("H");
    expect(moved.data.seats).toBe(3);

    // Cancel
    const cancelled = demoCancelBooking(moved.state, moved.data.id);
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.state.bookings.some((b) => b.id === moved.data!.id)).toBe(false);

    // Waitlist toggle
    const w1 = demoToggleWaitlist(cancelled.state, days[1].sessionId, "hw-robot");
    expect(w1.ok).toBe(true);
    if (!w1.ok) return;
    expect(w1.state.waitlist.length).toBe(1);
    const w2 = demoToggleWaitlist(w1.state, days[1].sessionId, "hw-robot");
    expect(w2.ok).toBe(true);
    if (!w2.ok) return;
    expect(w2.state.waitlist.length).toBe(0);
  });

  it("supports admin hardware, session, and settings management", () => {
    const base = createFreshDemoState(FIXED_NOW);

    // Taking Robot 1 out of service cancels its bookings
    const off = demoToggleKitAvailable(base, "hw-robot", "kit-robot-1");
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(off.state.bookings.some((b) => b.kitId === "kit-robot-1")).toBe(false);

    // Increasing unit count adds kits
    const scaled = demoSetUnitCount(off.state, "hw-visit", 3);
    expect(scaled.ok).toBe(true);
    if (!scaled.ok) return;
    expect(scaled.state.hardware.find((h) => h.id === "hw-visit")?.kits.filter((k) => k.available).length).toBe(3);

    // Adding a hardware type
    const addedHw = demoAddHardwareGroup(scaled.state, {
      name: "Oscilloscope bench",
      labs: "Lab 6",
      units: 2,
      note: "Calibrate probe",
    });
    expect(addedHw.ok).toBe(true);
    if (!addedHw.ok) return;
    expect(addedHw.state.hardware.length).toBe(4);

    // Adding & cancelling a session
    const addedSess = demoAddSession(addedHw.state, {
      day: "2026-12-20",
      startTime: "10:00",
      endTime: "12:00",
      kind: "optional",
      room: "Lab C1.02",
      title: "Guided visit",
      contact: "Dr. Rivera",
      note: "",
      maxPeople: 12,
      turnMinutes: 60,
    });
    expect(addedSess.ok).toBe(true);
    if (!addedSess.ok) return;
    expect(addedSess.state.sessions.length).toBe(4);

    const sessCancelled = demoToggleSessionCancelled(addedSess.state, "sess-1");
    expect(sessCancelled.ok).toBe(true);
    if (!sessCancelled.ok) return;
    expect(sessCancelled.state.bookings.some((b) => b.sessionId === "sess-1")).toBe(false);

    // Pausing lab blocks new bookings
    const paused = demoUpdateSettings(sessCancelled.state, { status: "closed" });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    const days = buildDemoScheduleDays(paused.state, FIXED_NOW.getTime());
    const blocked = demoBookTurn(paused.state, {
      sessionId: days[0].sessionId,
      slotAt: days[0].slots[0].at,
      hardwareId: "hw-visit",
      letter: "C",
      seats: 1,
    }, FIXED_NOW.getTime());
    expect(blocked.ok).toBe(false);
  });
});
