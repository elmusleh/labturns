"use server";

import { redirect } from "next/navigation";
import { invalidateScheduleCache } from "@/lib/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { notifyTeammatesOfChange, notifyWaitlistForBooking } from "@/lib/notify";
import { verifyToken } from "@/lib/tokens";

/** Frees a seat from a signed email link (no login). Re-verifies the token. */
export async function freeSeatFromLink(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const payload = verifyToken(token, env.appSecret());
  if (!payload || payload.a !== "manage") redirect("/login?error=link_invalid");
  const admin = createAdminClient();
  const [{ data: booking }, { data: members }] = await Promise.all([
    admin
      .from("bookings")
      .select("id, project_id, lab_id, status, turn:turns(session_id, ends_at)")
      .eq("id", payload.b)
      .single(),
    admin.from("booking_members").select("email").eq("booking_id", payload.b),
  ]);
  const turn = booking?.turn as unknown as { session_id: string; ends_at: string } | null;
  if (!booking || booking.status !== "active" || !turn || new Date(turn.ends_at) <= new Date()) {
    redirect(`/r/${token}?error=booking_not_found`);
  }
  await admin
    .from("bookings")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancel_reason: "user" })
    .eq("id", booking.id)
    .eq("status", "active");
  invalidateScheduleCache(booking.project_id);
  await Promise.all([
    notifyWaitlistForBooking(booking.id),
    notifyTeammatesOfChange(
      booking.id,
      (members ?? []).map((m) => m.email),
      "cancelled",
    ),
  ]);
  redirect(`/r/${token}?ok=cancelled`);
}

/** Removes a listed teammate from a team_unit booking via a signed 1-click email link (no login). */
export async function leaveTeamFromLink(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const payload = verifyToken(token, env.appSecret());
  if (!payload || payload.a !== "leave_team" || !payload.m) redirect("/login?error=link_invalid");
  const admin = createAdminClient();
  const { data: booking } = await admin.from("bookings").select("project_id").eq("id", payload.b).maybeSingle();
  await admin.from("booking_members").delete().eq("id", payload.m).eq("booking_id", payload.b);
  if (booking?.project_id) invalidateScheduleCache(booking.project_id);
  redirect(`/r/${token}?ok=team_left`);
}
