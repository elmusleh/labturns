import { berlinDay } from "@/lib/time";

export type BookingMode = "solo" | "team_unit" | "seats";

/** One row of `public_schedule()`: one unit's turn with seat counts, no names. */
export type ScheduleRow = {
  turn_id: string;
  session_id: string;
  session_kind: string;
  session_room: string | null;
  session_note: string | null;
  session_contact?: string | null;
  session_title?: string | null;
  session_max_people: number | null;
  session_starts_at: string;
  session_ends_at: string;
  lab_group_id: string;
  lab_group: string;
  lab_group_sort: number;
  kit_label: string;
  kit_available: boolean;
  starts_at: string;
  ends_at: string;
  seats_total: number;
  seats_taken: number;
  closed: boolean;
  /** Group letter while the unit has bookings; null when free. */
  letter: string | null;
  /** solo = 1 person/unit; team_unit = 1 team/unit; seats = shared open bench. */
  booking_mode?: BookingMode;
  /** Max team members (including primary booker) when booking_mode === "team_unit". */
  max_team_size?: number;
  /** True when this booked bench belongs to another course sharing the session (Option 3C: render muted without PII). */
  is_other_course?: boolean;
  /** True when this physical kit is booked in a different overlapping session in the same lab. */
  physically_busy?: boolean;
  /** Remaining units allowed by session/course hardware quota in this slot (null = dynamic shared pool / no quota). */
  quota_remaining?: number | null;
  /** Configured unit cap for this course/session in this slot (null = no cap). */
  quota_cap?: number | null;
  /** Optional ISO timestamp when unclaimed per-course quota auto-releases to all courses (Option 4A). */
  quota_release_at?: string | null;
  /** True when this session is shared across 2+ courses in a multi-course lab. */
  is_shared_session?: boolean;
};

/** One hardware type at one time. */
export type HardwareAtTime = {
  groupId: string;
  name: string;
  /** Short word for captions, e.g. "cart", "robot". */
  short: string;
  labs: string | null;
  sort: number;
  /** Units in service. */
  units: number;
  /** Units nobody has booked yet (and within any course/session quota): each can start a new group. */
  unitsFree: number;
  /** Students one group of this hardware holds (1 for solo / team_unit). */
  seats: number;
  /** Booking mode for this hardware type. */
  bookingMode?: BookingMode;
  /** Max team size when bookingMode === "team_unit". */
  maxTeamSize?: number;
  /** Remaining quota units if a course/session cap applies. */
  quotaRemaining?: number | null;
  /** Configured quota cap if one applies. */
  quotaCap?: number | null;
  /** ISO timestamp when unclaimed quota releases to all courses (if configured). */
  quotaReleaseAt?: string | null;
};

/**
 * One group (A, B, C…) at one time, up to `total` people on one unit. A group has no
 * hardware until its first booking; from then on it keeps that hardware until empty.
 */
export type Group = {
  letter: string;
  /** The unit's turn once the group is booked; null for an empty group. */
  turnId: string | null;
  hardwareId: string | null;
  hardware: string | null;
  short: string | null;
  kit: string | null;
  total: number;
  taken: number;
  closed: boolean;
  /** Seats someone can book in this group now. */
  free: number;
  /** True when this bench is currently in use by another course sharing the session (Option 3C). */
  otherCourse?: boolean;
};

export type TimeSlot = {
  sessionId: string;
  at: string;
  end: string;
  /** Places at this time: all groups × seats (or the room limit if one is set). */
  capacity: number;
  taken: number;
  free: number;
  started: boolean;
  ended: boolean;
  hardware: HardwareAtTime[];
  groups: Group[];
};

export type ScheduleDay = {
  /** YYYY-MM-DD in Berlin time; also the anchor id suffix. */
  day: string;
  sessionId: string;
  first: string;
  last: string;
  sessionStart: string;
  sessionEnd: string;
  kind: string;
  room: string | null;
  title?: string | null;
  note: string | null;
  contact: string | null;
  maxPeople: number | null;
  past: boolean;
  /** Bookable places left in times that haven't ended. */
  free: number;
  /** True when this session is shared across multiple courses inside the physical lab. */
  isSharedSession?: boolean;
  slots: TimeSlot[];
};

/** "Pendulum cart · Labs 1–2" → name "Pendulum cart", labs "Labs 1–2". */
export function splitGroupName(full: string): { name: string; labs: string | null } {
  const i = full.indexOf(" · ");
  return i < 0 ? { name: full, labs: null } : { name: full.slice(0, i), labs: full.slice(i + 3) };
}

/** 0 → "A", 25 → "Z", 26 → "AA" (same as the database). */
export function unitLetter(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
}

/** Key for one time in a session. */
export const timeKey = (sessionId: string, at: string) => `${sessionId}|${new Date(at).toISOString()}`;

const shortWord = (name: string) => name.split(" ").pop()!.toLowerCase();

/** Size of an empty group: the largest hardware type that still has a free unit (else the largest overall). */
function emptyCapacity(hardware: HardwareAtTime[], rows: ScheduleRow[]): number {
  const withFree = hardware.filter((h) => h.unitsFree > 0).map((h) => h.seats);
  if (withFree.length) return Math.max(...withFree);
  return Math.max(1, ...rows.map((r) => r.seats_total));
}

/** Builds one time slot from the rows of all units at that time. */
export function buildSlot(rows: ScheduleRow[], nowMs: number, maxPeople: number | null, letterOffset = 0): TimeSlot {
  const first = rows[0];
  const started = new Date(first.starts_at).getTime() <= nowMs;
  const ended = new Date(first.ends_at).getTime() <= nowMs;
  const inService = rows.filter((r) => r.kit_available);

  const hardware = new Map<string, HardwareAtTime>();
  const quotaByGroup = new Map<string, { remaining: number; cap: number | null; releaseAt: string | null }>();
  for (const r of rows) {
    const { name, labs } = splitGroupName(r.lab_group);
    const mode: BookingMode = r.booking_mode ?? (r.seats_total === 1 ? "solo" : "seats");
    const h = hardware.get(r.lab_group_id) ?? {
      groupId: r.lab_group_id,
      name,
      short: shortWord(name),
      labs,
      sort: r.lab_group_sort,
      units: 0,
      unitsFree: 0,
      seats: r.seats_total,
      bookingMode: mode,
      maxTeamSize: r.max_team_size ?? 5,
      quotaRemaining: null,
      quotaCap: null,
      quotaReleaseAt: null,
    };
    // Prefer an unbooked/own-course row's seats & mode (Option 1A: another course's booked bench may use a different mode!).
    if (!r.is_other_course) {
      h.seats = r.seats_total;
      h.bookingMode = mode;
      h.maxTeamSize = r.max_team_size ?? 5;
    }
    if (r.kit_available) {
      h.units += 1;
      if (!r.letter && r.seats_taken === 0 && !r.physically_busy) h.unitsFree += 1;
    }
    if (r.quota_remaining !== undefined && r.quota_remaining !== null) {
      quotaByGroup.set(r.lab_group_id, {
        remaining: Math.max(0, r.quota_remaining),
        cap: r.quota_cap ?? null,
        releaseAt: r.quota_release_at ?? null,
      });
    }
    hardware.set(r.lab_group_id, h);
  }
  for (const [gid, q] of quotaByGroup) {
    const h = hardware.get(gid);
    if (h) {
      h.unitsFree = Math.min(h.unitsFree, q.remaining);
      h.quotaRemaining = q.remaining;
      h.quotaCap = q.cap;
      h.quotaReleaseAt = q.releaseAt;
    }
  }

  const booked = new Map(rows.filter((r) => r.letter).map((r) => [r.letter!, r]));
  const anyFreeUnit = [...hardware.values()].some((h) => h.unitsFree > 0);
  // An empty group has no hardware yet: it can hold as many as the largest hardware type with a free unit.
  const emptyGroupSize = emptyCapacity([...hardware.values()], rows);
  const baseLetters = Array.from({ length: inService.length }, (_, i) => unitLetter(letterOffset + i));
  // Keep any already-booked group visible even if unit counts changed later.
  const extraLetters = [...booked.keys()].filter((l) => !baseLetters.includes(l)).sort();
  const letters = [...baseLetters, ...extraLetters];

  const groups: Group[] = letters.map((letter) => {
    const r = booked.get(letter);
    if (!r) {
      return {
        letter, turnId: null, hardwareId: null, hardware: null, short: null, kit: null,
        total: emptyGroupSize, taken: 0, closed: false, free: ended || !anyFreeUnit ? 0 : emptyGroupSize,
      };
    }
    if (r.is_other_course) {
      return {
        letter, turnId: r.turn_id, hardwareId: r.lab_group_id, hardware: null, short: null, kit: null,
        total: 1, taken: 1, closed: true, free: 0, otherCourse: true,
      };
    }
    const { name } = splitGroupName(r.lab_group);
    return {
      letter, turnId: r.turn_id, hardwareId: r.lab_group_id, hardware: name, short: shortWord(name), kit: r.kit_label,
      total: r.seats_total, taken: r.seats_taken, closed: r.closed,
      free: ended || r.closed || !r.kit_available ? 0 : Math.max(r.seats_total - r.seats_taken, 0),
    };
  });

  // Empty groups can only start while free units remain: never offer more than that.
  let emptyLeft = [...hardware.values()].reduce((n, h) => n + h.unitsFree, 0);
  for (const g of groups) {
    if (g.turnId) continue;
    if (emptyLeft > 0 && g.free > 0) emptyLeft -= 1;
    else g.free = 0;
  }

  const taken = rows.reduce((n, r) => n + (r.is_other_course ? 0 : r.seats_taken), 0);
  // Capacity for this viewer = booked own-course groups + free units available to this course (after physical busy & quota caps).
  const freeUnitSeats = [...hardware.values()].reduce((n, h) => n + h.unitsFree * h.seats, 0);
  const seats =
    groups.filter((g) => g.turnId && !g.otherCourse).reduce((n, g) => n + Math.max(g.total, g.taken), 0) +
    freeUnitSeats;
  const capacity = maxPeople !== null ? Math.min(maxPeople, seats) : seats;
  const free = Math.min(groups.reduce((n, g) => n + g.free, 0), Math.max(capacity - taken, 0));
  return {
    sessionId: first.session_id, at: first.starts_at, end: first.ends_at, capacity, taken, free, started, ended,
    hardware: [...hardware.values()].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)),
    groups,
  };
}

/** Groups schedule rows into session days, each a list of time slots. */
export function groupDays(rows: ScheduleRow[], nowMs: number, tz?: string | null): ScheduleDay[] {
  const bySession = new Map<string, ScheduleRow[]>();
  for (const r of rows) bySession.set(r.session_id, [...(bySession.get(r.session_id) ?? []), r]);

  const days: ScheduleDay[] = [];
  for (const list of bySession.values()) {
    const s = list[0];
    const byTime = new Map<string, ScheduleRow[]>();
    for (const r of list) byTime.set(r.starts_at, [...(byTime.get(r.starts_at) ?? []), r]);
    const sortedTimes = [...byTime.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    let offset = 0;
    const slots: TimeSlot[] = [];
    for (const [, rs] of sortedTimes) {
      slots.push(buildSlot(rs, nowMs, s.session_max_people, offset));
      offset += rs.filter((r) => r.kit_available).length;
    }
    const last = slots.reduce((m, t) => (t.end > m ? t.end : m), slots[0].end);
    days.push({
      day: berlinDay(s.starts_at, tz), sessionId: s.session_id, first: slots[0].at, last,
      sessionStart: s.session_starts_at, sessionEnd: s.session_ends_at, kind: s.session_kind,
      room: s.session_room, title: s.session_title ?? null, note: s.session_note, contact: s.session_contact ?? null, maxPeople: s.session_max_people,
      past: new Date(last).getTime() <= nowMs,
      free: slots.reduce((n, t) => n + (t.ended ? 0 : t.free), 0),
      isSharedSession: Boolean(s.is_shared_session),
      slots,
    });
  }
  return days.sort((a, b) => a.day.localeCompare(b.day) || a.first.localeCompare(b.first));
}

/**
 * The same time as if one booking (`seats` people in the group on `turnId`) were freed,
 * which is what moving a booking does first. A group that becomes empty loses its
 * hardware, so the person can restart it with any hardware that has a free unit.
 */
export function withoutBooking(t: TimeSlot, turnId: string, seats: number): TimeSlot {
  const own = t.groups.find((g) => g.turnId === turnId);
  if (!own) return t;
  const taken = Math.max(own.taken - seats, 0);
  const emptied = taken === 0;
  const hardware = t.hardware.map((h) => (emptied && h.groupId === own.hardwareId ? { ...h, unitsFree: h.unitsFree + 1 } : h));
  const groups = t.groups.map((g) => {
    if (g.letter !== own.letter) return g;
    if (emptied) {
      const size = Math.max(g.total, ...hardware.filter((h) => h.unitsFree > 0).map((h) => h.seats));
      return { ...g, turnId: null, hardwareId: null, hardware: null, short: null, kit: null, total: size, taken: 0, closed: false, free: t.ended ? 0 : size };
    }
    return { ...g, taken, free: t.ended || g.closed ? 0 : Math.max(g.total - taken, 0) };
  });
  // An emptied group frees a unit, so other empty groups may open up again.
  const anyFree = hardware.some((h) => h.unitsFree > 0);
  const fixed = groups.map((g) => (!g.turnId && !t.ended && anyFree && g.free === 0 ? { ...g, free: g.total } : g));
  let emptyLeft = hardware.reduce((n, h) => n + h.unitsFree, 0);
  for (const g of fixed) {
    if (g.turnId) continue;
    if (emptyLeft > 0 && g.free > 0) emptyLeft -= 1;
    else g.free = 0;
  }
  const newTaken = t.taken - Math.min(seats, own.taken);
  const free = Math.min(fixed.reduce((n, g) => n + g.free, 0), Math.max(t.capacity - newTaken, 0));
  return { ...t, taken: newTaken, free, hardware, groups: fixed };
}

/** Can this group take `seats` people with this hardware? null = yes, else a short reason. */
export function groupBlocker(g: Group, hw: HardwareAtTime, seats = 1): string | null {
  if (!g.turnId) {
    if (hw.unitsFree === 0) return `no free ${hw.short} left`;
    if (g.free === 0) return "full";
    // Starting a group on this hardware: the team must fit its group size.
    return hw.seats >= seats ? null : `${hw.short} fits ${hw.seats}`;
  }
  if (g.hardwareId !== hw.groupId) return `uses the ${g.short}`;
  if (g.free === 0) return "full";
  if (g.free < seats) return `only ${g.free} free`;
  return null;
}

/**
 * Smart, non-forced default group selection to prevent bench fragmentation:
 * - If the user already picked/preselected an eligible group, keep it.
 * - For 1–2 people, prefer an already-started group on this hardware with the fewest
 *   remaining free seats (best-fit packing), leaving empty benches intact for full teams.
 * - For 3+ people, prefer an empty bench first so the whole team sits together.
 */
export function pickDefaultGroup(
  groups: Group[],
  hw: HardwareAtTime,
  seats: number,
  picked?: string,
): Group | undefined {
  const ok = (g: Group) => !groupBlocker(g, hw, seats);
  if (picked) {
    const chosen = groups.find((g) => g.letter === picked && ok(g));
    if (chosen) return chosen;
  }
  const eligible = groups.filter(ok);
  const started = eligible.filter((g) => Boolean(g.turnId)).sort((a, b) => a.free - b.free);
  const empty = eligible.filter((g) => !g.turnId);
  return seats <= 2 ? (started[0] ?? empty[0]) : (empty[0] ?? started[0]);
}

/**
 * When no single group can fit `seats` people on `hw`, checks whether enough seats
 * exist in total across multiple partially-filled groups of the same hardware.
 */
export function fragmentedSeatsInfo(
  groups: Group[],
  hw: HardwareAtTime,
  seats: number,
): { totalFree: number; letters: string[] } | null {
  if (groups.some((g) => !groupBlocker(g, hw, seats))) return null;
  const open = groups.filter((g) => g.turnId && g.hardwareId === hw.groupId && g.free > 0);
  const totalFree = open.reduce((n, g) => n + g.free, 0);
  if (totalFree < seats || open.length < 2) return null;
  return { totalFree, letters: open.map((g) => g.letter) };
}

/**
 * Display label for a session's `kind` column.
 * Legacy values ('official' / 'optional') map cleanly to readable labels; custom labels render verbatim;
 * blank string returns '' (no badge).
 */
export function sessionKindLabel(kind: string | null | undefined): string {
  const trimmed = (kind ?? "").trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "official") return "Official session";
  if (lower === "optional") return "Optional slot";
  return trimmed;
}

/** Compact label for dense nav chips (keeps legacy short forms while showing custom types verbatim). */
export function sessionKindShortLabel(kind: string | null | undefined): string {
  const trimmed = (kind ?? "").trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "official" || lower === "official session") return "Official";
  if (lower === "optional" || lower === "optional slot") return "Optional";
  return trimmed;
}

const KIND_BADGE_TONES = [
  "border-accent-border bg-accent-soft text-accent",
  "border-warn-border bg-warn-bg text-warn",
  "border-good/30 bg-good-bg text-good",
  "border-line-strong/70 bg-surface-muted text-fg",
] as const;

/** Consistent badge styling for built-in and custom session types. */
export function sessionKindBadgeClass(kind: string | null | undefined, savedTypes?: string[]): string {
  const label = sessionKindLabel(kind);
  if (!label) return KIND_BADGE_TONES[3];
  const lower = label.toLowerCase();
  if (lower === "official session") return KIND_BADGE_TONES[0];
  if (lower === "optional slot") return KIND_BADGE_TONES[1];
  if (savedTypes && savedTypes.length > 0) {
    const idx = savedTypes.findIndex((t) => sessionKindLabel(t).toLowerCase() === lower);
    if (idx >= 0) return KIND_BADGE_TONES[idx % KIND_BADGE_TONES.length];
  }
  let hash = 0;
  for (let i = 0; i < lower.length; i++) hash = (hash * 31 + lower.charCodeAt(i)) >>> 0;
  return KIND_BADGE_TONES[hash % KIND_BADGE_TONES.length];
}

/** Deduplicates a lab's saved session types (normalising legacy 'official'/'optional', preserving order). */
export function normaliseSessionTypes(saved: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of saved) {
    const label = sessionKindLabel(raw);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}
