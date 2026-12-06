import "server-only";
import { listProjects, type ProjectListItem } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Returns active (non-archived) labs where `email` is the sole staff member,
 * plus whether `email` is the sole platform admin. Used to prevent accidental
 * lockout or stranding of active student bookings on account deletion.
 */
export async function accountDeletionBlockers(email: string, isPlatformAdmin: boolean): Promise<{
  soleAdminLabs: ProjectListItem[];
  solePlatformAdmin: boolean;
}> {
  const lower = email.toLowerCase();
  const admin = createAdminClient();
  const [projects, { data: myStaff }, { data: allStaff }, { count: paCount }] = await Promise.all([
    listProjects(),
    admin.from("project_staff").select("project_id").eq("email", lower),
    admin.from("project_staff").select("project_id"),
    isPlatformAdmin
      ? admin.from("platform_admins").select("email", { count: "exact", head: true })
      : Promise.resolve({ count: 0 }),
  ]);

  const myStaffIds = new Set((myStaff ?? []).map((r) => r.project_id));
  const staffCounts = new Map<string, number>();
  for (const r of allStaff ?? []) {
    staffCounts.set(r.project_id, (staffCounts.get(r.project_id) ?? 0) + 1);
  }

  const soleAdminLabs = projects.filter(
    (p) => p.status !== "archived" && myStaffIds.has(p.id) && (staffCounts.get(p.id) ?? 0) <= 1,
  );
  const solePlatformAdmin = isPlatformAdmin && (paCount ?? 0) <= 1;

  return { soleAdminLabs, solePlatformAdmin };
}
