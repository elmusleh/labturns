import type { ScheduleDay, TimeSlot } from "@/lib/schedule";
import { formatRange, formatShortDay } from "@/lib/time";

export const WAITLIST_COOLDOWN_MS = 10 * 60_000;

export type WaitlistRowLike = {
  id: string;
  user_id: string;
  lab_group_id: string | null;
  session_id: string | null;
  slot_starts_at: string | null;
  min_seats: number;
  notified_at: string | null;
};

export type WaitlistMatchContext = {
  hardwareId: string;
  sessionId: string;
  slotStartsAt: string | null;
  /** Maximum seats currently bookable on a single bench for this hardware at this slot/session. */
  availableSeats: number;
  /** Never email the user who triggered the cancellation/move. */
  excludeUserId?: string | null;
  /** True when triggered by a brand-new session being added (only notifies "new sessions" subscribers). */
  onlyNewSessions?: boolean;
  nowMs?: number;
  cooldownMs?: number;
};

/**
 * Maximum seats a user/team can book on a single bench for `hardwareId` at `slot`,
 * respecting room capacity (`slot.capacity - slot.taken`), closed groups, and free units.
 */
export function maxFreeSeatsForHardware(slot: TimeSlot, hardwareId: string): number {
  if (slot.ended) return 0;
  const hw = slot.hardware.find((h) => h.groupId === hardwareId);
  if (!hw || hw.units <= 0) return 0;
  const roomFree = Math.max(0, slot.capacity - slot.taken);
  if (roomFree === 0) return 0;

  let best = 0;
  for (const g of slot.groups) {
    if (g.turnId) {
      if (g.hardwareId === hardwareId && !g.closed && g.free > 0) {
        best = Math.max(best, Math.min(g.free, roomFree));
      }
    } else if (hw.unitsFree > 0 && g.free > 0) {
      best = Math.max(best, Math.min(g.free, roomFree));
    }
  }
  return best;
}

/** Filters waitlist entries that genuinely match a freed slot or newly added capacity. */
export function filterEligibleWaitlist<T extends WaitlistRowLike>(
  entries: readonly T[],
  ctx: WaitlistMatchContext,
): T[] {
  if (ctx.availableSeats <= 0) return [];
  const nowMs = ctx.nowMs ?? Date.now();
  const cutoff = nowMs - (ctx.cooldownMs ?? WAITLIST_COOLDOWN_MS);
  const targetSlotMs = ctx.slotStartsAt ? Date.parse(ctx.slotStartsAt) : null;

  return entries.filter((e) => {
    if (e.lab_group_id !== ctx.hardwareId) return false;
    if (ctx.excludeUserId && e.user_id === ctx.excludeUserId) return false;
    if (e.notified_at && Date.parse(e.notified_at) >= cutoff) return false;
    const need = Math.max(1, e.min_seats || 1);
    if (ctx.availableSeats < need) return false;

    if (ctx.onlyNewSessions) {
      return e.session_id === null && e.slot_starts_at === null;
    }

    // "Any upcoming / new session" subscriber
    if (e.session_id === null) return true;
    if (e.session_id !== ctx.sessionId) return false;

    // Whole-session subscriber
    if (e.slot_starts_at === null) return true;

    // Exact time-slot subscriber
    if (targetSlotMs === null) return false;
    return Date.parse(e.slot_starts_at) === targetSlotMs;
  });
}

export type NotifySlotOption = {
  sessionId: string;
  day: string;
  dayLabel: string;
  slotAt: string;
  slotEnd: string;
  timeLabel: string;
  /** Max bookable seats on one bench per hardwareId. Hardware this slot doesn't offer has no key. */
  freeByHardware: Record<string, number>;
  /** Total free places in the slot across all hardware. */
  totalFree: number;
};

export type NotifySessionOption = {
  id: string;
  day: string;
  label: string;
  /** Max bookable seats on one bench across any slot of this session, per hardwareId. Hardware the session doesn't offer has no key. */
  maxFreeByHardware: Record<string, number>;
  slots: NotifySlotOption[];
};

/**
 * Summarizes upcoming schedule availability for the precision Notify Me modal:
 * per-session and per-slot seat availability by hardware, plus whether any slot is full.
 */
export function buildNotifyCatalog(
  upcomingDays: readonly ScheduleDay[],
  hardwareIds: readonly string[],
  tz?: string | null,
): { sessions: NotifySessionOption[]; hasAnyFullSlot: boolean } {
  let hasAnyFullSlot = false;
  const sessions: NotifySessionOption[] = [];

  for (const d of upcomingDays) {
    const activeSlots = d.slots.filter((s) => !s.ended);
    if (activeSlots.length === 0) continue;

    const maxFreeByHardware: Record<string, number> = {};

    const slots: NotifySlotOption[] = activeSlots.map((s) => {
      const freeByHardware: Record<string, number> = {};
      for (const hid of hardwareIds) {
        // Skip hardware this session doesn't include (per-session hardware selection), so it never looks "full".
        if (!isOfferedInSlot(s, hid)) continue;
        const free = maxFreeSeatsForHardware(s, hid);
        freeByHardware[hid] = free;
        if (!(hid in maxFreeByHardware) || free > maxFreeByHardware[hid]) maxFreeByHardware[hid] = free;
        if (free === 0) hasAnyFullSlot = true;
      }
      if (s.free === 0) hasAnyFullSlot = true;
      return {
        sessionId: d.sessionId,
        day: d.day,
        dayLabel: formatShortDay(d.first, tz),
        slotAt: s.at,
        slotEnd: s.end,
        timeLabel: formatRange(s.at, s.end, tz),
        freeByHardware,
        totalFree: s.free,
      };
    });

    sessions.push({
      id: d.sessionId,
      day: d.day,
      label: `${formatShortDay(d.first, tz)} · ${formatRange(d.sessionStart, d.sessionEnd, tz)}`,
      maxFreeByHardware,
      slots,
    });
  }

  return { sessions, hasAnyFullSlot };
}

/** True when `slot` has at least one unit of `hardwareId` (false for hardware a session excludes). */
export function isOfferedInSlot(slot: TimeSlot, hardwareId: string): boolean {
  return slot.hardware.some((h) => h.groupId === hardwareId && h.units > 0);
}

/** Hardware IDs offered in at least one remaining slot of this session. */
export function offeredHardwareIds(session: NotifySessionOption): string[] {
  return Object.keys(session.maxFreeByHardware);
}

export type NotifyScopeStatus =
  /** "New sessions or extra hardware added": always allowed. */
  | { kind: "future" }
  /** The session (or slot) doesn't offer this hardware. */
  | { kind: "not_offered" }
  /** Enough seats are already free: book instead of creating an alert. `slot` is the first open slot. */
  | { kind: "open"; free: number; slot: NotifySlotOption }
  /** Nothing in scope has enough free seats: an alert is useful. */
  | { kind: "full" };

/**
 * Decides whether a Notify me request makes sense for a session (or one slot of it):
 * alerts are only useful when no slot in scope has `minSeats` free on one bench for the hardware.
 */
export function notifyScopeStatus(
  session: NotifySessionOption | null,
  slotAt: string,
  hardwareId: string,
  minSeats: number,
): NotifyScopeStatus {
  if (!session) return { kind: "future" };
  const need = Math.max(1, minSeats);
  const inScope = slotAt ? session.slots.filter((sl) => sl.slotAt === slotAt) : session.slots;
  const offered = inScope.filter((sl) => hardwareId in sl.freeByHardware);
  if (offered.length === 0) return { kind: "not_offered" };
  const open = offered.find((sl) => (sl.freeByHardware[hardwareId] ?? 0) >= need);
  if (open) return { kind: "open", free: open.freeByHardware[hardwareId] ?? 0, slot: open };
  return { kind: "full" };
}
