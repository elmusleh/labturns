import "server-only";
import { unstable_cache } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { userRolesTag } from "@/lib/cache";
import { projectHref } from "@/lib/paths";
import { getRouteContext, hasActiveSupportAccess } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type SessionUser = {
  id: string;
  email: string;
  /** Inside a project/course: Lab Admin OR Course Staff for the active course (or platform admin with active support access). */
  isAdmin: boolean;
  /** True when user is a Lab-wide Admin (`project_staff.course_id IS NULL`) or platform admin with active support access. */
  isLabAdmin: boolean;
  /** `null` for Lab Admins (unrestricted across all courses), `string[]` of assigned course IDs for Course Staff, `[]` for non-staff. */
  staffCourseIds: string[] | null;
  /** Platform operator account (zero standing access to other labs unless granted temporary support_access_until). */
  isPlatformAdmin: boolean;
};

/** True when `user` may manage data belonging to `courseId` (Lab Admins manage everything; Course Staff manage only their assigned course(s)). */
export function canManageCourse(user: Pick<SessionUser, "isLabAdmin" | "staffCourseIds">, courseId: string | null | undefined): boolean {
  if (user.isLabAdmin) return true;
  if (!courseId || !user.staffCourseIds) return false;
  return user.staffCourseIds.includes(courseId);
}

/**
 * Admin flags for the signed-in user, cached across requests for 60 s and invalidated immediately
 * via `invalidateUserRoles(email)` whenever staff or project ownership changes.
 */
async function loadRoles(
  email: string,
  projectId: string | null,
  courseId: string | null,
  supportAccessActive: boolean,
): Promise<{ isAdmin: boolean; isLabAdmin: boolean; staffCourseIds: string[] | null; isPlatformAdmin: boolean }> {
  const lower = email.toLowerCase();
  return unstable_cache(
    async () => {
      const admin = createAdminClient();
      const [{ data: plat }, { data: staffRows }] = await Promise.all([
        admin.from("platform_admins").select("email").eq("email", lower).maybeSingle(),
        projectId
          ? admin.from("project_staff").select("course_id").eq("project_id", projectId).eq("email", lower)
          : admin.from("project_staff").select("course_id").eq("email", lower).limit(1),
      ]);
      const isPlatformAdmin = Boolean(plat);
      if (!projectId) {
        const hasAny = isPlatformAdmin || (staffRows?.length ?? 0) > 0;
        return { isAdmin: hasAny, isLabAdmin: hasAny, staffCourseIds: hasAny ? null : [], isPlatformAdmin };
      }

      const rows = staffRows ?? [];
      const hasLabRow = rows.some((r) => r.course_id === null);
      const isLabAdmin = hasLabRow || (isPlatformAdmin && supportAccessActive);
      const courseIds = isLabAdmin
        ? null
        : [...new Set(rows.map((r) => r.course_id).filter((id): id is string => Boolean(id)))];
      const isAdmin = isLabAdmin || (courseIds !== null && (courseId ? courseIds.includes(courseId) : courseIds.length > 0));
      return { isAdmin, isLabAdmin, staffCourseIds: courseIds, isPlatformAdmin };
    },
    ["user-roles", lower, projectId ?? "platform", courseId ?? "lab", supportAccessActive ? "1" : "0"],
    { revalidate: 60, tags: [userRolesTag(lower)] },
  )();
}

/** Returns the signed-in user (JWT verified locally via getClaims(), avoiding an Auth network hop), or null. One check per request. */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createClient();
  const [{ data, error }, ctx] = await Promise.all([supabase.auth.getClaims(), getRouteContext()]);
  const claims = data?.claims;
  const id = typeof claims?.sub === "string" ? claims.sub : null;
  const email = typeof claims?.email === "string" ? claims.email : null;
  if (error || !id || !email) return null;
  const roles = await loadRoles(email, ctx?.project.id ?? null, ctx?.courseId ?? null, hasActiveSupportAccess(ctx?.project));
  return { id, email, ...roles };
});

/** The page being requested (set by the proxy), for "sign in, then come back here". */
async function currentPath(): Promise<string> {
  const p = (await headers()).get("x-pathname") ?? "/";
  return p.startsWith("/") && !p.startsWith("//") ? p : "/";
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(await currentPath())}`);
  return user;
}

/** Staff of the project/course in the URL (Lab Admin or Course Staff); others go to the project/course home. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.isAdmin) {
    const ctx = await getRouteContext();
    redirect(ctx ? projectHref(ctx.slug) : "/");
  }
  return user;
}

/** Lab-wide Admin (`course_id IS NULL`) only; Course Staff are redirected to their scoped Bookings view. */
export async function requireLabAdmin(): Promise<SessionUser> {
  const user = await requireAdmin();
  if (!user.isLabAdmin) {
    const ctx = await getRouteContext();
    redirect(ctx ? projectHref(ctx.slug, "/admin/bookings") : "/");
  }
  return user;
}

export async function requirePlatformAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.isPlatformAdmin) redirect("/");
  return user;
}
