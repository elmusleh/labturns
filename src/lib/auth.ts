import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { projectHref } from "@/lib/paths";
import { getPublicSettings } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";

export type SessionUser = {
  id: string;
  email: string;
  /** Inside a project: admin of this project. On platform pages: admin of any project. */
  isAdmin: boolean;
  /** May create projects and administer every project. */
  isPlatformAdmin: boolean;
};

/** Returns the signed-in user (JWT verified locally via getClaims(), avoiding an Auth network hop), or null. One check per request. */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createClient();
  const [{ data, error }, project] = await Promise.all([supabase.auth.getClaims(), getPublicSettings()]);
  const claims = data?.claims;
  const id = typeof claims?.sub === "string" ? claims.sub : null;
  const email = typeof claims?.email === "string" ? claims.email : null;
  if (error || !id || !email) return null;
  const [{ data: isAdmin }, { data: isPlatformAdmin }] = await Promise.all([
    project ? supabase.rpc("is_project_admin", { p_project_id: project.id }) : supabase.rpc("is_admin"),
    supabase.rpc("is_platform_admin"),
  ]);
  return { id, email, isAdmin: Boolean(isAdmin), isPlatformAdmin: Boolean(isPlatformAdmin) };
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
