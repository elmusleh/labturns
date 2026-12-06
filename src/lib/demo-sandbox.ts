import {
  groupDays,
  type ScheduleRow,
  splitGroupName,
  unitLetter,
} from "@/lib/schedule";
import { addDays, berlinDay, berlinMidnight } from "@/lib/time";

export const DEMO_STORAGE_KEY = "labturns:demo-sandbox-v1";
const DEMO_CHANGED_EVENT = "labturns:demo-sandbox-changed";
const RECENT_KEY = "labturns:recent-projects";
const RECENT_CHANGED_EVENT = "labturns:recent-projects-changed";

export type DemoKit = {
  id: string;
  label: string;
  available: boolean;
};

export type DemoHardwareGroup = {
  id: string;
  name: string;
  sort: number;
  note: string;
  kits: DemoKit[];
};

export type DemoSession = {
  id: string;
  day: string; // YYYY-MM-DD (Europe/Berlin)
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  kind: string; // "official" | "optional"
  room: string;
  title: string;
  contact: string;
  note: string;
  maxPeople: number | null;
  turnMinutes: number;
  gapMinutes: number;
  cancelled: boolean;
};

export type DemoBooking = {
  id: string;
  sessionId: string;
  slotAt: string; // ISO start of the turn
  hardwareId: string;
  kitId: string;
  letter: string;
  seats: number;
  owner: "me" | "classmate";
  ownerLabel: string;
  createdAt: string;
};

export type DemoWaitlist = {
  sessionId: string;
  hardwareId: string;
};

export type DemoSettings = {
  courseName: string;
  courseCode: string;
  termLabel: string;
  description: string;
  status: "open" | "closed";
  seatsPerTurn: number;
  turnMinutes: number;
  maxUpcomingBookings: number | null;
  bookingWindowDays: number | null;
  allowedDomains: string;
  waitlistEnabled: boolean;
  deleteAfter: string;
};

export type DemoState = {
  version: 1;
  createdAt: string;
  settings: DemoSettings;
  hardware: DemoHardwareGroup[];
  sessions: DemoSession[];
  bookings: DemoBooking[];
  waitlist: DemoWaitlist[];
};

export type DemoActionResult<T = undefined> =
  | { ok: true; state: DemoState; data?: T; notice?: string }
  | { ok: false; error: string };

/** Parses "HH:MM" into minutes since Berlin midnight. */
function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/** Computes the exact turn [startIso, endIso] windows for a demo session. */
export function sessionTurnWindows(session: DemoSession, defaultTurnMinutes: number): { startsAt: string; endsAt: string }[] {
  const startMin = parseMinutes(session.startTime);
  const endMin = parseMinutes(session.endTime);
  const step = Math.max(15, session.turnMinutes || defaultTurnMinutes || 60);
  const gap = Math.max(0, session.gapMinutes || 0);
  if (endMin <= startMin) return [];

  const midnightMs = berlinMidnight(session.day).getTime();
  const windows: { startsAt: string; endsAt: string }[] = [];
  for (let cur = startMin; cur + step <= endMin; cur += step + gap) {
    windows.push({
      startsAt: new Date(midnightMs + cur * 60_000).toISOString(),
      endsAt: new Date(midnightMs + (cur + step) * 60_000).toISOString(),
    });
  }
  return windows;
}

/** Deterministic turn ID matching one kit at one session time slot. */
export function demoTurnId(sessionId: string, slotAt: string, kitId: string): string {
  return `${sessionId}|${slotAt}|${kitId}`;
}

/** Generates a brand-new demo state anchored to today's date so sessions are always upcoming. */
export function createFreshDemoState(now = new Date()): DemoState {
  const today = berlinDay(now);
  const day1 = addDays(today, 2);
  const day2 = addDays(today, 5);
  const day3 = addDays(today, 9);
  const deleteAfter = addDays(today, 90);
  const createdAt = now.toISOString();

  const hardware: DemoHardwareGroup[] = [
    {
      id: "hw-robot",
      name: "Self-balancing robot · Labs 1–3",
      sort: 1,
      note: "Check battery voltage (> 7.4 V) before starting the balance loop.",
      kits: [
        { id: "kit-robot-1", label: "Robot 1", available: true },
        { id: "kit-robot-2", label: "Robot 2", available: true },
        { id: "kit-robot-3", label: "Robot 3", available: true },
      ],
    },
    {
      id: "hw-cart",
      name: "Pendulum cart · Labs 4–5",
      sort: 2,
      note: "Keep the track clear before powering the motor driver.",
      kits: [
        { id: "kit-cart-1", label: "Cart 1", available: true },
        { id: "kit-cart-2", label: "Cart 2", available: true },
      ],
    },
    {
      id: "hw-visit",
      name: "Lab visit · No hardware",
      sort: 3,
      note: "Observation & Q&A with supervisor — no hardware kit assigned.",
      kits: [
        { id: "kit-visit-1", label: "Visit 1", available: true },
      ],
    },
  ];

  const sessions: DemoSession[] = [
    {
      id: "sess-1",
      day: day1,
      startTime: "09:45",
      endTime: "12:45",
      kind: "official",
      room: "Lab B2.14",
      title: "",
      contact: "Lab tutor · tutor@example.edu",
      note: "Walk-ins welcome on open benches",
      maxPeople: null,
      turnMinutes: 60,
      gapMinutes: 0,
      cancelled: false,
    },
    {
      id: "sess-2",
      day: day2,
      startTime: "14:00",
      endTime: "16:00",
      kind: "optional",
      room: "Lab B2.14",
      title: "Open lab & Q&A",
      contact: "Supervisor · supervisor@example.edu",
      note: "Optional practice & lab tour",
      maxPeople: 20,
      turnMinutes: 60,
      gapMinutes: 0,
      cancelled: false,
    },
    {
      id: "sess-3",
      day: day3,
      startTime: "09:45",
      endTime: "12:45",
      kind: "official",
      room: "Lab B2.14",
      title: "",
      contact: "Lab tutor · tutor@example.edu",
      note: "",
      maxPeople: null,
      turnMinutes: 60,
      gapMinutes: 0,
      cancelled: false,
    },
  ];

  const s1Windows = sessionTurnWindows(sessions[0], 60);
  const s2Windows = sessionTurnWindows(sessions[1], 60);
  const s3Windows = sessionTurnWindows(sessions[2], 60);

  // Pre-seed realistic classmate bookings so visitors immediately see full, partial, and empty benches.
  const bookings: DemoBooking[] = [
    // Session 1, Slot 1 (09:45): Group A full (Robot 1), Group B 3/5 (Robot 2), Group C 2/5 (Cart 1)
    {
      id: "seed-1",
      sessionId: "sess-1",
      slotAt: s1Windows[0].startsAt,
      hardwareId: "hw-robot",
      kitId: "kit-robot-1",
      letter: "A",
      seats: 5,
      owner: "classmate",
      ownerLabel: "team-alpha@example.edu",
      createdAt,
    },
    {
      id: "seed-2",
      sessionId: "sess-1",
      slotAt: s1Windows[0].startsAt,
      hardwareId: "hw-robot",
      kitId: "kit-robot-2",
      letter: "B",
      seats: 3,
      owner: "classmate",
      ownerLabel: "team-beta@example.edu",
      createdAt,
    },
    {
      id: "seed-3",
      sessionId: "sess-1",
      slotAt: s1Windows[0].startsAt,
      hardwareId: "hw-cart",
      kitId: "kit-cart-1",
      letter: "C",
      seats: 2,
      owner: "classmate",
      ownerLabel: "student-c@example.edu",
      createdAt,
    },
    // Session 1, Slot 2 (10:45): Group G 4/5 (Robot 1)
    {
      id: "seed-4",
      sessionId: "sess-1",
      slotAt: s1Windows[1].startsAt,
      hardwareId: "hw-robot",
      kitId: "kit-robot-1",
      letter: "G",
      seats: 4,
      owner: "classmate",
      ownerLabel: "team-gamma@example.edu",
      createdAt,
    },
    // Session 2, Slot 1 (14:00): 2 on Robot 1, 2 on Lab visit
    {
      id: "seed-5",
      sessionId: "sess-2",
      slotAt: s2Windows[0].startsAt,
      hardwareId: "hw-robot",
      kitId: "kit-robot-1",
      letter: "A",
      seats: 2,
      owner: "classmate",
      ownerLabel: "student-d@example.edu",
      createdAt,
    },
    {
      id: "seed-6",
      sessionId: "sess-2",
      slotAt: s2Windows[0].startsAt,
      hardwareId: "hw-visit",
      kitId: "kit-visit-1",
      letter: "B",
      seats: 2,
      owner: "classmate",
      ownerLabel: "visitor-1@example.edu",
      createdAt,
    },
    // Session 2, Slot 2 (15:00): Filled to room limit (20 people across 4 groups) so visitors can test Waitlist!
    {
      id: "seed-7",
      sessionId: "sess-2",
      slotAt: s2Windows[1].startsAt,
      hardwareId: "hw-robot",
      kitId: "kit-robot-1",
      letter: "G",
      seats: 5,
      owner: "classmate",
      ownerLabel: "team-delta@example.edu",
      createdAt,
    },
    {
      id: "seed-8",
      sessionId: "sess-2",
      slotAt: s2Windows[1].startsAt,
      hardwareId: "hw-robot",
      kitId: "kit-robot-2",
      letter: "H",
      seats: 5,
      owner: "classmate",
      ownerLabel: "team-epsilon@example.edu",
      createdAt,
    },
    {
      id: "seed-9",
      sessionId: "sess-2",
      slotAt: s2Windows[1].startsAt,
      hardwareId: "hw-cart",
      kitId: "kit-cart-1",
      letter: "I",
      seats: 5,
      owner: "classmate",
      ownerLabel: "team-zeta@example.edu",
      createdAt,
    },
    {
      id: "seed-10",
      sessionId: "sess-2",
      slotAt: s2Windows[1].startsAt,
      hardwareId: "hw-visit",
      kitId: "kit-visit-1",
      letter: "J",
      seats: 5,
      owner: "classmate",
      ownerLabel: "visitors-group@example.edu",
      createdAt,
    },
    // Session 3, Slot 1 (09:45): 1 partially filled group
    {
      id: "seed-11",
      sessionId: "sess-3",
      slotAt: s3Windows[0].startsAt,
      hardwareId: "hw-cart",
      kitId: "kit-cart-1",
      letter: "A",
      seats: 3,
      owner: "classmate",
      ownerLabel: "team-eta@example.edu",
      createdAt,
    },
  ];

  return {
    version: 1,
    createdAt,
    settings: {
      courseName: "Robotics & Control Lab (Demo)",
      courseCode: "ROB-101",
      termLabel: "Sandbox",
      description:
        "Interactive browser sandbox — try booking hardware or a lab visit as a user, or switch to Admin to manage hardware, sessions, and settings. Nothing leaves your browser.",
      status: "open",
      seatsPerTurn: 5,
      turnMinutes: 60,
      maxUpcomingBookings: 2,
      bookingWindowDays: null,
      allowedDomains: "example.edu",
      waitlistEnabled: true,
      deleteAfter,
    },
    hardware,
    sessions,
    bookings,
    waitlist: [],
  };
}

/** Converts DemoState into ScheduleRow[] so LabTurns' real groupDays() & ScheduleDayView render it natively. */
export function buildDemoScheduleRows(state: DemoState): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  const activeSessions = state.sessions.filter((s) => !s.cancelled);

  for (const session of activeSessions) {
    const windows = sessionTurnWindows(session, state.settings.turnMinutes);
    if (windows.length === 0) continue;
    const midnightMs = berlinMidnight(session.day).getTime();
    const sessionStart = new Date(midnightMs + parseMinutes(session.startTime) * 60_000).toISOString();
    const sessionEnd = new Date(midnightMs + parseMinutes(session.endTime) * 60_000).toISOString();

    for (const w of windows) {
      for (const hw of state.hardware) {
        for (const kit of hw.kits) {
          const kitBookings = state.bookings.filter(
            (b) => b.sessionId === session.id && b.slotAt === w.startsAt && b.kitId === kit.id,
          );
          const seatsTaken = kitBookings.reduce((sum, b) => sum + b.seats, 0);
          const letter = kitBookings[0]?.letter ?? null;

          rows.push({
            turn_id: demoTurnId(session.id, w.startsAt, kit.id),
            session_id: session.id,
            session_kind: session.kind,
            session_room: session.room || null,
            session_title: session.title || null,
            session_note: session.note || null,
            session_contact: session.contact || null,
            session_max_people: session.maxPeople,
            session_starts_at: sessionStart,
            session_ends_at: sessionEnd,
            lab_group_id: hw.id,
            lab_group: hw.name,
            lab_group_sort: hw.sort,
            kit_label: kit.label,
            kit_available: kit.available,
            starts_at: w.startsAt,
            ends_at: w.endsAt,
            seats_total: state.settings.seatsPerTurn,
            seats_taken: seatsTaken,
            closed: false,
            letter,
          });
        }
      }
    }
  }
  return rows;
}

/** Finds a slot's end ISO timestamp inside DemoState. */
export function findDemoSlotWindow(
  state: DemoState,
  sessionId: string,
  slotAt: string,
): { session: DemoSession; startsAt: string; endsAt: string } | null {
  const session = state.sessions.find((s) => s.id === sessionId && !s.cancelled);
  if (!session) return null;
  const w = sessionTurnWindows(session, state.settings.turnMinutes).find((x) => x.startsAt === slotAt);
  if (!w) return null;
  return { session, ...w };
}

/** Books a turn for the local demo user ("me"), enforcing the same fairness & capacity rules as Postgres. */
export function demoBookTurn(
  state: DemoState,
  input: { sessionId: string; slotAt: string; hardwareId: string; letter: string; seats: number },
  nowMs = Date.now(),
): DemoActionResult<DemoBooking> {
  if (state.settings.status !== "open") {
    return { ok: false, error: "Bookings are currently paused for this lab." };
  }
  const win = findDemoSlotWindow(state, input.sessionId, input.slotAt);
  if (!win) return { ok: false, error: "That time slot no longer exists." };
  if (Date.parse(win.endsAt) <= nowMs) return { ok: false, error: "This time has already ended." };

  if (state.settings.bookingWindowDays) {
    const opensAt = Date.parse(win.startsAt) - state.settings.bookingWindowDays * 86_400_000;
    if (nowMs < opensAt) {
      return { ok: false, error: `Bookings open ${state.settings.bookingWindowDays} days in advance.` };
    }
  }

  const seats = Math.trunc(input.seats);
  if (seats < 1 || seats > state.settings.seatsPerTurn) {
    return { ok: false, error: `Choose between 1 and ${state.settings.seatsPerTurn} seats.` };
  }

  const myUpcoming = state.bookings.filter((b) => {
    if (b.owner !== "me") return false;
    const bw = findDemoSlotWindow(state, b.sessionId, b.slotAt);
    return bw ? Date.parse(bw.endsAt) > nowMs : false;
  });

  if (state.settings.maxUpcomingBookings && myUpcoming.length >= state.settings.maxUpcomingBookings) {
    return {
      ok: false,
      error: `You can hold at most ${state.settings.maxUpcomingBookings} upcoming booking${state.settings.maxUpcomingBookings === 1 ? "" : "s"} at once. Free one first or raise the limit in Admin → Settings.`,
    };
  }

  // Overlap check
  for (const existing of myUpcoming) {
    const bw = findDemoSlotWindow(state, existing.sessionId, existing.slotAt);
    if (bw && bw.startsAt < win.endsAt && bw.endsAt > win.startsAt) {
      return { ok: false, error: "You already have a booking at that time. Open it and choose Move to switch." };
    }
  }

  // Room capacity check
  const slotBookings = state.bookings.filter((b) => b.sessionId === input.sessionId && b.slotAt === input.slotAt);
  const slotTaken = slotBookings.reduce((sum, b) => sum + b.seats, 0);
  if (win.session.maxPeople !== null && slotTaken + seats > win.session.maxPeople) {
    return { ok: false, error: "The room limit is reached for this time slot." };
  }

  const hw = state.hardware.find((h) => h.id === input.hardwareId);
  if (!hw) return { ok: false, error: "Hardware type not found." };

  // Check if the chosen letter already has bookings at this time
  const existingInLetter = slotBookings.filter((b) => b.letter === input.letter);
  let targetKitId: string;

  if (existingInLetter.length > 0) {
    const first = existingInLetter[0];
    if (first.hardwareId !== hw.id) {
      return { ok: false, error: `Group ${input.letter} already uses other hardware.` };
    }
    const kit = hw.kits.find((k) => k.id === first.kitId);
    if (!kit || !kit.available) return { ok: false, error: "That unit is out of service." };
    const takenInGroup = existingInLetter.reduce((sum, b) => sum + b.seats, 0);
    if (takenInGroup + seats > state.settings.seatsPerTurn) {
      return { ok: false, error: "Not enough free seats left in that group." };
    }
    targetKitId = first.kitId;
  } else {
    // Start a fresh group using the first available unused kit of this hardware type
    const usedKitIds = new Set(slotBookings.map((b) => b.kitId));
    const freeKit = hw.kits.find((k) => k.available && !usedKitIds.has(k.id));
    if (!freeKit) {
      return { ok: false, error: `All ${splitGroupName(hw.name).name.toLowerCase()} units are in use at this time.` };
    }
    targetKitId = freeKit.id;
  }

  const booking: DemoBooking = {
    id: `demo-b-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sessionId: input.sessionId,
    slotAt: input.slotAt,
    hardwareId: hw.id,
    kitId: targetKitId,
    letter: input.letter,
    seats,
    owner: "me",
    ownerLabel: "you@example.edu",
    createdAt: new Date(nowMs).toISOString(),
  };

  return {
    ok: true,
    state: { ...state, bookings: [...state.bookings, booking] },
    data: booking,
    notice: `Booked Group ${booking.letter} (${seats} ${seats === 1 ? "person" : "people"}).`,
  };
}

/** Updates seat count for the user's own demo booking. */
export function demoUpdateSeats(state: DemoState, bookingId: string, newSeats: number): DemoActionResult {
  const b = state.bookings.find((x) => x.id === bookingId && x.owner === "me");
  if (!b) return { ok: false, error: "Booking not found." };
  const seats = Math.trunc(newSeats);
  if (seats < 1 || seats > state.settings.seatsPerTurn) {
    return { ok: false, error: `Choose between 1 and ${state.settings.seatsPerTurn} seats.` };
  }
  const win = findDemoSlotWindow(state, b.sessionId, b.slotAt);
  if (!win) return { ok: false, error: "Session not found." };

  const othersInGroup = state.bookings
    .filter((x) => x.id !== b.id && x.sessionId === b.sessionId && x.slotAt === b.slotAt && x.kitId === b.kitId)
    .reduce((sum, x) => sum + x.seats, 0);
  if (othersInGroup + seats > state.settings.seatsPerTurn) {
    return { ok: false, error: "Not enough free seats in this group." };
  }

  const othersInSlot = state.bookings
    .filter((x) => x.id !== b.id && x.sessionId === b.sessionId && x.slotAt === b.slotAt)
    .reduce((sum, x) => sum + x.seats, 0);
  if (win.session.maxPeople !== null && othersInSlot + seats > win.session.maxPeople) {
    return { ok: false, error: "Room limit reached for this time slot." };
  }

  return {
    ok: true,
    state: {
      ...state,
      bookings: state.bookings.map((x) => (x.id === b.id ? { ...x, seats } : x)),
    },
    notice: `Updated booking to ${seats} ${seats === 1 ? "person" : "people"}.`,
  };
}

/** Atomically moves a user's demo booking to another time, hardware, or group. */
export function demoMoveBooking(
  state: DemoState,
  bookingId: string,
  target: { sessionId: string; slotAt: string; hardwareId: string; letter: string },
  nowMs = Date.now(),
): DemoActionResult<DemoBooking> {
  const existing = state.bookings.find((x) => x.id === bookingId && x.owner === "me");
  if (!existing) return { ok: false, error: "Booking not found." };
  if (
    existing.sessionId === target.sessionId &&
    existing.slotAt === target.slotAt &&
    existing.hardwareId === target.hardwareId &&
    existing.letter === target.letter
  ) {
    return { ok: false, error: "Choose a different time, hardware, or group." };
  }

  const withoutOld: DemoState = {
    ...state,
    bookings: state.bookings.filter((x) => x.id !== existing.id),
  };
  const booked = demoBookTurn(withoutOld, { ...target, seats: existing.seats }, nowMs);
  if (!booked.ok) return booked;
  return {
    ok: true,
    state: booked.state,
    data: booked.data,
    notice: `Moved booking to Group ${target.letter}. Your old spot is now free.`,
  };
}

/** Cancels a booking (by user or admin). */
export function demoCancelBooking(state: DemoState, bookingId: string): DemoActionResult {
  const target = state.bookings.find((x) => x.id === bookingId);
  if (!target) return { ok: false, error: "Booking not found." };
  return {
    ok: true,
    state: { ...state, bookings: state.bookings.filter((x) => x.id !== bookingId) },
    notice: `Booking in Group ${target.letter} cancelled and seats freed.`,
  };
}

/** Simulates a teammate claiming 1 seat from a multi-seat booking via the claim link. */
export function demoSimulateTeammateClaim(state: DemoState, bookingId: string): DemoActionResult {
  const src = state.bookings.find((x) => x.id === bookingId && x.owner === "me");
  if (!src || src.seats <= 1) return { ok: false, error: "Only multi-seat bookings have extra seats to claim." };
  const teammate: DemoBooking = {
    id: `demo-claim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    sessionId: src.sessionId,
    slotAt: src.slotAt,
    hardwareId: src.hardwareId,
    kitId: src.kitId,
    letter: src.letter,
    seats: 1,
    owner: "classmate",
    ownerLabel: "teammate@example.edu",
    createdAt: new Date().toISOString(),
  };
  return {
    ok: true,
    state: {
      ...state,
      bookings: [
        ...state.bookings.map((x) => (x.id === src.id ? { ...x, seats: x.seats - 1 } : x)),
        teammate,
      ],
    },
    notice: `Simulated teammate claimed 1 seat in Group ${src.letter}. Your booking is now ${src.seats - 1} ${src.seats - 1 === 1 ? "seat" : "seats"}.`,
  };
}

/** Joins or leaves the waitlist for a session + hardware type. */
export function demoToggleWaitlist(state: DemoState, sessionId: string, hardwareId: string): DemoActionResult {
  const exists = state.waitlist.some((w) => w.sessionId === sessionId && w.hardwareId === hardwareId);
  const waitlist = exists
    ? state.waitlist.filter((w) => !(w.sessionId === sessionId && w.hardwareId === hardwareId))
    : [...state.waitlist, { sessionId, hardwareId }];
  return {
    ok: true,
    state: { ...state, waitlist },
    notice: exists ? "Removed from waitlist." : "Added to waitlist (simulated email alert when a spot opens).",
  };
}

/** Admin: toggles a physical unit in or out of service (cancelling bookings on it if taken offline). */
export function demoToggleKitAvailable(state: DemoState, hardwareId: string, kitId: string): DemoActionResult {
  let nextAvailable = true;
  let label = "";
  const hardware = state.hardware.map((h) => {
    if (h.id !== hardwareId) return h;
    return {
      ...h,
      kits: h.kits.map((k) => {
        if (k.id !== kitId) return k;
        nextAvailable = !k.available;
        label = k.label;
        return { ...k, available: nextAvailable };
      }),
    };
  });
  if (!label) return { ok: false, error: "Unit not found." };

  const affected = nextAvailable ? 0 : state.bookings.filter((b) => b.kitId === kitId).length;
  const bookings = nextAvailable ? state.bookings : state.bookings.filter((b) => b.kitId !== kitId);

  return {
    ok: true,
    state: { ...state, hardware, bookings },
    notice: nextAvailable
      ? `${label} put back in service.`
      : `${label} taken out of service.${affected > 0 ? ` ${affected} booking${affected === 1 ? "" : "s"} cancelled (email alert simulated).` : ""}`,
  };
}

/** Admin: adjusts the number of units in service for a hardware group without cancelling existing bookings. */
export function demoSetUnitCount(state: DemoState, hardwareId: string, desired: number): DemoActionResult {
  const count = Math.max(0, Math.min(20, Math.trunc(desired)));
  const group = state.hardware.find((h) => h.id === hardwareId);
  if (!group) return { ok: false, error: "Hardware group not found." };

  const { name } = splitGroupName(group.name);
  const prefix = name.split(" ").pop() || "Unit";
  const capPrefix = prefix.charAt(0).toUpperCase() + prefix.slice(1);
  const kits = group.kits.map((k) => ({ ...k }));

  let activeCount = kits.filter((k) => k.available).length;
  // Re-enable parked kits first
  for (const k of kits) {
    if (activeCount >= count) break;
    if (!k.available) {
      k.available = true;
      activeCount += 1;
    }
  }
  // Add new kits if still needed
  while (activeCount < count) {
    const n = kits.length + 1;
    kits.push({ id: `${group.id}-kit-${Date.now()}-${n}`, label: `${capPrefix} ${n}`, available: true });
    activeCount += 1;
  }
  // Park idle kits if reducing
  const bookedKitIds = new Set(state.bookings.map((b) => b.kitId));
  for (let i = kits.length - 1; i >= 0 && activeCount > count; i--) {
    if (kits[i].available && !bookedKitIds.has(kits[i].id)) {
      kits[i].available = false;
      activeCount -= 1;
    }
  }

  return {
    ok: true,
    state: {
      ...state,
      hardware: state.hardware.map((h) => (h.id === hardwareId ? { ...h, kits } : h)),
    },
    notice:
      activeCount === count
        ? `${name}: ${count} ${count === 1 ? "unit" : "units"} in service.`
        : `${name}: parked idle units (${activeCount} kept in service because they have active bookings).`,
  };
}

/** Admin: adds a new hardware or visit group. */
export function demoAddHardwareGroup(
  state: DemoState,
  input: { name: string; labs: string; units: number; note: string },
): DemoActionResult {
  const cleanName = input.name.trim();
  if (!cleanName) return { ok: false, error: "Enter a name for the hardware or visit option." };
  const units = Math.max(1, Math.min(20, Math.trunc(input.units || 1)));
  const fullName = input.labs.trim() ? `${cleanName} · ${input.labs.trim()}` : cleanName;
  const id = `hw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const word = cleanName.split(" ").pop() || "Unit";
  const capWord = word.charAt(0).toUpperCase() + word.slice(1);
  const kits: DemoKit[] = Array.from({ length: units }, (_, i) => ({
    id: `${id}-k${i + 1}`,
    label: `${capWord} ${i + 1}`,
    available: true,
  }));

  return {
    ok: true,
    state: {
      ...state,
      hardware: [
        ...state.hardware,
        { id, name: fullName, sort: state.hardware.length + 1, note: input.note.trim(), kits },
      ],
    },
    notice: `Added ${cleanName} (${units} ${units === 1 ? "unit" : "units"}).`,
  };
}

/** Admin: adds a new session. */
export function demoAddSession(
  state: DemoState,
  input: {
    day: string;
    startTime: string;
    endTime: string;
    kind: string;
    room: string;
    title: string;
    contact: string;
    note: string;
    maxPeople: number | null;
    turnMinutes: number;
  },
): DemoActionResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day)) return { ok: false, error: "Choose a valid date." };
  if (parseMinutes(input.endTime) <= parseMinutes(input.startTime)) {
    return { ok: false, error: "End time must be after start time." };
  }
  const session: DemoSession = {
    id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    day: input.day,
    startTime: input.startTime,
    endTime: input.endTime,
    kind: input.kind || "optional",
    room: input.room.trim() || "Lab room",
    title: input.title.trim(),
    contact: input.contact.trim(),
    note: input.note.trim(),
    maxPeople: input.maxPeople && input.maxPeople > 0 ? Math.trunc(input.maxPeople) : null,
    turnMinutes: Math.max(15, Math.min(240, Math.trunc(input.turnMinutes || state.settings.turnMinutes))),
    gapMinutes: 0,
    cancelled: false,
  };
  if (sessionTurnWindows(session, state.settings.turnMinutes).length === 0) {
    return { ok: false, error: "Session window is shorter than one turn." };
  }
  return {
    ok: true,
    state: {
      ...state,
      sessions: [...state.sessions, session].sort((a, b) => a.day.localeCompare(b.day) || a.startTime.localeCompare(b.startTime)),
    },
    notice: `Added session on ${session.day} (${session.startTime}–${session.endTime}).`,
  };
}

/** Admin: cancels or restores a session. */
export function demoToggleSessionCancelled(state: DemoState, sessionId: string): DemoActionResult {
  const s = state.sessions.find((x) => x.id === sessionId);
  if (!s) return { ok: false, error: "Session not found." };
  const nextCancelled = !s.cancelled;
  const affected = nextCancelled ? state.bookings.filter((b) => b.sessionId === sessionId).length : 0;
  return {
    ok: true,
    state: {
      ...state,
      sessions: state.sessions.map((x) => (x.id === sessionId ? { ...x, cancelled: nextCancelled } : x)),
      bookings: nextCancelled ? state.bookings.filter((b) => b.sessionId !== sessionId) : state.bookings,
    },
    notice: nextCancelled
      ? `Session cancelled.${affected > 0 ? ` ${affected} booking${affected === 1 ? "" : "s"} cancelled (email alert simulated).` : ""}`
      : "Session restored.",
  };
}

/** Admin: updates lab settings. */
export function demoUpdateSettings(state: DemoState, patch: Partial<DemoSettings>): DemoActionResult {
  return {
    ok: true,
    state: { ...state, settings: { ...state.settings, ...patch } },
    notice: "Settings saved in this browser.",
  };
}

/** Returns ScheduleDay[] directly ready for LabTurns' ScheduleDayView. */
export function buildDemoScheduleDays(state: DemoState, nowMs = Date.now()) {
  return groupDays(buildDemoScheduleRows(state), nowMs);
}

/** Computes the next open bench letter for a slot if a student wants to book quickly. */
export function demoSlotLetterForKit(state: DemoState, sessionId: string, slotAt: string, kitId: string): string {
  const days = buildDemoScheduleDays(state);
  for (const d of days) {
    if (d.sessionId !== sessionId) continue;
    for (const slot of d.slots) {
      if (slot.at !== slotAt) continue;
      const g = slot.groups.find((x) => x.turnId === demoTurnId(sessionId, slotAt, kitId));
      if (g) return g.letter;
    }
  }
  return unitLetter(0);
}

// ---------------------------------------------------------------------------
// Browser localStorage persistence (zero server/DB traffic)
// ---------------------------------------------------------------------------

function rawDemoStorage(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(DEMO_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function readDemoState(): DemoState | null {
  const raw = rawDemoStorage();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as DemoState;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.hardware) && Array.isArray(parsed.sessions)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function hasDemoState(): boolean {
  return readDemoState() !== null;
}

function syncDemoInRecentProjects(present: boolean, state?: DemoState) {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(RECENT_KEY) ?? "[]";
    const parsed = JSON.parse(raw);
    const list: { slug: string; name: string; label: string }[] = Array.isArray(parsed) ? parsed : [];
    const withoutDemo = list.filter((p) => p && p.slug !== "demo");
    const next = present && state
      ? [{ slug: "demo", name: state.settings.courseName, label: "demo · Local browser sandbox" }, ...withoutDemo].slice(0, 6)
      : withoutDemo;
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(RECENT_CHANGED_EVENT));
  } catch {
    // Private browsing or blocked storage
  }
}

export function saveDemoState(state: DemoState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    syncDemoInRecentProjects(true, state);
    window.dispatchEvent(new Event(DEMO_CHANGED_EVENT));
  } catch {
    // Storage unavailable; caller still holds in-memory state
  }
}

/** Resumes the existing local demo if present; otherwise imports a fresh copy and persists it. */
export function loadOrCreateDemoState(): { state: DemoState; createdFresh: boolean } {
  const existing = readDemoState();
  if (existing) {
    syncDemoInRecentProjects(true, existing);
    return { state: existing, createdFresh: false };
  }
  const fresh = createFreshDemoState();
  saveDemoState(fresh);
  return { state: fresh, createdFresh: true };
}

/** Permanently removes the local demo from this browser so typing `demo` again starts fresh. */
export function deleteDemoState(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DEMO_STORAGE_KEY);
    syncDemoInRecentProjects(false);
    window.dispatchEvent(new Event(DEMO_CHANGED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function subscribeDemoState(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === DEMO_STORAGE_KEY || e.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(DEMO_CHANGED_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(DEMO_CHANGED_EVENT, onChange);
  };
}
