"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { invalidateScheduleCache } from "@/lib/cache";
import { env } from "@/lib/env";
import { ruleCode } from "@/lib/errors";
import { notifySeatClaimed, sendBookingConfirmation } from "@/lib/notify";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { verifyToken } from "@/lib/tokens";
import { bookingProjectPath } from "@/lib/project";

/** Claims 1 seat from a teammate's multi-seat booking into the signed-in student's own booking. */
export async function claimSeatAction(formData: FormData) {
  await requireUser();
  const token = String(formData.get("token") ?? "");
  const payload = verifyToken(token, env.appSecret());
  if (!payload || payload.a !== "claim") {
    redirect(`/claim/${encodeURIComponent(token)}?error=booking_not_found`);
  }

  const supabase = await createClient();
  const { data: newBookingId, error } = await supabase.rpc("claim_seat", { p_booking_id: payload.b });
  if (error || !newBookingId) {
    redirect(`/claim/${encodeURIComponent(token)}?error=${ruleCode(error)}`);
  }

  const admin = createAdminClient();
  const [{ data: src }, { data: created }] = await Promise.all([
    admin.from("bookings").select("seats, project_id").eq("id", payload.b).maybeSingle(),
    admin.from("bookings").select("turn_id").eq("id", newBookingId).maybeSingle(),
  ]);
  if (src?.project_id) invalidateScheduleCache(src.project_id);

  await Promise.all([
    sendBookingConfirmation(newBookingId),
    src ? notifySeatClaimed(payload.b, src.seats) : Promise.resolve(),
  ]);

  const base = await bookingProjectPath(payload.b);
  redirect(`${base}${created ? `/book/turn/${created.turn_id}?ok=claimed` : "/me?ok=claimed"}`);
}
