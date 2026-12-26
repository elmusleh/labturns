import "server-only";
import { invalidateScheduleCache } from "@/lib/cache";
import { projectShortName } from "@/lib/brand";
import { createAdminClient } from "@/lib/supabase/admin";

export type ShareableLabOption = {
  id: string;
  slug: string;
  label: string;
  shortName: string;
};

/**
 * Returns all OTHER non-archived labs where `email` is explicitly listed in `project_staff`.
 * Used to populate "Share with other labs" and "Shared physical hardware pool" pickers.
 */
export async function getOtherAdminLabs(email: string, currentProjectId: string): Promise<ShareableLabOption[]> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return [];
  const admin = createAdminClient();
  const { data } = await admin
    .from("project_staff")
    .select("project:projects!inner(id, project_slug, course_name, course_code, term_label, status)")
    .eq("email", cleanEmail);

  const labs: ShareableLabOption[] = [];
  const seen = new Set<string>();
  for (const row of (data ?? []) as unknown as {
    project: {
      id: string;
      project_slug: string;
      course_name: string;
      course_code: string;
      term_label: string;
      status: string;
    } | null;
  }[]) {
    const p = row.project;
    if (!p || p.id === currentProjectId || p.status === "archived" || seen.has(p.id)) continue;
    seen.add(p.id);
    const shortName = projectShortName(p) || p.course_name;
    const label = p.course_code ? `${p.course_code} — ${p.course_name}` : p.course_name;
    labs.push({ id: p.id, slug: p.project_slug, label, shortName });
  }
  return labs.sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Invalidates schedule cache for `projectId` AND any other projects linked via
 * `session_shares` (host or partners) or `hardware_pools`. Never throws.
 */
export async function invalidateRelatedSchedules(
  projectId: string,
  opts?: { sessionId?: string | null; labGroupId?: string | null; extraProjectIds?: string[]; includeDirectory?: boolean },
): Promise<void> {
  const targets = new Set<string>([projectId, ...(opts?.extraProjectIds ?? []).filter(Boolean)]);
  try {
    const admin = createAdminClient();
    const lookups: Promise<void>[] = [];

    if (opts?.sessionId) {
      lookups.push(
        (async () => {
          const [{ data: sess }, { data: shares }] = await Promise.all([
            admin.from("sessions").select("project_id").eq("id", opts.sessionId!).maybeSingle(),
            admin.from("session_shares").select("host_project_id, partner_project_id").eq("session_id", opts.sessionId!),
          ]);
          if (sess?.project_id) targets.add(sess.project_id);
          for (const sh of shares ?? []) {
            targets.add(sh.host_project_id);
            targets.add(sh.partner_project_id);
          }
        })(),
      );
    }

    if (opts?.labGroupId) {
      lookups.push(
        (async () => {
          const { data: grp } = await admin.from("lab_groups").select("shared_pool_id").eq("id", opts.labGroupId!).maybeSingle();
          if (!grp?.shared_pool_id) return;
          const { data: poolGroups } = await admin
            .from("lab_groups")
            .select("project_id")
            .eq("shared_pool_id", grp.shared_pool_id);
          for (const pg of poolGroups ?? []) targets.add(pg.project_id);
        })(),
      );
    }

    // If neither sessionId nor labGroupId was provided, invalidate any partner labs sharing sessions with this project
    // and any labs sharing hardware pools with this project.
    if (!opts?.sessionId && !opts?.labGroupId) {
      lookups.push(
        (async () => {
          const [{ data: shares }, { data: ownPools }] = await Promise.all([
            admin
              .from("session_shares")
              .select("host_project_id, partner_project_id")
              .or(`host_project_id.eq.${projectId},partner_project_id.eq.${projectId}`),
            admin
              .from("lab_groups")
              .select("shared_pool_id")
              .eq("project_id", projectId)
              .not("shared_pool_id", "is", null),
          ]);
          for (const sh of shares ?? []) {
            targets.add(sh.host_project_id);
            targets.add(sh.partner_project_id);
          }
          const poolIds = [...new Set((ownPools ?? []).map((r) => r.shared_pool_id).filter((x): x is string => Boolean(x)))];
          if (poolIds.length > 0) {
            const { data: linked } = await admin.from("lab_groups").select("project_id").in("shared_pool_id", poolIds);
            for (const row of linked ?? []) targets.add(row.project_id);
          }
        })(),
      );
    }

    await Promise.all(lookups);
  } catch (err) {
    console.error("shared-labs: cache lookup failed", err);
  }

  for (const id of targets) {
    invalidateScheduleCache(id, { includeDirectory: Boolean(opts?.includeDirectory) });
  }
}
