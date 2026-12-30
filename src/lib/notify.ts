import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { sendEmail, sendMany, type Email } from "@/lib/email/send";
import * as tpl from "@/lib/email/templates";
import { signToken } from "@/lib/tokens";
import { berlinDay, formatDay, formatRange, formatShortDay } from "@/lib/time";
import { projectLabel, projectShortName } from "@/lib/brand";
import { googleCalendarUrl } from "@/lib/ics";
import { groupDays, type ScheduleRow } from "@/lib/schedule";
import { filterEligibleWaitlist, isOfferedInSlot, maxFreeSeatsForHardware } from "@/lib/waitlist";

type ProjectRef = { id: string; project_slug: string; course_name: string; course_code: string; term_label: string; waitlist_enabled: boolean; notify_teammates?: boolean; coordinator_email: string | null; timezone: string };
type CourseRef = { id: string; slug: string; name: string; code: string; term_label: string | null; coordinator_email: string | null };
const PROJECT_REF = "project:projects(id, project_slug, course_name, course_code, term_label, waitlist_enabled, notify_teammates, coordinator_email, timezone)";
const COURSE_REF = "course:courses(id, slug, name, code, term_label, coordinator_email)";

function effectiveRef(p: ProjectRef | null | undefined, c: CourseRef | null | undefined): ProjectRef | null | undefined {
  if (!p || !c) return p;
  return {
    ...p,
    project_slug: c.slug,
    course_name: c.name,
    course_code: c.code || p.course_code,
    term_label: c.term_label ?? p.term_label,
    coordinator_email: c.coordinator_email ?? p.coordinator_email,
  };
}

/** "[MRO-M-1] …" subject, project/course in the footer, and per-course/lab Reply-To (works without a URL, e.g. in cron). */
function forProject(email: Email, p: ProjectRef | null | undefined, c?: CourseRef | null): Email {
  const eff = effectiveRef(p, c);
  return eff ? tpl.withProject(email, projectShortName(eff), projectLabel(eff), eff.coordinator_email) : email;
}
const projectHome = (p: ProjectRef | null | undefined, c?: CourseRef | null) => `${env.siteUrl()}/${effectiveRef(p, c)?.project_slug ?? ""}`;

type BookingRow = {
  id: string;
  user_id: string | null;
  course_id?: string | null;
  course?: CourseRef | null;
  turn: {
    starts_at: string; ends_at: string; letter: string | null;
    kit: { label: string; lab_group: { name: string; note: string | null } | null } | null;
    session: { room: string | null; id: string; project: ProjectRef | null } | null;
  } | null;
  lab: { title: string; code: string } | null;
};

const BOOKING_SELECT =
  `id, user_id, course_id, ${COURSE_REF}, turn:turns(starts_at, ends_at, letter, kit:kits(label, lab_group:lab_groups(name, note)), session:sessions(id, room, ${PROJECT_REF})), lab:labs(title, code)`;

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

/** Signed link a team_unit booker can share so teammates attach themselves as co-attendees on the turn. */
export function joinTeamUrl(bookingId: string, turnEndsAt: string): string {
  const exp = new Date(turnEndsAt).getTime();
  return `${env.siteUrl()}/claim/${signToken({ b: bookingId, a: "join_team", exp }, env.appSecret())}`;
}

/** Signed 1-click link letting a listed teammate remove themselves from a team booking without signing in. */
export function leaveTeamUrl(bookingId: string, memberId: string, turnEndsAt: string): string {
  const exp = new Date(turnEndsAt).getTime();
  return `${env.siteUrl()}/r/${signToken({ b: bookingId, a: "leave_team", m: memberId, exp }, env.appSecret())}`;
}

/** Loads teammate member rows (`booking_members`) for a list of booking IDs. */
async function membersForBookings(bookingIds: string[]): Promise<Map<string, { id: string; email: string }[]>> {
  const ids = [...new Set(bookingIds.filter(Boolean))];
  const map = new Map<string, { id: string; email: string }[]>();
  if (ids.length === 0) return map;
  const { data } = await createAdminClient()
    .from("booking_members")
    .select("id, booking_id, email")
    .in("booking_id", ids);
  for (const r of data ?? []) {
    const list = map.get(r.booking_id) ?? [];
    list.push({ id: r.id, email: r.email });
    map.set(r.booking_id, list);
  }
  return map;
}

/** Emails newly added teammates on a team_unit booking (respecting project.notify_teammates). */
export async function notifyTeammatesAdded(bookingId: string, memberIds: string[]): Promise<number> {
  if (memberIds.length === 0) return 0;
  const [b] = await loadBookings([bookingId]);
  const project = effectiveRef(b?.turn?.session?.project, b?.course);
  if (!b?.turn || !project || project.notify_teammates === false) return 0;
  const admin = createAdminClient();
  const [{ data: members }, ownerEmails] = await Promise.all([
    admin.from("booking_members").select("id, email").eq("booking_id", bookingId).in("id", memberIds),
    b.user_id ? emailsFor([b.user_id]) : Promise.resolve(new Map<string, string>()),
  ]);
  const ownerEmail = b.user_id ? ownerEmails.get(b.user_id) ?? null : null;
  const info = turnInfo(b);
  const viewUrl = `${env.siteUrl()}/${project.project_slug}/me`;
  const gUrl = googleCalendarUrl({
    start: b.turn.starts_at,
    end: b.turn.ends_at,
    summary: `${projectShortName(project) || "Lab"}: ${info.lab} (${info.kit})`,
    location: info.room,
    description: `Team booking (${ownerEmail ?? "teammate"}). View in LabTurns: ${viewUrl}`,
  });
  const messages = (members ?? []).map((m) =>
    forProject(
      tpl.teammateAdded(m.email, info, ownerEmail, viewUrl, leaveTeamUrl(bookingId, m.id, b.turn!.ends_at), gUrl),
      project,
    ),
  );
  return sendMany(messages);
}

/** Emails teammates when the primary booker cancels or moves their team_unit booking. */
export async function notifyTeammatesOfChange(
  oldBookingId: string,
  teammateEmails: string[],
  change: "cancelled" | "moved",
  newBookingId?: string,
): Promise<number> {
  const recipients = [...new Set(teammateEmails.map((e) => e.toLowerCase()).filter(Boolean))];
  if (recipients.length === 0) return 0;
  const [b] = await loadBookings([change === "moved" && newBookingId ? newBookingId : oldBookingId]);
  const project = effectiveRef(b?.turn?.session?.project, b?.course);
  if (!b?.turn || !project || project.notify_teammates === false) return 0;
  const targetUrl = change === "moved" ? `${env.siteUrl()}/${project.project_slug}/me` : projectHome(project);
  return sendMany(
    recipients.map((addr) => forProject(tpl.teammateBookingChanged(addr, turnInfo(b), change, targetUrl), project)),
  );
}

/** Emails the original booker when a teammate claims 1 seat from their multi-seat booking. */
export async function notifySeatClaimed(sourceBookingId: string, remainingSeats: number): Promise<void> {
  const [b] = await loadBookings([sourceBookingId]);
  if (!b?.user_id || !b.turn) return;
  const email = (await emailsFor([b.user_id])).get(b.user_id);
  if (email) {
    await sendEmail(forProject(tpl.seatClaimed(email, turnInfo(b), remainingSeats, manageUrl(b.id, b.turn.ends_at)), b.turn.session?.project, b.course));
  }
}

function turnInfo(b: BookingRow): tpl.TurnInfo {
  const tz = b.turn?.session?.project?.timezone;
  return {
    lab: (b.turn?.letter ? `Group ${b.turn.letter} · ` : "") + (b.turn?.kit?.lab_group?.name.split(" · ")[0] ?? b.lab?.title ?? "Lab"),
    kit: b.turn?.kit?.label ?? "unit",
    day: b.turn ? formatDay(b.turn.starts_at, tz) : "",
    time: b.turn ? formatRange(b.turn.starts_at, b.turn.ends_at, tz) : "",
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
  if (email) await sendEmail(forProject(tpl.bookingConfirmation(email, turnInfo(b), manageUrl(b.id, b.turn.ends_at)), b.turn.session?.project, b.course));
}

/** After a seat frees up: emails everyone waiting for that hardware/session/slot (excluding the person who freed it). */
export async function notifyWaitlistForBooking(bookingId: string, actorUserId?: string | null): Promise<number> {
  const { data } = await createAdminClient()
    .from("bookings")
    .select("user_id, turns!inner(session_id, starts_at, ends_at, kits!inner(lab_group_id))")
    .eq("id", bookingId)
    .single();
  const t = data?.turns as unknown as
    | { session_id: string; starts_at: string; ends_at: string; kits: { lab_group_id: string } }
    | undefined;
  if (!t) return 0;
  return notifyWaitlist(t.kits.lab_group_id, t.session_id, {
    slotStartsAt: t.starts_at,
    slotEndsAt: t.ends_at,
    excludeUserId: actorUserId ?? data?.user_id ?? null,
    reason: "freed",
  });
}

/**
 * Computes real free seats on one bench for (projectId, sessionId, hardwareId, optional slotStartsAt).
 * `offered` is false when the session (or slot) has no units of that hardware.
 */
export async function computeAvailableSeats(
  projectId: string,
  sessionId: string,
  hardwareId: string,
  slotStartsAt: string | null,
  tz?: string | null,
): Promise<{ maxFree: number; slotStartsAt: string | null; slotEndsAt: string | null; offered: boolean }> {
  const admin = createAdminClient();
  const { data: sess } = await admin.from("sessions").select("starts_at, ends_at, cancelled").eq("id", sessionId).maybeSingle();
  if (!sess || sess.cancelled || Date.parse(sess.ends_at) <= Date.now()) {
    return { maxFree: 0, slotStartsAt, slotEndsAt: null, offered: false };
  }
  const { data: rows } = await admin.rpc("public_schedule", {
    p_project_id: projectId,
    p_from: sess.starts_at,
    p_to: sess.ends_at,
  });
  const sessionRows = ((rows ?? []) as unknown as ScheduleRow[]).filter((r) => r.session_id === sessionId);
  const days = groupDays(sessionRows, Date.now(), tz);
  const slots = days[0]?.slots ?? [];

  if (slotStartsAt) {
    const targetMs = Date.parse(slotStartsAt);
    const slot = slots.find((s) => Date.parse(s.at) === targetMs);
    if (!slot) return { maxFree: 0, slotStartsAt, slotEndsAt: null, offered: false };
    return { maxFree: maxFreeSeatsForHardware(slot, hardwareId), slotStartsAt: slot.at, slotEndsAt: slot.end, offered: isOfferedInSlot(slot, hardwareId) };
  }

  let best = 0;
  let bestSlot: { at: string; end: string } | null = null;
  for (const s of slots) {
    const free = maxFreeSeatsForHardware(s, hardwareId);
    if (free > best) {
      best = free;
      bestSlot = { at: s.at, end: s.end };
    }
  }
  const offered = slots.some((s) => !s.ended && isOfferedInSlot(s, hardwareId));
  return { maxFree: best, slotStartsAt: bestSlot?.at ?? null, slotEndsAt: bestSlot?.end ?? null, offered };
}

/**
 * Emails eligible waitlist subscribers for a hardware type on a session / time slot.
 * Checks real availability, respects `slot_starts_at`, `min_seats`, self-exclusion, and 10-min cooldown,
 * and only stamps `notified_at` for recipients whose email actually succeeded.
 */
export async function notifyWaitlist(
  hardwareId: string,
  sessionId: string,
  opts?: {
    slotStartsAt?: string | null;
    slotEndsAt?: string | null;
    excludeUserId?: string | null;
    onlyNewSessions?: boolean;
    reason?: "freed" | "new_session" | "kit_restored";
  },
): Promise<number> {
  const admin = createAdminClient();
  const [{ data: waiting }, { data: hw }, { data: session }, { data: courseRows }] = await Promise.all([
    admin
      .from("waitlist")
      .select("id, user_id, course_id, lab_group_id, session_id, slot_starts_at, min_seats, notified_at")
      .eq("lab_group_id", hardwareId)
      .or(`session_id.eq.${sessionId},session_id.is.null`),
    admin.from("lab_groups").select(`name, project_id, ${PROJECT_REF}`).eq("id", hardwareId).single(),
    admin.from("sessions").select("starts_at, ends_at, project_id, cancelled, course_ids").eq("id", sessionId).single(),
    admin.from("courses").select("id, slug, name, code, term_label, coordinator_email").eq("project_id", (await admin.from("sessions").select("project_id").eq("id", sessionId).maybeSingle()).data?.project_id ?? ""),
  ]);
  const courseById = new Map<string, CourseRef>((courseRows ?? []).map((c) => [c.id, c]));
  const project = (hw as unknown as { project: ProjectRef | null } | null)?.project ?? null;
  if (!project || !project.waitlist_enabled || session?.project_id !== project.id || session?.cancelled) return 0;
  const lab = hw ? { title: hw.name.split(" · ")[0] } : null;
  if (!waiting?.length || !lab || !session || new Date(session.ends_at) <= new Date()) return 0;

  // Filter waiting rows whose course_id is eligible for this session.
  const sessCourseIds = (session as unknown as { course_ids?: string[] | null }).course_ids ?? null;
  const scopedWaiting = waiting.filter((w) => {
    const cid = (w as unknown as { course_id?: string | null }).course_id ?? null;
    if (!cid || !sessCourseIds) return true;
    return sessCourseIds.includes(cid);
  });
  if (scopedWaiting.length === 0) return 0;

  const avail = await computeAvailableSeats(project.id, sessionId, hardwareId, opts?.slotStartsAt ?? null, project.timezone);
  if (avail.maxFree <= 0) return 0;

  const eligible = filterEligibleWaitlist(scopedWaiting, {
    hardwareId,
    sessionId,
    slotStartsAt: avail.slotStartsAt,
    availableSeats: avail.maxFree,
    excludeUserId: opts?.excludeUserId ?? null,
    onlyNewSessions: opts?.onlyNewSessions ?? false,
  });
  if (eligible.length === 0) return 0;

  // Group eligible rows by user_id so each student gets at most 1 email per trigger.
  const rowsByUser = new Map<string, { ids: string[]; courseId: string | null }>();
  for (const w of eligible) {
    const cid = (w as unknown as { course_id?: string | null }).course_id ?? null;
    const prev = rowsByUser.get(w.user_id) ?? { ids: [], courseId: cid };
    prev.ids.push(w.id);
    if (!prev.courseId && cid) prev.courseId = cid;
    rowsByUser.set(w.user_id, prev);
  }
  const uniqueUserIds = [...rowsByUser.keys()];
  const emails = await emailsFor(uniqueUserIds);

  const tz = project.timezone;
  const slotStart = avail.slotStartsAt;
  const slotEnd = opts?.slotEndsAt ?? avail.slotEndsAt;
  const day = formatShortDay(slotStart ?? session.starts_at, tz);
  const time = slotStart && slotEnd && opts?.reason !== "new_session" ? formatRange(slotStart, slotEnd, tz) : undefined;

  const notifiedRowIds: string[] = [];
  let sent = 0;
  for (const uid of uniqueUserIds) {
    const addr = emails.get(uid);
    if (!addr) continue;
    const entry = rowsByUser.get(uid)!;
    const courseRef = entry.courseId ? courseById.get(entry.courseId) ?? null : null;
    const home = projectHome(project, courseRef);
    const url =
      slotStart && opts?.reason !== "new_session"
        ? `${home}/book/time?s=${encodeURIComponent(sessionId)}&at=${encodeURIComponent(slotStart)}`
        : `${home}#day-${berlinDay(session.starts_at, tz)}`;
    const email = forProject(
      tpl.waitlistOffer(addr, lab.title, day, url, {
        time,
        freeSeats: avail.maxFree,
        reason: opts?.reason ?? "freed",
      }),
      project,
      courseRef,
    );
    if (await sendEmail(email)) {
      sent++;
      notifiedRowIds.push(...entry.ids);
    }
  }
  if (notifiedRowIds.length > 0) {
    await admin.from("waitlist").update({ notified_at: new Date().toISOString() }).in("id", notifiedRowIds);
  }
  return sent;
}

/** Notifies "New sessions" waitlist subscribers when an admin adds a new session. */
export async function notifyWaitlistForNewSession(projectId: string, sessionId: string): Promise<number> {
  const admin = createAdminClient();
  const { data: groups } = await admin.from("lab_groups").select("id").eq("project_id", projectId);
  let total = 0;
  for (const g of groups ?? []) {
    total += await notifyWaitlist(g.id, sessionId, { onlyNewSessions: true, reason: "new_session" });
  }
  return total;
}

/** Notifies waitlist subscribers when an admin restores a broken hardware unit or increases unit count. */
export async function notifyWaitlistForRestoredHardware(projectId: string, hardwareId: string): Promise<number> {
  const admin = createAdminClient();
  const { data: sessions } = await admin
    .from("sessions")
    .select("id")
    .eq("project_id", projectId)
    .eq("cancelled", false)
    .gt("ends_at", new Date().toISOString())
    .order("starts_at")
    .limit(15);
  let total = 0;
  for (const s of sessions ?? []) {
    total += await notifyWaitlist(hardwareId, s.id, { reason: "kit_restored" });
  }
  return total;
}

/** Removes a user's matching waitlist entries after they successfully book that hardware/session/slot. */
export async function clearMatchingWaitlist(
  userId: string,
  projectId: string,
  hardwareId: string,
  sessionId: string,
  slotStartsAt?: string | null,
): Promise<void> {
  const admin = createAdminClient();
  const { data: rows } = await admin
    .from("waitlist")
    .select("id, session_id, slot_starts_at")
    .eq("user_id", userId)
    .eq("project_id", projectId)
    .eq("lab_group_id", hardwareId);
  if (!rows?.length) return;
  const targetMs = slotStartsAt ? Date.parse(slotStartsAt) : null;
  const toDelete = rows
    .filter((r) => {
      if (r.session_id === null) return true;
      if (r.session_id !== sessionId) return false;
      if (r.slot_starts_at === null) return true;
      return targetMs !== null && Date.parse(r.slot_starts_at) === targetMs;
    })
    .map((r) => r.id);
  if (toDelete.length > 0) {
    await admin.from("waitlist").delete().in("id", toDelete);
  }
}

export type EmailDeliveryResult = { attempted: number; sent: number; failed: number };

/** Emails students (and listed teammates) whose bookings staff cancelled, returning detailed delivery counts. */
export async function notifyStaffCancellationDetailed(
  bookingIds: string[],
  reason: tpl.StaffCancelReason,
  staffMessage?: string | null,
): Promise<EmailDeliveryResult> {
  const rows = (await loadBookings(bookingIds)).filter((b) => b.turn);
  const [emails, membersByBooking] = await Promise.all([
    emailsFor(rows.map((b) => b.user_id ?? "").filter(Boolean)),
    membersForBookings(rows.map((b) => b.id)),
  ]);
  const messages: Email[] = [];
  for (const b of rows) {
    const p = effectiveRef(b.turn?.session?.project, b.course);
    const recipients = new Set<string>();
    if (b.user_id) {
      const owner = emails.get(b.user_id);
      if (owner) recipients.add(owner.toLowerCase());
    }
    for (const m of membersByBooking.get(b.id) ?? []) recipients.add(m.email.toLowerCase());
    for (const to of recipients) {
      messages.push(forProject(tpl.bookingCancelledByStaff(to, turnInfo(b), reason, projectHome(p), staffMessage), p));
    }
  }
  const sent = await sendMany(messages);
  return { attempted: messages.length, sent, failed: messages.length - sent };
}

/** Emails students (and listed teammates) whose bookings staff cancelled (kit out of service / session cancelled or deleted / admin cancelled). */
export async function notifyStaffCancellation(
  bookingIds: string[],
  reason: tpl.StaffCancelReason,
  staffMessage?: string | null,
): Promise<number> {
  const res = await notifyStaffCancellationDetailed(bookingIds, reason, staffMessage);
  return res.sent;
}

/** Opt-in email to students (and listed teammates) when staff change a hardware type's booking mode while upcoming bookings exist. */
export async function notifyHardwareModeChanged(
  bookingIds: string[],
  newMode: "solo" | "team_unit" | "seats",
  seatsPerTurn: number,
  keptPrivate: boolean,
): Promise<EmailDeliveryResult> {
  if (bookingIds.length === 0) return { attempted: 0, sent: 0, failed: 0 };
  const rows = (await loadBookings(bookingIds)).filter((b) => b.turn);
  const [emails, membersByBooking] = await Promise.all([
    emailsFor(rows.map((b) => b.user_id ?? "").filter(Boolean)),
    membersForBookings(rows.map((b) => b.id)),
  ]);
  const messages: Email[] = [];
  for (const b of rows) {
    const p = effectiveRef(b.turn?.session?.project, b.course);
    const manageUrl = `${projectHome(p)}/me`;
    const recipients = new Set<string>();
    if (b.user_id) {
      const owner = emails.get(b.user_id);
      if (owner) recipients.add(owner.toLowerCase());
    }
    for (const m of membersByBooking.get(b.id) ?? []) recipients.add(m.email.toLowerCase());
    for (const to of recipients) {
      messages.push(forProject(tpl.hardwareModeChanged(to, turnInfo(b), newMode, seatsPerTurn, keptPrivate, manageUrl), p));
    }
  }
  const sent = await sendMany(messages);
  return { attempted: messages.length, sent, failed: messages.length - sent };
}

/** Emails a student (and listed teammates) when the lab coordinator moves their booking to another group at the same time/hardware. */
export async function notifyBookingMovedByStaff(
  bookingId: string,
  oldLetter: string | null,
  staffMessage?: string | null,
): Promise<EmailDeliveryResult> {
  const [b] = await loadBookings([bookingId]);
  if (!b?.turn) return { attempted: 0, sent: 0, failed: 0 };
  const [emails, membersByBooking] = await Promise.all([
    b.user_id ? emailsFor([b.user_id]) : Promise.resolve(new Map<string, string>()),
    membersForBookings([bookingId]),
  ]);
  const p = effectiveRef(b.turn.session?.project, b.course);
  const owner = b.user_id ? emails.get(b.user_id)?.toLowerCase() ?? null : null;
  const messages: Email[] = [];
  if (owner) {
    messages.push(
      forProject(tpl.bookingMovedByStaff(owner, turnInfo(b), oldLetter, manageUrl(b.id, b.turn!.ends_at), staffMessage), p),
    );
  }
  const viewUrl = p ? `${env.siteUrl()}/${p.project_slug}/me` : `${env.siteUrl()}/`;
  const seenTeammates = new Set<string>(owner ? [owner] : []);
  for (const m of membersByBooking.get(bookingId) ?? []) {
    const addr = m.email.toLowerCase();
    if (seenTeammates.has(addr)) continue;
    seenTeammates.add(addr);
    messages.push(forProject(tpl.bookingMovedByStaff(addr, turnInfo(b), oldLetter, viewUrl, staffMessage, true), p));
  }
  const sent = await sendMany(messages);
  return { attempted: messages.length, sent, failed: messages.length - sent };
}

/** Emails all students (and listed teammates) with upcoming active bookings in a session when its room changes. */
export async function notifySessionRoomChanged(sessionId: string, oldRoom: string | null): Promise<number> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("bookings")
    .select(`${BOOKING_SELECT}, turns!inner(session_id, ends_at)`)
    .eq("status", "active")
    .eq("turns.session_id", sessionId)
    .gt("turns.ends_at", new Date().toISOString());
  const rows = (data ?? []) as unknown as BookingRow[];
  if (rows.length === 0) return 0;
  const [emails, membersByBooking] = await Promise.all([
    emailsFor(rows.map((b) => b.user_id ?? "").filter(Boolean)),
    membersForBookings(rows.map((b) => b.id)),
  ]);
  const messages: Email[] = [];
  for (const b of rows) {
    if (!b.turn) continue;
    const p = effectiveRef(b.turn.session?.project, b.course);
    const owner = b.user_id ? emails.get(b.user_id)?.toLowerCase() ?? null : null;
    if (owner) {
      messages.push(forProject(tpl.bookingRoomChanged(owner, turnInfo(b), oldRoom, manageUrl(b.id, b.turn.ends_at)), p));
    }
    const viewUrl = p ? `${env.siteUrl()}/${p.project_slug}/me` : `${env.siteUrl()}/`;
    const seenTeammates = new Set<string>(owner ? [owner] : []);
    for (const m of membersByBooking.get(b.id) ?? []) {
      const addr = m.email.toLowerCase();
      if (seenTeammates.has(addr)) continue;
      seenTeammates.add(addr);
      messages.push(forProject(tpl.bookingRoomChanged(addr, turnInfo(b), oldRoom, viewUrl), p));
    }
  }
  return sendMany(messages);
}

/** Day-before reminders for turns starting between `from` and `to` (optionally scoped to project IDs). Idempotent via reminded_at. */
export async function sendReminders(from: Date, to: Date, projectIds?: string[]): Promise<number> {
  if (projectIds && projectIds.length === 0) return 0;
  const admin = createAdminClient();
  let bookingQuery = admin
    .from("bookings")
    .select(`${BOOKING_SELECT}, turns!inner(starts_at)`)
    .eq("status", "active")
    .is("reminded_at", null)
    .not("user_id", "is", null)
    .gte("turns.starts_at", from.toISOString())
    .lt("turns.starts_at", to.toISOString());
  let memberQuery = admin
    .from("booking_members")
    .select("id, booking_id, email, bookings!inner(status, turns!inner(starts_at))")
    .is("reminded_at", null)
    .eq("bookings.status", "active")
    .gte("bookings.turns.starts_at", from.toISOString())
    .lt("bookings.turns.starts_at", to.toISOString());
  if (projectIds) {
    bookingQuery = bookingQuery.in("project_id", projectIds);
    memberQuery = memberQuery.in("project_id", projectIds);
  }
  const [{ data }, { data: memberData }] = await Promise.all([bookingQuery, memberQuery]);
  const rows = (data ?? []) as unknown as BookingRow[];
  const emails = await emailsFor(rows.map((b) => b.user_id!));
  const remindedIds: string[] = [];
  for (const b of rows) {
    const addr = emails.get(b.user_id!);
    if (!addr || !b.turn) continue;
    const p = effectiveRef(b.turn.session?.project, b.course);
    const info = turnInfo(b);
    const mUrl = manageUrl(b.id, b.turn.ends_at);
    const gUrl = googleCalendarUrl({
      start: b.turn.starts_at,
      end: b.turn.ends_at,
      summary: `${projectShortName(p) || "Lab"}: ${info.lab} (${info.kit})`,
      location: info.room,
      description: `Manage booking: ${mUrl}`,
    });
    if (await sendEmail(forProject(tpl.reminder(addr, info, mUrl, gUrl), p))) {
      remindedIds.push(b.id);
    }
  }
  if (remindedIds.length > 0) {
    await admin.from("bookings").update({ reminded_at: new Date().toISOString() }).in("id", remindedIds);
  }

  // Also remind listed teammates on team_unit bookings.
  const memberRows = (memberData ?? []) as unknown as { id: string; booking_id: string; email: string }[];
  const remindedMemberIds: string[] = [];
  if (memberRows.length > 0) {
    const memberBookings = await loadBookings(memberRows.map((m) => m.booking_id));
    const bookingById = new Map(memberBookings.map((b) => [b.id, b]));
    for (const m of memberRows) {
      const b = bookingById.get(m.booking_id);
      const p = effectiveRef(b?.turn?.session?.project, b?.course);
      if (!b?.turn || !p) continue;
      const info = turnInfo(b);
      const viewUrl = `${env.siteUrl()}/${p.project_slug}/me`;
      const gUrl = googleCalendarUrl({
        start: b.turn.starts_at,
        end: b.turn.ends_at,
        summary: `${projectShortName(p) || "Lab"}: ${info.lab} (${info.kit})`,
        location: info.room,
        description: `Team booking. View in LabTurns: ${viewUrl}`,
      });
      if (await sendEmail(forProject(tpl.reminder(m.email, info, viewUrl, gUrl, true), p))) {
        remindedMemberIds.push(m.id);
      }
    }
    if (remindedMemberIds.length > 0) {
      await admin.from("booking_members").update({ reminded_at: new Date().toISOString() }).in("id", remindedMemberIds);
    }
  }

  return remindedIds.length + remindedMemberIds.length;
}
