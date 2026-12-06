"use server";

import { redirect } from "next/navigation";
import { invalidateScheduleCache } from "@/lib/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { notifyWaitlistForBooking } from "@/lib/notify";
import { verifyToken } from "@/lib/tokens";

/** Frees a seat from a signed email link (no login). Re-verifies the token. */
export async function freeSeatFromLink(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const payload = verifyToken(token, env.appSecret());
  if (!payload) redirect("/login?error=link_invalid");
  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select("id, project_id, lab_id, status, turn:turns(session_id, ends_at)")
    .eq("id", payload.b)
    .single();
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
  await notifyWaitlistForBooking(booking.id);
  redirect(`/r/${token}?ok=cancelled`);
}
