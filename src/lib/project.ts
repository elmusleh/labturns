import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { DEFAULT_PROJECT_SLUG, projectHref } from "@/lib/paths";
import { getDefaultProject, getProjectById, getPublicSettings, type Project } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";

export { DEFAULT_PROJECT_SLUG };

/** The project in the URL. Pages under /[project] always have one (the layout 404s otherwise). */
export async function requireProject(): Promise<Project> {
  const p = await getPublicSettings();
  if (!p) notFound();
  return p;
}

/** The current project's URL code; on platform pages the default project's. One read per request. */
export const getProjectSlug = cache(async (): Promise<string> => {
  const current = await getPublicSettings();
  if (current) return current.project_slug;
  return (await getDefaultProject())?.project_slug || DEFAULT_PROJECT_SLUG;
});

/** Absolute path inside the current project: await projectPath("/book") → "/mro-m-1-f26/book". */
export async function projectPath(path = "/"): Promise<string> {
  return projectHref(await getProjectSlug(), path);
}

/** For route handlers, which the [project] layout doesn't guard: the project for this URL segment, or null. */
export async function projectForSegment(segment: string): Promise<Project | null> {
  const p = await getPublicSettings();
  return p && p.project_slug === segment ? p : null;
}

/** Base path of a booking's own project (signed email links carry no project in the URL); the default project otherwise. */
export async function bookingProjectPath(bookingId: string | null | undefined): Promise<string> {
  if (bookingId) {
    const { data } = await createAdminClient().from("bookings").select("project_id").eq("id", bookingId).maybeSingle();
    const project = data ? await getProjectById(data.project_id) : null;
    if (project) return projectHref(project.project_slug);
  }
  return projectPath();
}

/** Keeps a project on the signed-in student's home page ("Your projects"). Never fails the caller. */
export async function rememberProject(projectId: string, userId: string): Promise<void> {
  try {
    const { createClient } = await import("@/lib/supabase/server");
    const supabase = await createClient();
    await supabase.from("project_members").upsert({ project_id: projectId, user_id: userId }, { onConflict: "project_id,user_id", ignoreDuplicates: true });
  } catch {
    /* a convenience only */
  }
}
