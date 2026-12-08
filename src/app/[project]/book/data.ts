import "server-only";
import { cache } from "react";
import { getUser } from "@/lib/auth";
import { getPublicSettings } from "@/lib/public";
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

export type MyBooking = {
  id: string;
  turnId: string;
  kitId: string;
  sessionId: string;
  /** Hardware type (lab group) id. */
  groupId: string;
  hardware: string;
  hardwareNote: string | null;
  kit: string;
  letter: string | null;
  starts_at: string;
  ends_at: string;
  room: string | null;
  kind: string;
  seats: number;
  open: boolean;
};

type BookingQueryRow = {
  id: string; kind: string; seats: number; open_to_join: boolean; turn_id: string;
  turns: { session_id: string; starts_at: string; ends_at: string; letter: string | null;
    kits: { id: string; label: string; lab_group_id: string; lab_groups: { name: string; note: string | null } };
    sessions: { room: string | null } };
};

const MY_SELECT =
  "id, kind, seats, open_to_join, turn_id, turns!inner(session_id, starts_at, ends_at, letter, kits!inner(id, label, lab_group_id, lab_groups!inner(name, note)), sessions!inner(room))";

function toMyBooking(b: BookingQueryRow): MyBooking {
  const hw = b.turns.kits.lab_groups.name;
  return {
    id: b.id, turnId: b.turn_id, kitId: b.turns.kits.id, sessionId: b.turns.session_id, groupId: b.turns.kits.lab_group_id,
    hardware: hw.includes(" · ") ? hw.slice(0, hw.indexOf(" · ")) : hw,
    hardwareNote: b.turns.kits.lab_groups.note,
    kit: b.turns.kits.label, letter: b.turns.letter,
    starts_at: b.turns.starts_at, ends_at: b.turns.ends_at, room: b.turns.sessions.room,
    kind: b.kind, seats: b.seats, open: b.open_to_join,
  };
}

/** Fetches all active bookings for the signed-in student in one query, split into upcoming and past. */
export const getMyAllBookings = cache(async (nowMs = Date.now()): Promise<{ upcoming: MyBooking[]; past: MyBooking[] }> => {
  const [project, user] = await Promise.all([getPublicSettings(), getUser()]);
  if (!project || !user) return { upcoming: [], past: [] };
  const supabase = await createClient();
  const { data } = await supabase
    .from("bookings")
    .select(MY_SELECT)
    .eq("user_id", user.id)
    .eq("project_id", project.id)
    .eq("status", "active");
  const all = ((data ?? []) as unknown as BookingQueryRow[]).map(toMyBooking).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const upcoming: MyBooking[] = [];
  const past: MyBooking[] = [];
  for (const b of all) {
    if (Date.parse(b.ends_at) > nowMs) upcoming.push(b);
    else past.push(b);
  }
  return { upcoming, past };
});

/** The signed-in student's active bookings in the project in the URL (RLS: own rows only), upcoming or past. */
export const getMyBookings = cache(async (scope: "upcoming" | "past" = "upcoming"): Promise<MyBooking[]> => {
  const [project, user] = await Promise.all([getPublicSettings(), getUser()]);
  if (!project || !user) return [];
  const supabase = await createClient();
  const q = supabase.from("bookings").select(MY_SELECT).eq("user_id", user.id).eq("project_id", project.id).eq("status", "active");
  const nowIso = new Date().toISOString();
  const { data } = await (scope === "upcoming" ? q.gt("turns.ends_at", nowIso) : q.lte("turns.ends_at", nowIso));
  return ((data ?? []) as unknown as BookingQueryRow[]).map(toMyBooking).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
});

export const getMyUpcoming = () => getMyBookings("upcoming");

/** Link to a booking's Manage page inside the project at `base` ("/mro-m-1-f26"). */
export const manageHref = (base: string, b: Pick<MyBooking, "turnId">) => `${base}/book/turn/${b.turnId}`;
