"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { invalidateScheduleCache } from "@/lib/cache";
import { notifyWaitlistForBooking } from "@/lib/notify";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { projectPath } from "@/lib/project";

/**
 * GDPR self-service account deletion: cancels upcoming bookings in every project (notifying waitlists),
 * removes waitlist entries, deletes the user account from Supabase Auth, and signs out.
 * Blocks if the user is the last remaining staff admin so the site can never be locked out.
 */
export async function deleteMyAccount(f: FormData) {
  const user = await requireUser();
  const email = user.email.toLowerCase();
  const typed = String(f.get("confirm") ?? "").trim().toLowerCase();
  if (typed !== email) redirect(await projectPath("/me?error=confirm_code_mismatch"));
  const admin = createAdminClient();

  // Never lock a project (or the platform) out: the last admin must add someone else first.
  const { data: myStaff } = await admin.from("project_staff").select("project_id").eq("email", email);
  for (const row of myStaff ?? []) {
    const { count } = await admin.from("project_staff").select("email", { count: "exact", head: true }).eq("project_id", row.project_id);
    if ((count ?? 0) <= 1) redirect(await projectPath("/me?error=last_admin"));
  }
  if (user.isPlatformAdmin) {
    const { count } = await admin.from("platform_admins").select("email", { count: "exact", head: true });
    if ((count ?? 0) <= 1) redirect(await projectPath("/me?error=last_admin"));
  }

  const supabase = await createClient();
  const nowIso = new Date().toISOString();
  const { data: upcoming } = await supabase
    .from("bookings")
    .select("id, project_id, turns!inner(ends_at)")
    .eq("user_id", user.id)
    .eq("status", "active")
    .gt("turns.ends_at", nowIso);

  const affectedProjects = new Set<string>();
  for (const b of upcoming ?? []) {
    const { error } = await supabase.rpc("cancel_booking", { p_booking_id: b.id });
    if (!error) {
      affectedProjects.add(b.project_id);
      await notifyWaitlistForBooking(b.id);
    }
  }
  for (const pid of affectedProjects) invalidateScheduleCache(pid);

  await admin.from("waitlist").delete().eq("user_id", user.id);
  await admin.from("project_staff").delete().eq("email", email);
  await admin.from("platform_admins").delete().eq("email", email);

  const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
  if (delErr) {
    redirect(await projectPath("/me?error=unknown"));
  }

  await supabase.auth.signOut();
  redirect(await projectPath("?ok=account_deleted"));
}
