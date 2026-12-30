import "server-only";
import { unstable_cache } from "next/cache";
import { headers } from "next/headers";
import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { PROJECTS_TAG, projectCoursesTag, projectIdTag, projectSlugTag, scheduleTag } from "@/lib/cache";
import type { Database } from "@/lib/database.types";
import { env } from "@/lib/env";
import type { ScheduleRow } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient as createUserClient } from "@/lib/supabase/server";

export type GuideFaq = { q: string; a: string };

export function parseGuideFaqs(raw: unknown): GuideFaq[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is { q: unknown; a: unknown } => Boolean(item) && typeof item === "object")
    .map((item) => ({ q: String(item.q ?? "").trim(), a: String(item.a ?? "").trim() }))
    .filter((item) => item.q.length > 0 && item.a.length > 0);
}

export type ProjectStatus = "draft" | "open" | "closed" | "archived";
export type RetentionMode = "semester" | "rolling";
export type AccessMode = "open" | "domains" | "invite_only";
export type TeamsMode = "off" | "optional" | "required";

/** One project (physical lab workspace or single-course lab): identity, public texts and booking rules. No PII. */
export type PublicSettings = {
  id: string;
  status: ProjectStatus;
  is_default: boolean;
  description: string;
  course_name: string;
  term_label: string;
  course_code: string;
  project_slug: string;
  previous_project_slugs: string[];
  institution_name: string;
  lecturer_name: string;
  dpo_contact: string;
  supervisory_authority: string;
  coordinator_email: string | null;
  contact_note: string | null;
  retention_mode: RetentionMode;
  rolling_retention_days: number;
  delete_after: string;
  delete_project_after: string | null;
  allowed_domains: string[];
  access_mode: AccessMode;
  private_schedule: boolean;
  seats_per_turn: number | null;
  turn_minutes: number | null;
  default_gap_minutes: number | null;
  timezone: string;
  submission_date: string | null;
  submission_label: string;
  max_upcoming_bookings: number | null;
  max_bookings_per_hardware: number | null;
  booking_window_days: number | null;
  schedule_open_sessions_limit: number | null;
  session_types: string[];
  schedule_intro: string;
  schedule_end_enabled: boolean;
  schedule_end_eyebrow: string;
  schedule_end_title: string;
  schedule_end_note: string;
  guide_intro: string;
  guide_key_points: string;
  guide_prep_note: string;
  guide_extra_note: string | null;
  guide_faqs: GuideFaq[];
  waitlist_enabled: boolean;
  borrowing_enabled: boolean;
  expected_students: number | null;
  capacity_alerts_enabled: boolean;
  notify_teammates: boolean;
  teams_mode: TeamsMode;
  teams_max_size: number;
  teams_lock_on_book: boolean;
  support_access_until: string | null;
};
export type Project = PublicSettings;

/** One optional internal course inside a physical lab (`projects`). Nullable overrides inherit from the parent lab. */
export type Course = {
  id: string;
  project_id: string;
  slug: string;
  previous_slugs: string[];
  status: ProjectStatus;
  name: string;
  code: string;
  term_label: string | null;
  lecturer_name: string | null;
  coordinator_email: string | null;
  description: string;
  access_mode: AccessMode | null;
  allowed_domains: string[] | null;
  private_schedule: boolean | null;
  max_upcoming_bookings: number | null;
  max_bookings_per_hardware: number | null;
  booking_window_days: number | null;
  teams_mode: TeamsMode | null;
  teams_max_size: number | null;
  teams_lock_on_book: boolean | null;
  expected_students: number | null;
  retention_mode: RetentionMode | null;
  delete_after: string | null;
  purged_at: string | null;
  sort: number;
};

/** Resolved context for any `/[project]/...` URL: either a direct lab slug or a top-level course slug inside a lab. */
export type RouteContext = {
  /** Underlying physical lab (`projects` row). Always use `project.id` for `project_id` filters. */
  project: Project;
  /** Matched course row when URL segment is a `courses.slug`, else null. */
  course: Course | null;
  /** Active course ID (`course?.id ?? null`). */
  courseId: string | null;
  /** Effective display/access/branding settings (course overrides merged onto parent lab; `id` remains `project.id`). */
  effective: Project;
  /** Canonical URL slug for this view (`course?.slug ?? project.project_slug`). */
  slug: string;
};

/** Merges nullable course overrides onto the owning physical lab to produce effective student/email settings. */
export function mergeCourseIntoProject(project: Project, course: Course): Project {
  return {
    ...project,
    status: course.status,
    project_slug: course.slug,
    previous_project_slugs: course.previous_slugs,
    course_name: course.name,
    course_code: course.code || project.course_code,
    term_label: course.term_label ?? project.term_label,
    lecturer_name: course.lecturer_name ?? project.lecturer_name,
    coordinator_email: course.coordinator_email ?? project.coordinator_email,
    description: course.description || project.description,
    access_mode: course.access_mode ?? project.access_mode,
    allowed_domains: course.allowed_domains ?? project.allowed_domains,
    private_schedule: course.private_schedule ?? project.private_schedule,
    max_upcoming_bookings: course.max_upcoming_bookings ?? project.max_upcoming_bookings,
    max_bookings_per_hardware: course.max_bookings_per_hardware ?? project.max_bookings_per_hardware,
    booking_window_days: course.booking_window_days ?? project.booking_window_days,
    teams_mode: course.teams_mode ?? project.teams_mode,
    teams_max_size: course.teams_max_size ?? project.teams_max_size,
    teams_lock_on_book: course.teams_lock_on_book ?? project.teams_lock_on_book,
    expected_students: course.expected_students ?? project.expected_students,
    retention_mode: course.retention_mode ?? project.retention_mode,
    delete_after: course.delete_after ?? project.delete_after,
  };
}

/** True when the lab's staff has granted active, non-expired temporary support access to platform operators. */
export function hasActiveSupportAccess(
  project: Pick<PublicSettings, "support_access_until"> | null | undefined,
  nowMs = Date.now(),
): boolean {
  return Boolean(project?.support_access_until && Date.parse(project.support_access_until) > nowMs);
}

const PROJECT_COLUMNS =
  "id, status, is_default, description, course_name, term_label, course_code, project_slug, previous_project_slugs, institution_name, lecturer_name, dpo_contact, supervisory_authority, coordinator_email, contact_note, retention_mode, rolling_retention_days, delete_after, delete_project_after, allowed_domains, access_mode, private_schedule, seats_per_turn, turn_minutes, default_gap_minutes, timezone, submission_date, submission_label, max_upcoming_bookings, max_bookings_per_hardware, booking_window_days, schedule_open_sessions_limit, session_types, schedule_intro, schedule_end_enabled, schedule_end_eyebrow, schedule_end_title, schedule_end_note, guide_intro, guide_key_points, guide_prep_note, guide_extra_note, guide_faqs, waitlist_enabled, borrowing_enabled, expected_students, capacity_alerts_enabled, notify_teammates, teams_mode, teams_max_size, teams_lock_on_book, support_access_until";

const COURSE_COLUMNS =
  "id, project_id, slug, previous_slugs, status, name, code, term_label, lecturer_name, coordinator_email, description, access_mode, allowed_domains, private_schedule, max_upcoming_bookings, max_bookings_per_hardware, booking_window_days, teams_mode, teams_max_size, teams_lock_on_book, expected_students, retention_mode, delete_after, purged_at, sort";

type ProjectRow = Omit<PublicSettings, "guide_faqs" | "status" | "retention_mode" | "access_mode" | "teams_mode"> & {
  guide_faqs: unknown;
  status: string;
  retention_mode: string;
  access_mode: string;
  teams_mode: string;
};

const toProject = (row: ProjectRow): Project => ({
  ...row,
  status: row.status as ProjectStatus,
  retention_mode: row.retention_mode === "rolling" ? "rolling" : "semester",
  access_mode: row.access_mode === "invite_only" || row.access_mode === "domains" ? row.access_mode : "open",
  teams_mode: row.teams_mode === "required" || row.teams_mode === "optional" ? row.teams_mode : "off",
  guide_faqs: parseGuideFaqs(row.guide_faqs),
});

type CourseRow = Omit<Course, "status" | "access_mode" | "teams_mode" | "retention_mode"> & {
  status: string;
  access_mode: string | null;
  teams_mode: string | null;
  retention_mode: string | null;
};

const toCourse = (row: CourseRow): Course => ({
  ...row,
  status: row.status as ProjectStatus,
  access_mode: row.access_mode === "invite_only" || row.access_mode === "domains" || row.access_mode === "open" ? row.access_mode : null,
  teams_mode: row.teams_mode === "required" || row.teams_mode === "optional" || row.teams_mode === "off" ? row.teams_mode : null,
  retention_mode: row.retention_mode === "rolling" || row.retention_mode === "semester" ? row.retention_mode : null,
});

/** A physical lab by its current URL code (projects table only). */
export const getRawProjectBySlug = cache(async (slug: string): Promise<Project | null> => {
  const key = slug.toLowerCase();
  try {
    return await unstable_cache(
      async () => {
        const { data, error } = await createAdminClient().from("projects").select(PROJECT_COLUMNS).eq("project_slug", key).maybeSingle();
        if (error) throw error;
        return data ? toProject(data as ProjectRow) : null;
      },
      ["project-by-slug", key],
      { tags: [projectSlugTag(key), PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: getRawProjectBySlug failed", err instanceof Error ? err.message : err);
    return null;
  }
});

/** An internal course by its top-level URL slug. */
export const getCourseBySlug = cache(async (slug: string): Promise<Course | null> => {
  const key = slug.toLowerCase();
  try {
    return await unstable_cache(
      async () => {
        const { data, error } = await createAdminClient().from("courses").select(COURSE_COLUMNS).eq("slug", key).maybeSingle();
        if (error) throw error;
        return data ? toCourse(data as CourseRow) : null;
      },
      ["course-by-slug", key],
      { tags: [projectSlugTag(key), PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: getCourseBySlug failed", err instanceof Error ? err.message : err);
    return null;
  }
});

/** An internal course by ID. */
export const getCourseById = cache(async (id: string): Promise<Course | null> => {
  try {
    return await unstable_cache(
      async () => {
        const { data, error } = await createAdminClient().from("courses").select(COURSE_COLUMNS).eq("id", id).maybeSingle();
        if (error) throw error;
        return data ? toCourse(data as CourseRow) : null;
      },
      ["course-by-id", id],
      { tags: [PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: getCourseById failed", err instanceof Error ? err.message : err);
    return null;
  }
});

/** All courses configured inside one physical lab, ordered by sort then name. */
export const listProjectCourses = cache(async (projectId: string): Promise<Course[]> => {
  try {
    return await unstable_cache(
      async () => {
        const { data, error } = await createAdminClient()
          .from("courses")
          .select(COURSE_COLUMNS)
          .eq("project_id", projectId)
          .order("sort", { ascending: true })
          .order("name", { ascending: true });
        if (error) throw error;
        return (data ?? []).map((r) => toCourse(r as CourseRow));
      },
      ["project-courses", projectId],
      { tags: [projectCoursesTag(projectId), projectIdTag(projectId), PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: listProjectCourses failed", err instanceof Error ? err.message : err);
    return [];
  }
});

/** A project by id (e.g. the project of a booking reached through a signed email link). */
export const getProjectById = cache(async (id: string): Promise<Project | null> => {
  try {
    return await unstable_cache(
      async () => {
        const { data, error } = await createAdminClient().from("projects").select(PROJECT_COLUMNS).eq("id", id).maybeSingle();
        if (error) throw error;
        return data ? toProject(data as ProjectRow) : null;
      },
      ["project-by-id", id],
      { tags: [projectIdTag(id), PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: getProjectById failed", err instanceof Error ? err.message : err);
    return null;
  }
});

/** Resolves any top-level slug (either a `projects.project_slug` OR a `courses.slug`) into its full RouteContext. */
export const resolveRouteBySlug = cache(async (slug: string): Promise<RouteContext | null> => {
  const rawProject = await getRawProjectBySlug(slug);
  if (rawProject) {
    return {
      project: rawProject,
      course: null,
      courseId: null,
      effective: rawProject,
      slug: rawProject.project_slug,
    };
  }
  const course = await getCourseBySlug(slug);
  if (!course) return null;
  const parent = await getProjectById(course.project_id);
  if (!parent) return null;
  return {
    project: parent,
    course,
    courseId: course.id,
    effective: mergeCourseIntoProject(parent, course),
    slug: course.slug,
  };
});

/** Effective project/course by any top-level slug (compatible with existing callers like `/login`). */
export const getProjectBySlug = cache(async (slug: string): Promise<Project | null> => {
  const ctx = await resolveRouteBySlug(slug);
  return ctx?.effective ?? null;
});

/** The project old un-prefixed links (/book, /me) open. */
export const getDefaultProject = cache(async (): Promise<Project | null> => {
  try {
    return await unstable_cache(
      async () => {
        const { data, error } = await createAdminClient().from("projects").select(PROJECT_COLUMNS).eq("is_default", true).maybeSingle();
        if (error) throw error;
        return data ? toProject(data as ProjectRow) : null;
      },
      ["default-project"],
      { tags: [PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: getDefaultProject failed", err instanceof Error ? err.message : err);
    return null;
  }
});

/** The project or course whose former URL code this was (after an admin renamed it). */
export const getProjectByFormerSlug = cache(async (slug: string): Promise<Project | null> => {
  const key = slug.toLowerCase();
  try {
    return await unstable_cache(
      async () => {
        const admin = createAdminClient();
        const [{ data: proj, error }, { data: course }] = await Promise.all([
          admin.from("projects").select(PROJECT_COLUMNS).contains("previous_project_slugs", [key]).maybeSingle(),
          admin.from("courses").select(COURSE_COLUMNS).contains("previous_slugs", [key]).maybeSingle(),
        ]);
        if (error) throw error;
        if (proj) return toProject(proj as ProjectRow);
        if (course) {
          const parent = await getProjectById(course.project_id);
          return parent ? mergeCourseIntoProject(parent, toCourse(course as CourseRow)) : null;
        }
        return null;
      },
      ["project-by-former-slug", key],
      { tags: [projectSlugTag(key), PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: getProjectByFormerSlug failed", err instanceof Error ? err.message : err);
    return null;
  }
});

/** Full RouteContext for the current URL (`/<code>/...`), via the header set by `src/proxy.ts`; null on platform pages. */
export const getRouteContext = cache(async (): Promise<RouteContext | null> => {
  const slug = (await headers()).get("x-project-slug");
  return slug ? resolveRouteBySlug(slug) : null;
});

/** Effective project (or course-merged project) in the current URL; null on platform pages. */
export const getPublicSettings = cache(async (): Promise<Project | null> => {
  const ctx = await getRouteContext();
  return ctx?.effective ?? null;
});

export type ProjectSummary = Pick<
  Project,
  "id" | "status" | "is_default" | "description" | "course_name" | "course_code" | "term_label" | "project_slug" | "institution_name" | "lecturer_name"
> & {
  /** Non-null when this directory entry represents an internal course inside a multi-course physical lab. */
  course_id?: string | null;
  /** Parent lab slug when `course_id` is set (lets Lab Admins jump straight to the shared workspace). */
  parent_lab_slug?: string | null;
  /** Number of non-archived internal courses when this entry is a physical lab. */
  course_count?: number;
};

export type ProjectListItem = ProjectSummary;

/** Lightweight project + course directory metadata. Multi-course labs surface each course cleanly alongside its workspace. */
export const listProjectsSummary = cache(async (): Promise<ProjectSummary[]> => {
  try {
    return await unstable_cache(
      async () => {
        const admin = createAdminClient();
        const [{ data: projData, error }, { data: courseData }] = await Promise.all([
          admin
            .from("projects")
            .select("id, status, is_default, description, course_name, course_code, term_label, project_slug, institution_name, lecturer_name, created_at")
            .order("created_at", { ascending: false }),
          admin
            .from("courses")
            .select("id, project_id, slug, status, name, code, term_label, lecturer_name, description, sort")
            .order("sort", { ascending: true })
            .order("name", { ascending: true }),
        ]);
        if (error) throw error;
        const coursesByProject = new Map<string, NonNullable<typeof courseData>>();
        for (const c of courseData ?? []) {
          const list = coursesByProject.get(c.project_id) ?? [];
          list.push(c);
          coursesByProject.set(c.project_id, list);
        }

        const out: ProjectSummary[] = [];
        for (const p of projData ?? []) {
          const courses = coursesByProject.get(p.id) ?? [];
          if (courses.length === 0) {
            out.push({
              id: p.id,
              status: p.status as ProjectStatus,
              is_default: p.is_default,
              description: p.description,
              course_name: p.course_name,
              course_code: p.course_code,
              term_label: p.term_label,
              project_slug: p.project_slug,
              institution_name: p.institution_name,
              lecturer_name: p.lecturer_name,
              course_id: null,
              parent_lab_slug: null,
              course_count: 0,
            });
          } else {
            for (const c of courses) {
              out.push({
                id: p.id,
                status: c.status as ProjectStatus,
                is_default: false,
                description: c.description || p.description,
                course_name: c.name,
                course_code: c.code || p.course_code,
                term_label: c.term_label ?? p.term_label,
                project_slug: c.slug,
                institution_name: p.institution_name,
                lecturer_name: c.lecturer_name ?? p.lecturer_name,
                course_id: c.id,
                parent_lab_slug: p.project_slug,
                course_count: courses.length,
              });
            }
          }
        }
        return out;
      },
      ["projects-summary"],
      { tags: [PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: listProjectsSummary failed", err instanceof Error ? err.message : err);
    return [];
  }
});

/** Every project/course for the platform home page (drafts and archived ones included; the page filters by viewer). */
export const listProjects = listProjectsSummary;

async function fetchPublicSchedule(id: string, fromIso: string, toIso: string, courseId: string | null): Promise<ScheduleRow[]> {
  const anon = createClient<Database>(env.supabaseUrl(), env.supabasePublishableKey(), { auth: { persistSession: false } });
  const { data, error } = await anon.rpc("public_schedule", {
    p_project_id: id,
    p_from: fromIso,
    p_to: toIso,
    ...(courseId ? { p_course_id: courseId } : {}),
  });
  if (error) throw error;
  return (data ?? []) as unknown as ScheduleRow[];
}

/** Private labs/courses only: read with the service key. Callers must check `canSeeSchedule()` first. */
async function fetchPrivateSchedule(id: string, fromIso: string, toIso: string, courseId: string | null): Promise<ScheduleRow[]> {
  const { data, error } = await createAdminClient().rpc("public_schedule", {
    p_project_id: id,
    p_from: fromIso,
    p_to: toIso,
    ...(courseId ? { p_course_id: courseId } : {}),
  });
  if (error) throw error;
  return (data ?? []) as unknown as ScheduleRow[];
}

const getCachedPublicSchedule = cache(async (id: string, fromIso: string, toIso: string, priv: boolean, courseId: string | null): Promise<ScheduleRow[]> => {
  try {
    return await unstable_cache(
      async () => (priv ? fetchPrivateSchedule(id, fromIso, toIso, courseId) : fetchPublicSchedule(id, fromIso, toIso, courseId)),
      [priv ? "private-schedule" : "public-schedule", id, courseId ?? "all", fromIso, toIso],
      { tags: [scheduleTag(id)], revalidate: 60 },
    )();
  } catch (err) {
    console.error("schedule: public_schedule failed", err instanceof Error ? err.message : err);
    return [];
  }
});

/** The viewer's standing in one lab (or course inside it): staff and/or invited. Signed-out visitors get both false. */
export const getLabAccess = cache(async (projectId: string, courseId?: string | null): Promise<{ staff: boolean; invited: boolean }> => {
  try {
    const supabase = await createUserClient();
    const { data: claims } = await supabase.auth.getClaims();
    if (!claims?.claims?.sub) return { staff: false, invited: false };
    const [staff, invited] = await Promise.all([
      courseId
        ? supabase.rpc("is_course_admin", { p_project_id: projectId, p_course_id: courseId })
        : supabase.rpc("is_project_admin", { p_project_id: projectId }),
      courseId
        ? supabase.rpc("is_course_invited", { p_project_id: projectId, p_course_id: courseId })
        : supabase.rpc("is_project_invited", { p_project_id: projectId }),
    ]);
    return { staff: staff.data === true, invited: invited.data === true };
  } catch {
    return { staff: false, invited: false };
  }
});

/** Whether the viewer may see this lab/course's schedule (false only for private invite-only labs/courses and outsiders). */
export async function canSeeSchedule(
  project: Pick<Project, "id" | "access_mode" | "private_schedule">,
  courseId?: string | null,
): Promise<boolean> {
  if (!(project.access_mode === "invite_only" && project.private_schedule)) return true;
  const resolvedCourseId = courseId !== undefined ? courseId : (await getRouteContext())?.courseId ?? null;
  const access = await getLabAccess(project.id, resolvedCourseId);
  return access.staff || access.invited;
}

/** Seat counts for one project (or course inside it) between two instants (max 200 days), via the anon-safe function. */
export async function getPublicSchedule(
  from: Date,
  to: Date,
  projectId?: string,
  opts?: { fresh?: boolean; courseId?: string | null },
): Promise<ScheduleRow[]> {
  const ctx = projectId ? null : await getRouteContext();
  const project = projectId ? await getProjectById(projectId) : ctx?.effective ?? null;
  if (!project) return [];
  const id = project.id;
  const courseId = opts?.courseId !== undefined ? opts.courseId : ctx?.courseId ?? null;
  const priv = project.access_mode === "invite_only" && project.private_schedule;
  if (priv && !(await canSeeSchedule(project, courseId))) return [];
  const fromIso = from.toISOString();
  const toIso = to.toISOString();
  if (opts?.fresh) {
    try {
      return await (priv ? fetchPrivateSchedule(id, fromIso, toIso, courseId) : fetchPublicSchedule(id, fromIso, toIso, courseId));
    } catch (err) {
      console.error("schedule: public_schedule failed", err instanceof Error ? err.message : err);
      return [];
    }
  }
  return getCachedPublicSchedule(id, fromIso, toIso, priv, courseId);
}
