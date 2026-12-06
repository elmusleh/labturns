import "server-only";
import { listProjectsSummary, type ProjectSummary } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Returns active (non-archived) labs where `email` is the sole staff member,
 * plus whether `email` is the sole platform admin. Used to prevent accidental
 * lockout or stranding of active student bookings on account deletion.
 */
export async function accountDeletionBlockers(email: string, isPlatformAdmin: boolean): Promise<{
  soleAdminLabs: ProjectSummary[];
  solePlatformAdmin: boolean;
}> {
  const lower = email.toLowerCase();
  const admin = createAdminClient();
  const [{ data: myStaff }, { count: paCount }] = await Promise.all([
    admin.from("project_staff").select("project_id").eq("email", lower),
    isPlatformAdmin
      ? admin.from("platform_admins").select("email", { count: "exact", head: true })
      : Promise.resolve({ count: 0 }),
  ]);

  const myStaffIds = new Set((myStaff ?? []).map((r) => r.project_id));
  const solePlatformAdmin = isPlatformAdmin && (paCount ?? 0) <= 1;

  // Fast path for regular students: zero staff rows → skip scanning all projects and all staff.
  if (myStaffIds.size === 0) {
    return { soleAdminLabs: [], solePlatformAdmin };
  }

  const [projects, { data: allStaff }] = await Promise.all([
    listProjectsSummary(),
    admin.from("project_staff").select("project_id").in("project_id", [...myStaffIds]),
  ]);

  const staffCounts = new Map<string, number>();
  for (const r of allStaff ?? []) {
    staffCounts.set(r.project_id, (staffCounts.get(r.project_id) ?? 0) + 1);
  }

  const soleAdminLabs = projects.filter(
    (p) => p.status !== "archived" && myStaffIds.has(p.id) && (staffCounts.get(p.id) ?? 0) <= 1,
  );

  return { soleAdminLabs, solePlatformAdmin };
}
