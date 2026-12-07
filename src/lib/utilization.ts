import type { ScheduleDay } from "@/lib/schedule";
import { formatRange } from "@/lib/time";

export type HardwareUtilization = {
  hardware: string;
  turnsBooked: number;
  turnsOffered: number;
  seatsBooked: number;
  seatsCapacity: number;
  fillRatePct: number;
};

export type TimeWindowUtilization = {
  timeWindow: string;
  slotCount: number;
  seatsBooked: number;
  seatsCapacity: number;
  fillRatePct: number;
};

export type UtilizationSummary = {
  totalSessions: number;
  totalSlots: number;
  fullSlots: number;
  seatsBooked: number;
  seatsCapacity: number;
  fillRatePct: number;
  byHardware: HardwareUtilization[];
  byTimeWindow: TimeWindowUtilization[];
};

export type AnonymousTurnInput = {
  sessionId: string;
  startsAt: string;
  endsAt: string;
  hardware: string;
  kitAvailable: boolean;
  seatsTaken: number;
  /** Optional room cap for the session (caps total slot capacity when lower than total bench seats). */
  sessionMaxPeople?: number | null;
  /** Students one group of this hardware holds; falls back to the `seatsPerTurn` argument. */
  capacity?: number;
};

function pct(booked: number, capacity: number): number {
  if (capacity <= 0) return 0;
  return Math.min(100, Math.round((booked / capacity) * 100));
}

function finalizeSummary(
  sessionIds: Set<string>,
  totalSlots: number,
  fullSlots: number,
  seatsBooked: number,
  seatsCapacity: number,
  hwMap: Map<string, { turnsBooked: number; turnsOffered: number; seatsBooked: number; seatsCapacity: number }>,
  twMap: Map<string, { slotCount: number; seatsBooked: number; seatsCapacity: number }>,
): UtilizationSummary {
  const byHardware: HardwareUtilization[] = [...hwMap.entries()]
    .map(([hardware, v]) => ({
      hardware,
      turnsBooked: v.turnsBooked,
      turnsOffered: v.turnsOffered,
      seatsBooked: v.seatsBooked,
      seatsCapacity: v.seatsCapacity,
      fillRatePct: pct(v.seatsBooked, v.seatsCapacity),
    }))
    .sort((a, b) => b.seatsBooked - a.seatsBooked || b.fillRatePct - a.fillRatePct || a.hardware.localeCompare(b.hardware));

  const byTimeWindow: TimeWindowUtilization[] = [...twMap.entries()]
    .map(([timeWindow, v]) => ({
      timeWindow,
      slotCount: v.slotCount,
      seatsBooked: v.seatsBooked,
      seatsCapacity: v.seatsCapacity,
      fillRatePct: pct(v.seatsBooked, v.seatsCapacity),
    }))
    .sort((a, b) => b.fillRatePct - a.fillRatePct || b.seatsBooked - a.seatsBooked || a.timeWindow.localeCompare(b.timeWindow));

  return {
    totalSessions: sessionIds.size,
    totalSlots,
    fullSlots,
    seatsBooked,
    seatsCapacity,
    fillRatePct: pct(seatsBooked, seatsCapacity),
    byHardware,
    byTimeWindow,
  };
}

/**
 * Pure, zero-PII utilization summary computed from anonymous `ScheduleDay[]` rows.
 * Never accepts or outputs student emails, names, IDs, or individual booking records.
 */
export function summarizeUtilizationFromSchedule(
  days: readonly ScheduleDay[],
  tz?: string | null,
): UtilizationSummary {
  const sessionIds = new Set<string>();
  let totalSlots = 0;
  let fullSlots = 0;
  let seatsBooked = 0;
  let seatsCapacity = 0;

  const hwMap = new Map<string, { turnsBooked: number; turnsOffered: number; seatsBooked: number; seatsCapacity: number }>();
  const twMap = new Map<string, { slotCount: number; seatsBooked: number; seatsCapacity: number }>();

  for (const d of days) {
    sessionIds.add(d.sessionId);
    for (const slot of d.slots) {
      totalSlots += 1;
      seatsBooked += slot.taken;
      seatsCapacity += slot.capacity;
      if (slot.capacity > 0 && slot.free === 0) fullSlots += 1;

      const tw = formatRange(slot.at, slot.end, tz);
      const curTw = twMap.get(tw) ?? { slotCount: 0, seatsBooked: 0, seatsCapacity: 0 };
      curTw.slotCount += 1;
      curTw.seatsBooked += slot.taken;
      curTw.seatsCapacity += slot.capacity;
      twMap.set(tw, curTw);

      const seatsPerGroup = slot.groups[0]?.total ?? 0;

      if (slot.hardware.length > 0) {
        for (const h of slot.hardware) {
          if (h.units <= 0) continue;
          const entry = hwMap.get(h.name) ?? { turnsBooked: 0, turnsOffered: 0, seatsBooked: 0, seatsCapacity: 0 };
          entry.turnsOffered += h.units;
          entry.seatsCapacity += h.units * seatsPerGroup;
          hwMap.set(h.name, entry);
        }
      }

      for (const g of slot.groups) {
        if (!g.turnId || !g.hardware || g.taken <= 0) continue;
        const entry = hwMap.get(g.hardware) ?? { turnsBooked: 0, turnsOffered: 0, seatsBooked: 0, seatsCapacity: 0 };
        entry.turnsBooked += 1;
        entry.seatsBooked += g.taken;
        if (slot.hardware.length === 0) {
          entry.turnsOffered += 1;
          entry.seatsCapacity += g.total;
        }
        hwMap.set(g.hardware, entry);
      }
    }
  }

  return finalizeSummary(sessionIds, totalSlots, fullSlots, seatsBooked, seatsCapacity, hwMap, twMap);
}

/**
 * Pure, zero-PII utilization summary computed from anonymous turn aggregates (used on Admin → Bookings).
 */
export function summarizeUtilizationFromTurns(
  turns: readonly AnonymousTurnInput[],
  seatsPerTurn: number,
  tz?: string | null,
): UtilizationSummary {
  const sessionIds = new Set<string>();
  const hwMap = new Map<string, { turnsBooked: number; turnsOffered: number; seatsBooked: number; seatsCapacity: number }>();
  const twMap = new Map<string, { slotCount: number; seatsBooked: number; seatsCapacity: number }>();

  type SlotAcc = {
    startsAt: string;
    endsAt: string;
    sessionMaxPeople: number | null;
    inServiceUnits: number;
    /** Sum of the group sizes of the units in service. */
    seatsOffered: number;
    seatsTaken: number;
  };
  const slotMap = new Map<string, SlotAcc>();

  for (const t of turns) {
    sessionIds.add(t.sessionId);
    const slotKey = `${t.sessionId}|${t.startsAt}`;
    const slot = slotMap.get(slotKey) ?? {
      startsAt: t.startsAt,
      endsAt: t.endsAt,
      sessionMaxPeople: t.sessionMaxPeople ?? null,
      inServiceUnits: 0,
      seatsOffered: 0,
      seatsTaken: 0,
    };
    const groupSize = t.capacity ?? seatsPerTurn;
    if (t.kitAvailable) {
      slot.inServiceUnits += 1;
      slot.seatsOffered += groupSize;
    }
    slot.seatsTaken += t.seatsTaken;
    slotMap.set(slotKey, slot);

    if (t.kitAvailable || t.seatsTaken > 0) {
      const hwName = t.hardware || "Hardware";
      const entry = hwMap.get(hwName) ?? { turnsBooked: 0, turnsOffered: 0, seatsBooked: 0, seatsCapacity: 0 };
      if (t.kitAvailable) {
        entry.turnsOffered += 1;
        entry.seatsCapacity += groupSize;
      }
      if (t.seatsTaken > 0) {
        entry.turnsBooked += 1;
        entry.seatsBooked += t.seatsTaken;
      }
      hwMap.set(hwName, entry);
    }
  }

  let totalSlots = 0;
  let fullSlots = 0;
  let seatsBooked = 0;
  let seatsCapacity = 0;

  for (const slot of slotMap.values()) {
    const rawCap = slot.seatsOffered;
    const cap = slot.sessionMaxPeople !== null ? Math.min(slot.sessionMaxPeople, rawCap) : rawCap;
    totalSlots += 1;
    seatsBooked += slot.seatsTaken;
    seatsCapacity += cap;
    if (cap > 0 && slot.seatsTaken >= cap) fullSlots += 1;

    const tw = formatRange(slot.startsAt, slot.endsAt, tz);
    const curTw = twMap.get(tw) ?? { slotCount: 0, seatsBooked: 0, seatsCapacity: 0 };
    curTw.slotCount += 1;
    curTw.seatsBooked += slot.seatsTaken;
    curTw.seatsCapacity += cap;
    twMap.set(tw, curTw);
  }

  return finalizeSummary(sessionIds, totalSlots, fullSlots, seatsBooked, seatsCapacity, hwMap, twMap);
}
