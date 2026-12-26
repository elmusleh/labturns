"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { extractEmails, hasPlusAlias, isAllowedForProject } from "@/lib/domain";
import { env } from "@/lib/env";
import { getLabAccess } from "@/lib/public";
import { ruleCode } from "@/lib/errors";
import {
  clearMatchingWaitlist,
  computeAvailableSeats,
  notifyTeammatesAdded,
  notifyTeammatesOfChange,
  notifyWaitlistForBooking,
  sendBookingConfirmation,
} from "@/lib/notify";
import { createAdminClient } from "@/lib/supabase/admin";
import { invalidateRelatedSchedules } from "@/lib/shared-labs";
import { topUpSeriesForSession } from "@/lib/series";
import { projectPath, rememberProject, requireProject } from "@/lib/project";

const uuid = z.uuid();
const back = (path: string, params: Record<string, string>) => {
  const hashIdx = path.indexOf("#");
  const basePath = hashIdx >= 0 ? path.slice(0, hashIdx) : path;
  const hash = hashIdx >= 0 ? path.slice(hashIdx) : "";
  const q = new URLSearchParams(params).toString();
  return `${basePath}${basePath.includes("?") ? "&" : "?"}${q}${hash}`;
};
/** A same-site return path from the form; the project's My bookings page otherwise. */
const safeReturn = async (v: FormDataEntryValue | null) => {
  const s = String(v ?? "");
  return s.startsWith("/") && !s.startsWith("//") ? s : projectPath("/me");
};

/** The session must belong to the project in the URL or be shared with it via session_shares. */
async function resolveSessionProject(sessionId: string): Promise<{ ok: boolean; hostProjectId: string | null }> {
  const project = await requireProject();
  const supabase = await createClient();
  const { data: own } = await supabase
    .from("sessions")
    .select("project_id")
    .eq("id", sessionId)
    .eq("project_id", project.id)
    .maybeSingle();
  if (own) return { ok: true, hostProjectId: own.project_id };
  const { data: shared } = await supabase
    .from("session_shares")
    .select("host_project_id")
    .eq("session_id", sessionId)
    .eq("partner_project_id", project.id)
    .maybeSingle();
  if (shared) return { ok: true, hostProjectId: shared.host_project_id };
  return { ok: false, hostProjectId: null };
}

const bookingFields = z.object({
  sessionId: uuid,
  at: z.iso.datetime({ offset: true }),
  letter: z.string().regex(/^[A-Z]{1,2}$/),
  hardwareId: uuid,
  kitId: uuid.or(z.literal("")).default(""),
  seats: z.coerce.number().int().min(1).max(50).default(1),
});

/**
 * Book group `letter` at one time with a hardware type for 1–5 people. An empty group
 * takes a free unit of that hardware; a booked group keeps its hardware. Groups stay open
 * until 5. Then open the manage page, the one place to change the booking.
 */
export async function bookGroup(formData: FormData) {
  const user = await requireUser();
  const parsed = bookingFields.safeParse(Object.fromEntries(formData));
  const ret = await safeReturn(formData.get("return"));
  if (!parsed.success) redirect(back(ret, { error: "unknown" }));
  const d = parsed.data;
  const sessionCheck = await resolveSessionProject(d.sessionId);
  if (!sessionCheck.ok) redirect(await projectPath("/?error=turn_not_found"));

  const project = await requireProject();
  const supabase = await createClient();
  const bookingArgs = {
    p_session_id: d.sessionId,
    p_starts_at: d.at,
    p_letter: d.letter,
    p_group_id: d.hardwareId,
    p_kind: d.seats > 1 ? "team" : "solo",
    p_seats: d.seats,
    p_open: true,
    p_via_project_id: project.id,
  };
  const result = d.kitId
    ? await supabase.rpc("book_group_selected", { ...bookingArgs, p_kit_id: d.kitId })
    : await supabase.rpc("book_group", bookingArgs);
  const { data: bookingId, error } = result;
  if (error) redirect(back(ret, { error: ruleCode(error) }));
  await rememberProject(project.id, user.id);
  await clearMatchingWaitlist(user.id, sessionCheck.hostProjectId ?? project.id, d.hardwareId, d.sessionId, d.at);

  // Optional teammate emails submitted during a team_unit booking.
  const rawTeammates = String(formData.get("teammates") ?? "").trim();
  let skippedTeammates = 0;
  if (rawTeammates && bookingId) {
    const { valid, invalid } = extractEmails(rawTeammates);
    skippedTeammates += invalid.length;
    const addedMemberIds: string[] = [];
    for (const email of valid.slice(0, 20)) {
      if (email === user.email.toLowerCase()) continue;
      const { data: memberId, error: memberErr } = await supabase.rpc("add_booking_member", {
        p_booking_id: bookingId,
        p_email: email,
      });
      if (memberErr || !memberId) skippedTeammates += 1;
      else addedMemberIds.push(memberId);
    }
    if (addedMemberIds.length > 0) {
      await notifyTeammatesAdded(bookingId, addedMemberIds);
    }
  }

  const added = await topUpSeriesForSession(d.sessionId);
  await invalidateRelatedSchedules(project.id, {
    sessionId: d.sessionId,
    labGroupId: d.hardwareId,
    includeDirectory: added > 0,
  });
  await sendBookingConfirmation(bookingId);
  const okCode =
    skippedTeammates > 0
      ? "booked_teammates_skipped"
      : env.sendBookingConfirmations()
        ? "booked_emailed"
        : "booked";
  const { data: b } = await supabase.from("bookings").select("turn_id").eq("id", bookingId).single();
  redirect(await projectPath(b ? `/book/turn/${b.turn_id}?ok=${okCode}` : `/me?ok=${okCode}`));
}

/** Move a booking to another time, group or hardware in one step (the old one is kept if the move fails). */
export async function moveBooking(formData: FormData) {
  const user = await requireUser();
  const parsed = bookingFields.extend({ moveId: uuid }).safeParse(Object.fromEntries(formData));
  const ret = await safeReturn(formData.get("return"));
  if (!parsed.success) redirect(back(ret, { error: "unknown" }));
  const d = parsed.data;
  const sessionCheck = await resolveSessionProject(d.sessionId);
  if (!sessionCheck.ok) redirect(await projectPath("/?error=turn_not_found"));

  const project = await requireProject();
  const supabase = await createClient();
  const { data: oldMembers } = await createAdminClient()
    .from("booking_members")
    .select("email")
    .eq("booking_id", d.moveId);
  const { data: bookingId, error } = await supabase.rpc("move_booking", {
    p_booking_id: d.moveId,
    p_session_id: d.sessionId,
    p_starts_at: d.at,
    p_letter: d.letter,
    p_group_id: d.hardwareId,
    p_via_project_id: project.id,
  });
  if (error) redirect(back(ret, { error: ruleCode(error) }));
  const added = await topUpSeriesForSession(d.sessionId);
  await invalidateRelatedSchedules(project.id, {
    sessionId: d.sessionId,
    labGroupId: d.hardwareId,
    includeDirectory: added > 0,
  });
  await clearMatchingWaitlist(user.id, sessionCheck.hostProjectId ?? project.id, d.hardwareId, d.sessionId, d.at);
  const { data: carriedMembers } = bookingId
    ? await createAdminClient().from("booking_members").select("email").eq("booking_id", bookingId)
    : { data: [] };
  const carriedSet = new Set((carriedMembers ?? []).map((m) => m.email.toLowerCase()));
  const oldList = (oldMembers ?? []).map((m) => m.email.toLowerCase());
  const retained = oldList.filter((e) => carriedSet.has(e));
  const dropped = oldList.filter((e) => !carriedSet.has(e));
  await Promise.all([
    notifyWaitlistForBooking(d.moveId, user.id),
    retained.length > 0
      ? notifyTeammatesOfChange(d.moveId, retained, "moved", bookingId ?? undefined)
      : Promise.resolve(),
    dropped.length > 0
      ? notifyTeammatesOfChange(d.moveId, dropped, "cancelled")
      : Promise.resolve(),
  ]);
  const { data: b } = await supabase.from("bookings").select("turn_id").eq("id", bookingId).single();
  redirect(await projectPath(b ? `/book/turn/${b.turn_id}?ok=moved` : "/me?ok=moved"));
}

/** Change the physical unit for a private booking without changing its time or group. */
export async function changeBookingUnit(formData: FormData) {
  await requireUser();
  const parsed = z.object({ bookingId: uuid, kitId: z.union([uuid, z.literal("")]) }).safeParse(Object.fromEntries(formData));
  const ret = await safeReturn(formData.get("return"));
  if (!parsed.success) redirect(back(ret, { error: "unknown" }));
  const supabase = await createClient();
  const { error } = await supabase.rpc("change_booking_unit", {
    p_booking_id: parsed.data.bookingId,
    p_kit_id: parsed.data.kitId,
  });
  if (error) redirect(back(ret, { error: ruleCode(error) }));
  const project = await requireProject();
  await invalidateRelatedSchedules(project.id);
  const { data: updated } = await supabase.from("bookings").select("turn_id").eq("id", parsed.data.bookingId).maybeSingle();
  redirect(updated ? await projectPath(`/book/turn/${updated.turn_id}?ok=unit_updated`) : back(ret, { ok: "unit_updated" }));
}

/** Change how many people a booking is for (1 = just me). */
export async function updateBooking(formData: FormData) {
  const user = await requireUser();
  const parsed = z.object({ bookingId: uuid, seats: z.coerce.number().int().min(1).max(50) }).safeParse(Object.fromEntries(formData));
  const ret = await safeReturn(formData.get("return"));
  if (!parsed.success) redirect(back(ret, { error: "unknown" }));
  const supabase = await createClient();
  const { data: before } = await supabase
    .from("bookings")
    .select("seats, turn:turns(session_id)")
    .eq("id", parsed.data.bookingId)
    .maybeSingle();
  const { error } = await supabase.rpc("update_booking", {
    p_booking_id: parsed.data.bookingId,
    p_seats: parsed.data.seats,
    p_open: true,
  });
  if (error) redirect(back(ret, { error: ruleCode(error) }));
  const project = await requireProject();
  let added = 0;
  if (before && parsed.data.seats < before.seats) {
    await notifyWaitlistForBooking(parsed.data.bookingId, user.id);
  } else if (before && parsed.data.seats > before.seats) {
    const sid = (before.turn as unknown as { session_id: string } | null)?.session_id;
    if (sid) added = await topUpSeriesForSession(sid);
  }
  await invalidateRelatedSchedules(project.id, { includeDirectory: added > 0 });
  redirect(back(ret, { ok: "updated" }));
}

export async function cancelBooking(formData: FormData) {
  const user = await requireUser();
  const id = uuid.safeParse(formData.get("bookingId"));
  const ret = await safeReturn(formData.get("return"));
  if (!id.success) redirect(back(ret, { error: "unknown" }));
  const supabase = await createClient();
  const { data: oldMembers } = await createAdminClient()
    .from("booking_members")
    .select("email")
    .eq("booking_id", id.data);
  const { data: cancelledInfo, error } = await supabase.rpc("cancel_booking", { p_booking_id: id.data });
  if (error) redirect(back(ret, { error: ruleCode(error) }));
  await invalidateRelatedSchedules((await requireProject()).id, { sessionId: cancelledInfo?.[0]?.session_id ?? null });
  await Promise.all([
    notifyWaitlistForBooking(id.data, user.id),
    notifyTeammatesOfChange(
      id.data,
      (oldMembers ?? []).map((m) => m.email),
      "cancelled",
    ),
  ]);
  redirect(back(ret, { ok: "cancelled" }));
}

/** Add one or more teammate emails to an active team_unit booking from Manage booking. */
export async function addBookingTeammate(formData: FormData) {
  const user = await requireUser();
  const bookingId = uuid.safeParse(formData.get("bookingId"));
  const ret = await safeReturn(formData.get("return"));
  if (!bookingId.success) redirect(back(ret, { error: "unknown" }));
  const raw = String(formData.get("email") ?? "").trim();
  const { valid, invalid } = extractEmails(raw);
  if (valid.length === 0) {
    const hasAlias = invalid.some((s) => hasPlusAlias(s));
    redirect(back(ret, { error: hasAlias ? "email_alias_not_allowed" : "invalid_email" }));
  }

  const supabase = await createClient();
  const addedIds: string[] = [];
  let firstError: string | null = null;
  let skipped = invalid.length;
  for (const email of valid.slice(0, 10)) {
    const { data: memberId, error } = await supabase.rpc("add_booking_member", {
      p_booking_id: bookingId.data,
      p_email: email,
    });
    if (error) {
      skipped += 1;
      if (!firstError) firstError = ruleCode(error);
    } else if (memberId) {
      addedIds.push(memberId);
    }
  }
  if (addedIds.length === 0) {
    redirect(back(ret, { error: firstError ?? "unknown" }));
  }
  if (user) await notifyTeammatesAdded(bookingId.data, addedIds);
  redirect(back(ret, { ok: skipped > 0 ? "teammate_added_some_skipped" : "teammate_added" }));
}

/** Remove a teammate from a booking (owner removes teammate, or teammate leaves on their own). */
export async function removeBookingTeammate(formData: FormData) {
  await requireUser();
  const memberId = uuid.safeParse(formData.get("memberId"));
  const selfLeave = formData.get("selfLeave") === "yes";
  const ret = await safeReturn(formData.get("return"));
  if (!memberId.success) redirect(back(ret, { error: "unknown" }));
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_booking_member", { p_member_id: memberId.data });
  if (error) redirect(back(ret, { error: ruleCode(error) }));
  redirect(back(ret, { ok: selfLeave ? "team_left" : "teammate_removed" }));
}

/**
 * Waitlist ("Notify me") for a hardware type on:
 * - a specific time slot (`sessionId` + `slotAt`),
 * - any time in a specific session (`sessionId`, empty `slotAt`), or
 * - any newly opened/freed upcoming session (`sessionId = "any"`).
 * Optionally requires at least `minSeats` seats free on one bench.
 */
export async function joinWaitlist(formData: FormData) {
  const user = await requireUser();
  const parsed = z
    .object({
      hardwareId: uuid,
      sessionId: z.union([uuid, z.literal("any")]),
      slotAt: z.string().optional().default(""),
      minSeats: z.coerce.number().int().min(1).max(20).optional().default(1),
    })
    .safeParse(Object.fromEntries(formData));
  const ret = await safeReturn(formData.get("return"));
  if (!parsed.success) redirect(back(ret, { error: "unknown" }));

  const project = await requireProject();
  if (!project.waitlist_enabled || project.status !== "open") redirect(back(ret, { error: project.status !== "open" ? "project_closed" : "unknown" }));
  if (!isAllowedForProject(user.email, project.allowed_domains, user.isAdmin)) {
    redirect(back(ret, { error: "domain_not_allowed" }));
  }
  if (project.access_mode === "invite_only") {
    const access = await getLabAccess(project.id);
    if (!access.staff && !access.invited) redirect(back(ret, { error: "invite_required" }));
  }
  const supabase = await createClient();
  const sessionId = parsed.data.sessionId === "any" ? null : parsed.data.sessionId;
  let targetProjectId = project.id;
  if (sessionId) {
    const sc = await resolveSessionProject(sessionId);
    if (!sc.ok || !sc.hostProjectId) redirect(back(ret, { error: "unknown" }));
    targetProjectId = sc.hostProjectId;
  }

  // The hardware type must belong to this project (or the host project of a shared session).
  const { data: ownHardware } = await supabase
    .from("lab_groups")
    .select("seats_per_turn")
    .eq("id", parsed.data.hardwareId)
    .eq("project_id", targetProjectId)
    .maybeSingle();
  if (!ownHardware) redirect(back(ret, { error: "unknown" }));

  let slotStartsAt: string | null = null;
  if (sessionId && parsed.data.slotAt.trim()) {
    const ms = Date.parse(parsed.data.slotAt);
    if (!Number.isNaN(ms)) slotStartsAt = new Date(ms).toISOString();
  }
  // Never wait for more seats than one group of this hardware holds.
  const minSeats = Math.max(1, Math.min(ownHardware!.seats_per_turn, parsed.data.minSeats));

  // Alerts only make sense for something that is actually full: refuse when seats are free or the hardware isn't offered.
  if (sessionId) {
    const avail = await computeAvailableSeats(targetProjectId, sessionId, parsed.data.hardwareId, slotStartsAt, project.timezone);
    if (!avail.offered) redirect(back(ret, { error: "waitlist_not_offered" }));
    if (avail.maxFree >= minSeats) redirect(back(ret, { error: "waitlist_seats_free" }));
  }

  let existingQuery = supabase
    .from("waitlist")
    .select("id")
    .eq("user_id", user.id)
    .eq("project_id", targetProjectId)
    .eq("lab_group_id", parsed.data.hardwareId);
  existingQuery = sessionId ? existingQuery.eq("session_id", sessionId) : existingQuery.is("session_id", null);
  existingQuery = slotStartsAt ? existingQuery.eq("slot_starts_at", slotStartsAt) : existingQuery.is("slot_starts_at", null);
  const existing = await existingQuery.maybeSingle();

  if (existing.data) {
    await supabase.from("waitlist").update({ min_seats: minSeats }).eq("id", existing.data.id);
  } else {
    const { error } = await supabase.from("waitlist").insert({
      project_id: targetProjectId,
      user_id: user.id,
      lab_group_id: parsed.data.hardwareId,
      session_id: sessionId,
      slot_starts_at: slotStartsAt,
      min_seats: minSeats,
    });
    if (error && error.code !== "23505") redirect(back(ret, { error: "unknown" }));
  }
  redirect(back(ret, { ok: "waitlisted" }));
}

export async function leaveWaitlist(formData: FormData) {
  await requireUser();
  const id = uuid.safeParse(formData.get("waitlistId"));
  const ret = await safeReturn(formData.get("return"));
  if (!id.success) redirect(back(ret, { error: "unknown" }));
  const supabase = await createClient();
  await supabase.from("waitlist").delete().eq("id", id.data);
  redirect(back(ret, { ok: "unwaitlisted" }));
}
