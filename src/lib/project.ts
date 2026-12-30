import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { DEFAULT_PROJECT_SLUG, projectHref } from "@/lib/paths";
import {
  getCourseById,
  getDefaultProject,
  getProjectById,
  getPublicSettings,
  getRouteContext,
  type Project,
  type RouteContext,
} from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";

export { DEFAULT_PROJECT_SLUG };

/** Full Lab + optional Course route context for `/[project]/...`. 404s if slug matches neither a lab nor a course. */
export async function requireRouteContext(): Promise<RouteContext> {
  const ctx = await getRouteContext();
  if (!ctx) notFound();
  return ctx;
}

/** The effective project (or course-merged project) in the URL. Pages under /[project] always have one (the layout 404s otherwise). */
export async function requireProject(): Promise<Project> {
  const p = await getPublicSettings();
  if (!p) notFound();
  return p;
}

/** The current project/course URL code; on platform pages the default project's. One read per request. */
export const getProjectSlug = cache(async (): Promise<string> => {
  const ctx = await getRouteContext();
  if (ctx) return ctx.slug;
  return (await getDefaultProject())?.project_slug || DEFAULT_PROJECT_SLUG;
});

/** Absolute path inside the current project or course: await projectPath("/book") → "/mro-m-1-f26/book". */
export async function projectPath(path = "/"): Promise<string> {
  return projectHref(await getProjectSlug(), path);
}

/** For route handlers, which the [project] layout doesn't guard: the effective project for this URL segment, or null. */
export async function projectForSegment(segment: string): Promise<Project | null> {
  const ctx = await getRouteContext();
  return ctx && ctx.slug === segment ? ctx.effective : null;
}

/** Base path of a booking's own course (if any) or project (signed email links carry no project in the URL); "/" when unknown. */
export async function bookingProjectPath(bookingId: string | null | undefined): Promise<string> {
  if (bookingId) {
    const { data } = await createAdminClient().from("bookings").select("project_id, course_id").eq("id", bookingId).maybeSingle();
    if (data?.course_id) {
      const course = await getCourseById(data.course_id);
      if (course) return projectHref(course.slug);
    }
    const project = data ? await getProjectById(data.project_id) : null;
    if (project) return projectHref(project.project_slug);
  }
  return "/";
}

/** Keeps a project (or internal course) on the signed-in student's home page ("Your labs"). Never fails the caller. */
export async function rememberProject(projectId: string, userId: string, courseId?: string | null): Promise<void> {
  try {
    const admin = createAdminClient();
    const resolvedCourseId = courseId ?? null;
    let check = admin.from("project_members").select("id").eq("project_id", projectId).eq("user_id", userId);
    check = resolvedCourseId ? check.eq("course_id", resolvedCourseId) : check.is("course_id", null);
    const { data: existing } = await check.maybeSingle();
    if (!existing) {
      await admin.from("project_members").insert({ project_id: projectId, user_id: userId, course_id: resolvedCourseId });
    }
  } catch {
    /* a convenience only */
  }
}
