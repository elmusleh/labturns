import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { sendEmail, sendMany, type Email } from "@/lib/email/send";
import * as tpl from "@/lib/email/templates";
import { signToken } from "@/lib/tokens";
import { berlinDay, formatDay, formatRange, formatShortDay } from "@/lib/time";
import { projectLabel, projectShortName } from "@/lib/brand";

type ProjectRef = { id: string; project_slug: string; course_name: string; course_code: string; term_label: string; waitlist_enabled: boolean; coordinator_email: string | null };
const PROJECT_REF = "project:projects(id, project_slug, course_name, course_code, term_label, waitlist_enabled, coordinator_email)";

/** "[MRO-M-1] …" subject, project in the footer, and per-lab Reply-To (works without a URL, e.g. in cron). */
function forProject(email: Email, p: ProjectRef | null | undefined): Email {
  return p ? tpl.withProject(email, projectShortName(p), projectLabel(p), p.coordinator_email) : email;
}
const projectHome = (p: ProjectRef | null | undefined) => `${env.siteUrl()}/${p?.project_slug ?? ""}`;

type BookingRow = {
  id: string;
  user_id: string | null;
  turn: {
    starts_at: string; ends_at: string; letter: string | null;
    kit: { label: string; lab_group: { name: string; note: string | null } | null } | null;
    session: { room: string | null; id: string; project: ProjectRef | null } | null;
  } | null;
  lab: { title: string; code: string } | null;
};

const BOOKING_SELECT =
  `id, user_id, turn:turns(starts_at, ends_at, letter, kit:kits(label, lab_group:lab_groups(name, note)), session:sessions(id, room, ${PROJECT_REF})), lab:labs(title, code)`;

/** Signed link that lets a student view or free their seat without logging in. */
export function manageUrl(bookingId: string, turnEndsAt: string): string {
  const exp = new Date(turnEndsAt).getTime();
  return `${env.siteUrl()}/r/${signToken({ b: bookingId, a: "manage", exp }, env.appSecret())}`;
}

/** Signed link a team booker can share in WhatsApp so teammates can claim 1 seat as their own. */
export function claimUrl(bookingId: string, turnEndsAt: string): string {
  const exp = new Date(turnEndsAt).getTime();
  return `${env.siteUrl()}/claim/${signToken({ b: bookingId, a: "claim", exp }, env.appSecret())}`;
}

/** Emails the original booker when a teammate claims 1 seat from their multi-seat booking. */
export async function notifySeatClaimed(sourceBookingId: string, remainingSeats: number): Promise<void> {
  const [b] = await loadBookings([sourceBookingId]);
  if (!b?.user_id || !b.turn) return;
  const email = (await emailsFor([b.user_id])).get(b.user_id);
  if (email) {
    await sendEmail(forProject(tpl.seatClaimed(email, turnInfo(b), remainingSeats, manageUrl(b.id, b.turn.ends_at)), b.turn.session?.project));
  }
}

function turnInfo(b: BookingRow): tpl.TurnInfo {
  return {
    lab: (b.turn?.letter ? `Group ${b.turn.letter} · ` : "") + (b.turn?.kit?.lab_group?.name.split(" · ")[0] ?? b.lab?.title ?? "Lab"),
    kit: b.turn?.kit?.label ?? "unit",
    day: b.turn ? formatDay(b.turn.starts_at) : "",
    time: b.turn ? formatRange(b.turn.starts_at, b.turn.ends_at) : "",
    room: b.turn?.session?.room ?? null,
    note: b.turn?.kit?.lab_group?.note ?? null,
  };
}

async function emailsFor(userIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const { data } = await createAdminClient().rpc("emails_for_users", { p_ids: ids });
  return new Map((data ?? []).map((r) => [r.user_id, r.email]));
}

export async function loadBookings(ids: string[]): Promise<BookingRow[]> {
  if (ids.length === 0) return [];
  const { data } = await createAdminClient().from("bookings").select(BOOKING_SELECT).in("id", ids);
  return (data ?? []) as unknown as BookingRow[];
}

export async function sendBookingConfirmation(bookingId: string): Promise<void> {
  if (!env.sendBookingConfirmations()) return;
  const [b] = await loadBookings([bookingId]);
  if (!b?.user_id || !b.turn) return;
  const email = (await emailsFor([b.user_id])).get(b.user_id);
  if (email) await sendEmail(forProject(tpl.bookingConfirmation(email, turnInfo(b), manageUrl(b.id, b.turn.ends_at)), b.turn.session?.project));
}

/** After a seat frees up: emails everyone waiting for that hardware in that session (first to book wins). */
export async function notifyWaitlistForBooking(bookingId: string): Promise<number> {
  const { data } = await createAdminClient()
    .from("bookings").select("turns!inner(session_id, kits!inner(lab_group_id))").eq("id", bookingId).single();
  const t = data?.turns as unknown as { session_id: string; kits: { lab_group_id: string } } | undefined;
  return t ? notifyWaitlist(t.kits.lab_group_id, t.session_id) : 0;
}

/** Emails everyone waiting for this hardware in this session OR any upcoming session (first to book wins). */
export async function notifyWaitlist(hardwareId: string, sessionId: string): Promise<number> {
  const admin = createAdminClient();
  const [{ data: waiting }, { data: hw }, { data: session }] = await Promise.all([
    admin
      .from("waitlist")
      .select("id, user_id, notified_at")
      .eq("lab_group_id", hardwareId)
      .or(`session_id.eq.${sessionId},session_id.is.null`),
    admin.from("lab_groups").select(`name, project_id, ${PROJECT_REF}`).eq("id", hardwareId).single(),
    admin.from("sessions").select("starts_at, ends_at, project_id").eq("id", sessionId).single(),
  ]);
  const project = (hw as unknown as { project: ProjectRef | null } | null)?.project ?? null;
  if (!project || !project.waitlist_enabled || session?.project_id !== project.id) return 0;
  const lab = hw ? { title: hw.name.split(" · ")[0] } : null;
  if (!waiting?.length || !lab || !session || new Date(session.ends_at) < new Date()) return 0;

  // Anti-spam cooldown: skip alerts already emailed in the last 10 minutes, and send at most one email per student.
  const cutoff = Date.now() - 10 * 60_000;
  const eligible = waiting.filter((w) => !w.notified_at || Date.parse(w.notified_at) < cutoff);
  if (eligible.length === 0) return 0;

  const uniqueUserIds = [...new Set(eligible.map((w) => w.user_id))];
  const emails = await emailsFor(uniqueUserIds);
  const url = `${projectHome(project)}#day-${berlinDay(session.starts_at)}`;
  const day = formatShortDay(session.starts_at);
  const messages: Email[] = uniqueUserIds
    .map((uid) => emails.get(uid))
    .filter((e): e is string => Boolean(e))
    .map((e) => forProject(tpl.waitlistOffer(e, lab.title, day, url), project));
  const sent = await sendMany(messages);
  await admin.from("waitlist").update({ notified_at: new Date().toISOString() }).in("id", eligible.map((w) => w.id));
  return sent;
}

/** Emails students whose bookings staff cancelled (kit out of service / session cancelled or deleted / admin cancelled). */
export async function notifyStaffCancellation(bookingIds: string[], reason: tpl.StaffCancelReason): Promise<number> {
  const rows = (await loadBookings(bookingIds)).filter((b) => b.user_id && b.turn);
  const emails = await emailsFor(rows.map((b) => b.user_id!));
  const messages = rows
    .map((b) => {
      const to = emails.get(b.user_id!);
      const p = b.turn?.session?.project;
      return to ? forProject(tpl.bookingCancelledByStaff(to, turnInfo(b), reason, projectHome(p)), p) : null;
    })
    .filter((m): m is Email => m !== null);
  return sendMany(messages);
}

/** Emails a student when the lab coordinator moves their booking to another group at the same time/hardware. */
export async function notifyBookingMovedByStaff(bookingId: string, oldLetter: string | null): Promise<void> {
  const [b] = await loadBookings([bookingId]);
  if (!b?.user_id || !b.turn) return;
  const email = (await emailsFor([b.user_id])).get(b.user_id);
  if (email) {
    await sendEmail(forProject(tpl.bookingMovedByStaff(email, turnInfo(b), oldLetter, manageUrl(b.id, b.turn.ends_at)), b.turn.session?.project));
  }
}

/** Emails all students with upcoming active bookings in a session when its room changes. */
export async function notifySessionRoomChanged(sessionId: string, oldRoom: string | null): Promise<number> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("bookings")
    .select(`${BOOKING_SELECT}, turns!inner(session_id, ends_at)`)
    .eq("status", "active")
    .eq("turns.session_id", sessionId)
    .not("user_id", "is", null)
    .gt("turns.ends_at", new Date().toISOString());
  const rows = (data ?? []) as unknown as BookingRow[];
  if (rows.length === 0) return 0;
  const emails = await emailsFor(rows.map((b) => b.user_id!));
  const messages = rows
    .map((b) => {
      const to = emails.get(b.user_id!);
      if (!to || !b.turn) return null;
      return forProject(tpl.bookingRoomChanged(to, turnInfo(b), oldRoom, manageUrl(b.id, b.turn.ends_at)), b.turn.session?.project);
    })
    .filter((m): m is Email => m !== null);
  return sendMany(messages);
}

/** Day-before reminders (every project) for turns starting between `from` and `to`. Idempotent via reminded_at. */
export async function sendReminders(from: Date, to: Date): Promise<number> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("bookings")
    .select(`${BOOKING_SELECT}, turns!inner(starts_at)`)
    .eq("status", "active")
    .is("reminded_at", null)
    .not("user_id", "is", null)
    .gte("turns.starts_at", from.toISOString())
    .lt("turns.starts_at", to.toISOString());
  const rows = (data ?? []) as unknown as BookingRow[];
  const emails = await emailsFor(rows.map((b) => b.user_id!));
  let sent = 0;
  for (const b of rows) {
    const addr = emails.get(b.user_id!);
    if (!addr || !b.turn) continue;
    if (await sendEmail(forProject(tpl.reminder(addr, turnInfo(b), manageUrl(b.id, b.turn.ends_at)), b.turn.session?.project))) {
      sent++;
      await admin.from("bookings").update({ reminded_at: new Date().toISOString() }).eq("id", b.id);
    }
  }
  return sent;
}
