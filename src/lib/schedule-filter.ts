import type { ScheduleDay, TimeSlot } from "@/lib/schedule";
import { formatTime } from "@/lib/time";

export type TimeOfDay = "am" | "pm";

export type ScheduleFilters = {
  hw: string[];
  free: boolean;
  seats: number | null;
  dow: number[]; // ISO weekday: 1 = Mon .. 7 = Sun
  kind: string[];
  tod: TimeOfDay | null;
  room: string[];
  mine: boolean;
};

export type FilterOptions = {
  hardware: { id: string; name: string; labs: string | null }[];
  weekdays: number[];
  kinds: string[];
  rooms: string[];
  hasAm: boolean;
  hasPm: boolean;
  maxSeats: number;
};

export const EMPTY_FILTERS: ScheduleFilters = {
  hw: [],
  free: false,
  seats: null,
  dow: [],
  kind: [],
  tod: null,
  room: [],
  mine: false,
};

export const WEEKDAY_LABELS: Record<number, string> = {
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
  7: "Sun",
};

function splitList(raw: string | string[] | undefined): string[] {
  const str = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  return [...new Set(str.split(",").map((s) => s.trim()).filter(Boolean))];
}

/** Parses URL searchParams into validated ScheduleFilters. */
export function parseScheduleFilters(
  sp: Record<string, string | string[] | undefined>,
): ScheduleFilters {
  const hw = splitList(sp.hw);
  const free = sp.free === "1";
  const rawSeats = typeof sp.seats === "string" ? Number(sp.seats) : NaN;
  const seats = Number.isInteger(rawSeats) && rawSeats >= 1 && rawSeats <= 20 ? rawSeats : null;
  const dow = splitList(sp.dow)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
    .sort((a, b) => a - b);
  const kind = splitList(sp.kind);
  const tod: TimeOfDay | null = sp.tod === "am" || sp.tod === "pm" ? sp.tod : null;
  const room = splitList(sp.room);
  const mine = sp.mine === "1";
  return { hw, free, seats, dow, kind, tod, room, mine };
}

/** Counts individual active filter criteria for the toolbar badge. */
export function countActiveFilters(f: ScheduleFilters): number {
  return (
    f.hw.length +
    (f.free ? 1 : 0) +
    (f.seats !== null ? 1 : 0) +
    f.dow.length +
    f.kind.length +
    (f.tod ? 1 : 0) +
    f.room.length +
    (f.mine ? 1 : 0)
  );
}

/** Builds the schedule URL preserving active filters, move mode, and show-all state. */
export function buildScheduleFilterHref(
  base: string,
  f: ScheduleFilters,
  opts: { moveId?: string; all?: boolean } = {},
): string {
  const q = new URLSearchParams();
  if (opts.moveId) q.set("move", opts.moveId);
  if (opts.all) q.set("all", "1");
  if (f.hw.length > 0) q.set("hw", f.hw.join(","));
  if (f.free) q.set("free", "1");
  if (f.seats !== null) q.set("seats", String(f.seats));
  if (f.dow.length > 0) q.set("dow", f.dow.join(","));
  if (f.kind.length > 0) q.set("kind", f.kind.join(","));
  if (f.tod) q.set("tod", f.tod);
  if (f.room.length > 0) q.set("room", f.room.join(","));
  if (f.mine) q.set("mine", "1");
  const qs = q.toString();
  return qs ? `${base}?${qs}` : base;
}

/** Converts a YYYY-MM-DD calendar date to ISO weekday 1 (Mon) .. 7 (Sun). */
export function isoWeekday(day: string): number {
  const d = new Date(`${day}T12:00:00Z`);
  const u = d.getUTCDay();
  return u === 0 ? 7 : u;
}

/** Hour (0..23) in the lab's timezone (defaults to Europe/Berlin) for a slot start ISO timestamp. */
export function slotBerlinHour(startsAt: string, tz?: string | null): number {
  const [h] = formatTime(startsAt, tz).split(":").map(Number);
  return Number.isFinite(h) ? h : 0;
}

/** Extracts all available filter facets from the upcoming schedule days. */
export function extractFilterOptions(days: ScheduleDay[], tz?: string | null): FilterOptions {
  const hwMap = new Map<string, { id: string; name: string; labs: string | null; sort: number }>();
  const weekdaySet = new Set<number>();
  const kindSet = new Set<string>();
  const roomSet = new Set<string>();
  let hasAm = false;
  let hasPm = false;
  let maxSeats = 5;

  for (const d of days) {
    weekdaySet.add(isoWeekday(d.day));
    if (d.kind) kindSet.add(d.kind);
    if (d.room) roomSet.add(d.room);
    for (const s of d.slots) {
      const hr = slotBerlinHour(s.at, tz);
      if (hr < 12) hasAm = true;
      else hasPm = true;
      for (const h of s.hardware) {
        if (h.units > 0 && !hwMap.has(h.groupId)) {
          hwMap.set(h.groupId, { id: h.groupId, name: h.name, labs: h.labs, sort: h.sort });
        }
      }
      for (const g of s.groups) {
        if (g.total > maxSeats) maxSeats = g.total;
      }
    }
  }

  return {
    hardware: [...hwMap.values()]
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
      .map(({ id, name, labs }) => ({ id, name, labs })),
    weekdays: [...weekdaySet].sort((a, b) => a - b),
    kinds: [...kindSet],
    rooms: [...roomSet].sort((a, b) => a.localeCompare(b)),
    hasAm,
    hasPm,
    maxSeats,
  };
}

/**
 * Filters ScheduleDay[] according to active ScheduleFilters.
 * When filtering by hardware, preserves both benches already using that hardware
 * AND up to `unitsFree` empty benches that can still start it, while respecting room caps.
 */
export function filterScheduleDays(
  days: ScheduleDay[],
  f: ScheduleFilters,
  mineTurnIds?: Set<string>,
  tz?: string | null,
): ScheduleDay[] {
  if (countActiveFilters(f) === 0) return days;

  const hwSet = new Set(f.hw);
  const dowSet = new Set(f.dow);
  const kindSet = new Set(f.kind);
  const roomSet = new Set(f.room);

  const out: ScheduleDay[] = [];

  for (const d of days) {
    if (dowSet.size > 0 && !dowSet.has(isoWeekday(d.day))) continue;
    if (kindSet.size > 0 && !kindSet.has(d.kind)) continue;
    if (roomSet.size > 0 && (!d.room || !roomSet.has(d.room))) continue;

    const filteredSlots: TimeSlot[] = [];

    for (const slot of d.slots) {
      if (f.tod) {
        const hr = slotBerlinHour(slot.at, tz);
        if (f.tod === "am" && hr >= 12) continue;
        if (f.tod === "pm" && hr < 12) continue;
      }

      if (f.mine) {
        const hasMine = slot.groups.some((g) => Boolean(g.turnId && mineTurnIds?.has(g.turnId)));
        if (!hasMine) continue;
      }

      let nextSlot = slot;

      if (hwSet.size > 0) {
        const matchingHw = slot.hardware.filter((h) => hwSet.has(h.groupId));
        if (matchingHw.length === 0) continue;

        let emptyQuota = matchingHw.reduce((sum, h) => sum + h.unitsFree, 0);
        const groups = slot.groups.filter((g) => {
          if (g.hardwareId) return hwSet.has(g.hardwareId);
          if (g.free > 0 && emptyQuota > 0) {
            emptyQuota -= 1;
            return true;
          }
          return false;
        });

        if (groups.length === 0) continue;

        const roomRemaining = Math.max(slot.capacity - slot.taken, 0);
        const rawFree = groups.reduce((sum, g) => sum + g.free, 0);
        const free = Math.min(rawFree, roomRemaining);
        const taken = groups.reduce((sum, g) => sum + g.taken, 0);
        const capacity = Math.min(slot.capacity, taken + free);

        nextSlot = { ...slot, hardware: matchingHw, groups, free, taken, capacity };
      }

      if (f.free && nextSlot.free <= 0) continue;

      if (f.seats !== null) {
        const fitsRoom = nextSlot.free >= f.seats;
        const fitsBench = nextSlot.groups.some((g) => g.free >= f.seats!);
        if (!fitsRoom || !fitsBench) continue;
      }

      filteredSlots.push(nextSlot);
    }

    if (filteredSlots.length === 0) continue;

    out.push({
      ...d,
      slots: filteredSlots,
      free: filteredSlots.reduce((sum, t) => sum + (t.ended ? 0 : t.free), 0),
    });
  }

  return out;
}
