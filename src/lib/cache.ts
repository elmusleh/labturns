import "server-only";
import { revalidateTag, updateTag } from "next/cache";

/** Cross-request cache tags for read-heavy shared data (projects, courses, and anonymous seat counts). */
export const PROJECTS_TAG = "projects";
export const projectSlugTag = (slug: string) => `project:${slug.toLowerCase()}`;
export const projectIdTag = (id: string) => `project-id:${id}`;
export const projectCoursesTag = (projectId: string) => `project-courses:${projectId}`;
export const scheduleTag = (projectId: string) => `schedule:${projectId}`;
export const userRolesTag = (email: string) => `roles:${email.toLowerCase()}`;

export type InvalidateMode = "action" | "route";

function expireTag(tag: string, mode: InvalidateMode) {
  try {
    if (mode === "action") updateTag(tag);
    else revalidateTag(tag, { expire: 0 });
  } catch {
    // No Next.js cache store in isolated unit tests; safe to ignore there.
  }
}

/** Immediately invalidates cached project/course settings, slug lookups, and lab directory lists. */
export function invalidateProjectCache(
  opts: { id?: string; slugs?: (string | null | undefined)[]; includeSchedule?: boolean },
  mode: InvalidateMode = "action",
) {
  expireTag(PROJECTS_TAG, mode);
  if (opts.id) {
    expireTag(projectIdTag(opts.id), mode);
    expireTag(projectCoursesTag(opts.id), mode);
    if (opts.includeSchedule) expireTag(scheduleTag(opts.id), mode);
  }
  const uniqueSlugs = new Set((opts.slugs ?? []).filter((s): s is string => Boolean(s)).map((s) => s.toLowerCase()));
  for (const slug of uniqueSlugs) {
    expireTag(projectSlugTag(slug), mode);
  }
}

/** Immediately invalidates cached public seat counts for one project (and optionally directory session counts). */
export function invalidateScheduleCache(
  projectId: string,
  opts?: { includeDirectory?: boolean; mode?: InvalidateMode },
) {
  const mode = opts?.mode ?? "action";
  expireTag(scheduleTag(projectId), mode);
  if (opts?.includeDirectory) expireTag(PROJECTS_TAG, mode);
}

/** Immediately invalidates cached admin/staff role lookups for one email address. */
export function invalidateUserRoles(email: string, mode: InvalidateMode = "action") {
  expireTag(userRolesTag(email), mode);
}
