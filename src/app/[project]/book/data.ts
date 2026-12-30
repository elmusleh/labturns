import "server-only";
import { cache } from "react";
import { getUser } from "@/lib/auth";
import { getPublicSettings, getRouteContext } from "@/lib/public";
import type { BookingMode } from "@/lib/schedule";
import { createClient } from "@/lib/supabase/server";

export type Lab = { id: string; code: string; title: string; lab_group_id: string; note: string | null; recommended_after: string | null };

export type TurnRow = {
  turn_id: string;
  session_id: string;
  session_kind: string;
  session_room: string | null;
  session_note: string | null;
  kit_id: string;
  kit_label: string;
  kit_available: boolean;
  starts_at: string;
  ends_at: string;
  seats_total: number;
  seats_taken: number;
  closed: boolean;
  my_booking_id: string | null;
  my_kind: string | null;
  my_seats: number | null;
  my_open: boolean | null;
  my_lab_id: string | null;
};

export async function getLabs(): Promise<Lab[]> {
  const project = await getPublicSettings();
  if (!project) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("labs")
    .select("id, code, title, lab_group_id, note, recommended_after")
    .eq("project_id", project.id)
    .eq("active", true)
    .order("sort");
  return data ?? [];
}

/** All turns for a lab from `from` (default: one hour ago) until 200 days from now. */
export async function getAvailability(labId: string, from = new Date(Date.now() - 60 * 60_000)): Promise<TurnRow[]> {
  const supabase = await createClient();
  const to = new Date(Date.now() + 200 * 24 * 60 * 60_000);
  const { data } = await supabase.rpc("availability", { p_lab_id: labId, p_from: from.toISOString(), p_to: to.toISOString() });
  return (data ?? []) as unknown as TurnRow[];
}

export type BookingTeammate = {
  id: string;
  email: string;
  userId: string | null;
};

export type MyBooking = {
  id: string;
  turnId: string;
  kitId: string;
  sessionId: string;
  /** Hardware type (lab group) id. */
  groupId: string;
  hardware: string;
  hardwareNote: string | null;
  bookingMode: BookingMode;
  maxTeamSize: number;
  kit: string;
  letter: string | null;
  starts_at: string;
  ends_at: string;
  room: string | null;
  kind: string;
  seats: number;
  open: boolean;
  /** True when the signed-in student is a listed teammate rather than the primary booker. */
  isTeammate: boolean;
  /** Row id in booking_members when isTeammate is true (used to leave the team). */
  memberId: string | null;
  /** Listed teammates on this booking (for team_unit hardware). */
  teammates: BookingTeammate[];
};

type BookingQueryRow = {
  id: string;
  user_id: string | null;
  kind: string;
  seats: number;
  open_to_join: boolean;
  turn_id: string;
  booking_members?: { id: string; email: string; user_id: string | null }[] | null;
  turns: {
    session_id: string;
    starts_at: string;
    ends_at: string;
    letter: string | null;
    kits: {
      id: string;
      label: string;
      lab_group_id: string;
      lab_groups: { name: string; note: string | null; booking_mode: string; max_team_size: number; seats_per_turn: number };
    };
    sessions: { room: string | null };
  };
};

const MY_SELECT =
  "id, user_id, kind, seats, open_to_join, turn_id, booking_members(id, email, user_id), turns!inner(session_id, starts_at, ends_at, letter, kits!inner(id, label, lab_group_id, lab_groups!inner(name, note, booking_mode, max_team_size, seats_per_turn)), sessions!inner(room))";

type OverrideMap = Map<string, { booking_mode: string; max_team_size: number; seats_per_turn: number }>;

function toMyBooking(b: BookingQueryRow, myUserId: string, myEmail: string, overrides?: OverrideMap): MyBooking {
  const lg = b.turns.kits.lab_groups;
  const ov = overrides?.get(b.turns.kits.lab_group_id);
  const rawMode = ov?.booking_mode ?? lg.booking_mode;
  const rawSeats = ov?.seats_per_turn ?? lg.seats_per_turn;
  const hw = lg.name;
  const bookingMode: BookingMode =
    rawMode === "team_unit" || rawMode === "solo"
      ? rawMode
      : rawSeats === 1
        ? "solo"
        : "seats";
  const teammates: BookingTeammate[] = (b.booking_members ?? []).map((m) => ({
    id: m.id,
    email: m.email,
    userId: m.user_id,
  }));
  const isTeammate = b.user_id !== myUserId;
  const ownMember = isTeammate
    ? teammates.find((m) => m.userId === myUserId || m.email === myEmail) ?? null
    : null;
  return {
    id: b.id,
    turnId: b.turn_id,
    kitId: b.turns.kits.id,
    sessionId: b.turns.session_id,
    groupId: b.turns.kits.lab_group_id,
    hardware: hw.includes(" · ") ? hw.slice(0, hw.indexOf(" · ")) : hw,
    hardwareNote: lg.note,
    bookingMode,
    maxTeamSize: ov?.max_team_size ?? lg.max_team_size ?? 5,
    kit: b.turns.kits.label,
    letter: b.turns.letter,
    starts_at: b.turns.starts_at,
    ends_at: b.turns.ends_at,
    room: b.turns.sessions.room,
    kind: b.kind,
    seats: b.seats,
    open: b.open_to_join,
    isTeammate,
    memberId: ownMember?.id ?? null,
    teammates,
  };
}

/** Filters bookings to only those the signed-in user owns or is listed as a teammate on (even if the user is also lab admin). */
function filterOwnOrTeammate(rows: BookingQueryRow[], userId: string, email: string): BookingQueryRow[] {
  return rows.filter(
    (b) =>
      b.user_id === userId ||
      (b.booking_members ?? []).some((m) => m.user_id === userId || m.email === email),
  );
}

/** Fetches all active bookings for the signed-in student (owned + teammate listings) split into upcoming and past. */
export const getMyAllBookings = cache(async (nowMs = Date.now()): Promise<{ upcoming: MyBooking[]; past: MyBooking[] }> => {
  const [ctx, user] = await Promise.all([getRouteContext(), getUser()]);
  if (!ctx || !user) return { upcoming: [], past: [] };
  const email = user.email.toLowerCase();
  const supabase = await createClient();
  let query = supabase
    .from("bookings")
    .select(MY_SELECT)
    .eq("project_id", ctx.project.id)
    .eq("status", "active");
  if (ctx.courseId) query = query.eq("course_id", ctx.courseId);

  const [{ data }, { data: overrideRows }] = await Promise.all([
    query,
    ctx.courseId
      ? supabase
          .from("lab_group_course_settings")
          .select("lab_group_id, booking_mode, max_team_size, seats_per_turn")
          .eq("project_id", ctx.project.id)
          .eq("course_id", ctx.courseId)
      : Promise.resolve({ data: [] }),
  ]);
  const overrides: OverrideMap = new Map((overrideRows ?? []).map((o) => [o.lab_group_id, o]));
  const mine = filterOwnOrTeammate((data ?? []) as unknown as BookingQueryRow[], user.id, email)
    .map((b) => toMyBooking(b, user.id, email, overrides))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const upcoming: MyBooking[] = [];
  const past: MyBooking[] = [];
  for (const b of mine) {
    if (Date.parse(b.ends_at) > nowMs) upcoming.push(b);
    else past.push(b);
  }
  return { upcoming, past };
});

/** The signed-in student's active bookings (owned + listed teammate) in the project in the URL, upcoming or past. */
export const getMyBookings = cache(async (scope: "upcoming" | "past" = "upcoming"): Promise<MyBooking[]> => {
  const { upcoming, past } = await getMyAllBookings();
  return scope === "upcoming" ? upcoming : past;
});

export const getMyUpcoming = () => getMyBookings("upcoming");

/** Returns teammate emails from the student's most recent team booking in this project for 1-click reuse. */
export async function getRecentTeammates(projectId: string, userId: string): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("bookings")
    .select("id, created_at, booking_members(email)")
    .eq("project_id", projectId)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(10);
  for (const b of (data ?? []) as unknown as { booking_members?: { email: string }[] }[]) {
    const emails = (b.booking_members ?? []).map((m) => m.email).filter(Boolean);
    if (emails.length > 0) return emails;
  }
  return [];
}

/** Link to a booking's Manage page inside the project at `base` ("/mro-m-1-f26"). */
export const manageHref = (base: string, b: Pick<MyBooking, "turnId">) => `${base}/book/turn/${b.turnId}`;
