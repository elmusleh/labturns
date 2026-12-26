import "server-only";
import { unstable_cache } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { userRolesTag } from "@/lib/cache";
import { projectHref } from "@/lib/paths";
import { getPublicSettings, hasActiveSupportAccess } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type SessionUser = {
  id: string;
  email: string;
  /** Inside a project: staff of this project (or platform admin with active opt-in support access). On platform pages: admin of any project. */
  isAdmin: boolean;
  /** Platform operator account (zero standing access to other labs unless granted temporary support_access_until). */
  isPlatformAdmin: boolean;
};

/**
 * Admin flags for the signed-in user, cached across requests for 5 min and invalidated immediately
 * via `invalidateUserRoles(email)` whenever staff or project ownership changes.
 */
async function loadRoles(
  email: string,
  projectId: string | null,
  supportAccessActive: boolean,
): Promise<{ isAdmin: boolean; isPlatformAdmin: boolean }> {
  const lower = email.toLowerCase();
  return unstable_cache(
    async () => {
      const admin = createAdminClient();
      const [{ data: plat }, { data: staff }] = await Promise.all([
        admin.from("platform_admins").select("email").eq("email", lower).maybeSingle(),
        projectId
          ? admin.from("project_staff").select("email").eq("project_id", projectId).eq("email", lower).maybeSingle()
          : admin.from("project_staff").select("email").eq("email", lower).limit(1).maybeSingle(),
      ]);
      const isPlatformAdmin = Boolean(plat);
      const isAdmin = projectId
        ? Boolean(staff) || (isPlatformAdmin && supportAccessActive)
        : isPlatformAdmin || Boolean(staff);
      return { isAdmin, isPlatformAdmin };
    },
    ["user-roles", lower, projectId ?? "platform", supportAccessActive ? "1" : "0"],
    { revalidate: 300, tags: [userRolesTag(lower)] },
  )();
}

/** Returns the signed-in user (JWT verified locally via getClaims(), avoiding an Auth network hop), or null. One check per request. */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const cookieStore = await cookies();
  if (!cookieStore.getAll().some((c) => c.name.startsWith("sb-"))) return null;
  const supabase = await createClient();
  const [{ data, error }, project] = await Promise.all([supabase.auth.getClaims(), getPublicSettings()]);
  const claims = data?.claims;
  const id = typeof claims?.sub === "string" ? claims.sub : null;
  const email = typeof claims?.email === "string" ? claims.email : null;
  if (error || !id || !email) return null;
  const roles = await loadRoles(email, project?.id ?? null, hasActiveSupportAccess(project));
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

/** Admin of the project in the URL (platform admins count); others go to the project home. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.isAdmin) {
    const project = await getPublicSettings();
    redirect(project ? projectHref(project.project_slug) : "/");
  }
  return user;
}

export async function requirePlatformAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.isPlatformAdmin) redirect("/");
  return user;
}
