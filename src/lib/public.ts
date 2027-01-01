import "server-only";
import { unstable_cache } from "next/cache";
import { headers } from "next/headers";
import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { PROJECTS_TAG, projectIdTag, projectSlugTag, scheduleTag } from "@/lib/cache";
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

/** One project (course run or lab): its identity, public texts and booking rules. No personal data. */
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
  /** Who can book: anyone, the email domains above, or only the lab's invite list. */
  access_mode: AccessMode;
  /** Invite-only labs: hide the schedule from people who are not invited (staff always see it). */
  private_schedule: boolean;
  /** Students per group that new hardware starts with (null: set it on each hardware type). */
  seats_per_turn: number | null;
  /** Turn length new sessions start with (null: set it on each session). */
  turn_minutes: number | null;
  /** Break between turns new sessions start with (null: no break). */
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
  /** Optional opt-in expiry timestamp until which platform operators have temporary support access. */
  support_access_until: string | null;
};
export type Project = PublicSettings;

/** True when the lab's staff has granted active, non-expired temporary support access to platform operators. */
export function hasActiveSupportAccess(
  project: Pick<PublicSettings, "support_access_until"> | null | undefined,
  nowMs = Date.now(),
): boolean {
  return Boolean(project?.support_access_until && Date.parse(project.support_access_until) > nowMs);
}

const PROJECT_COLUMNS =
  "id, status, is_default, description, course_name, term_label, course_code, project_slug, previous_project_slugs, institution_name, lecturer_name, dpo_contact, supervisory_authority, coordinator_email, contact_note, retention_mode, rolling_retention_days, delete_after, delete_project_after, allowed_domains, access_mode, private_schedule, seats_per_turn, turn_minutes, default_gap_minutes, timezone, submission_date, submission_label, max_upcoming_bookings, max_bookings_per_hardware, booking_window_days, schedule_open_sessions_limit, session_types, schedule_intro, schedule_end_enabled, schedule_end_eyebrow, schedule_end_title, schedule_end_note, guide_intro, guide_key_points, guide_prep_note, guide_extra_note, guide_faqs, waitlist_enabled, borrowing_enabled, expected_students, capacity_alerts_enabled, notify_teammates, teams_mode, teams_max_size, teams_lock_on_book, support_access_until";

type ProjectRow = Omit<PublicSettings, "guide_faqs" | "status" | "retention_mode" | "access_mode" | "teams_mode"> & { guide_faqs: unknown; status: string; retention_mode: string; access_mode: string; teams_mode: string };
const toProject = (row: ProjectRow): Project => ({
  ...row,
  status: row.status as ProjectStatus,
  retention_mode: row.retention_mode === "rolling" ? "rolling" : "semester",
  access_mode: row.access_mode === "invite_only" || row.access_mode === "domains" ? row.access_mode : "open",
  teams_mode: row.teams_mode === "required" || row.teams_mode === "optional" ? row.teams_mode : "off",
  guide_faqs: parseGuideFaqs(row.guide_faqs),
});

/** A project by its current URL code (any status; callers decide who may see drafts). Cached across requests & invalidated by tag. */
export const getProjectBySlug = cache(async (slug: string): Promise<Project | null> => {
  const key = slug.toLowerCase();
  try {
    return await unstable_cache(
      async () => {
        const { data, error } = await createAdminClient().from("projects").select(PROJECT_COLUMNS).eq("project_slug", slug).maybeSingle();
        if (error) throw error;
        return data ? toProject(data as ProjectRow) : null;
      },
      ["project-by-slug", key],
      { tags: [projectSlugTag(key), PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: getProjectBySlug failed", err instanceof Error ? err.message : err);
    return null;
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

/** The project whose former URL code this was (after an admin renamed it). */
export const getProjectByFormerSlug = cache(async (slug: string): Promise<Project | null> => {
  const key = slug.toLowerCase();
  try {
    return await unstable_cache(
      async () => {
        const { data, error } = await createAdminClient().from("projects").select(PROJECT_COLUMNS).contains("previous_project_slugs", [slug]).maybeSingle();
        if (error) throw error;
        return data ? toProject(data as ProjectRow) : null;
      },
      ["project-by-former-slug", key],
      { tags: [projectSlugTag(key), PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: getProjectByFormerSlug failed", err instanceof Error ? err.message : err);
    return null;
  }
});

/** The project in the current URL (/<code>/…), via the header the proxy sets; null on platform pages. */
export const getPublicSettings = cache(async (): Promise<Project | null> => {
  const slug = (await headers()).get("x-project-slug");
  return slug ? getProjectBySlug(slug) : null;
});

export type ProjectSummary = Pick<
  Project,
  "id" | "status" | "is_default" | "description" | "course_name" | "course_code" | "term_label" | "project_slug" | "institution_name" | "lecturer_name"
>;

export type ProjectListItem = ProjectSummary;

/** Lightweight project directory metadata (no `sessions` scan). Used by HeaderBrand and account checks. */
export const listProjectsSummary = cache(async (): Promise<ProjectSummary[]> => {
  try {
    return await unstable_cache(
      async () => {
        const { data, error } = await createAdminClient()
          .from("projects")
          .select("id, status, is_default, description, course_name, course_code, term_label, project_slug, institution_name, lecturer_name, created_at")
          .order("created_at", { ascending: false });
        if (error) throw error;
        return (data ?? []).map((p) => ({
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
        }));
      },
      ["projects-summary"],
      { tags: [PROJECTS_TAG], revalidate: 300 },
    )();
  } catch (err) {
    console.error("public: listProjectsSummary failed", err instanceof Error ? err.message : err);
    return [];
  }
});

/** Every project for the platform home page (drafts and archived ones included; the page filters by viewer). */
export const listProjects = listProjectsSummary;

async function fetchPublicSchedule(id: string, fromIso: string, toIso: string): Promise<ScheduleRow[]> {
  const anon = createClient<Database>(env.supabaseUrl(), env.supabasePublishableKey(), { auth: { persistSession: false } });
  const { data, error } = await anon.rpc("public_schedule", { p_project_id: id, p_from: fromIso, p_to: toIso });
  if (error) throw error;
  return (data ?? []) as ScheduleRow[];
}

/** Private labs only: the full schedule, read with the service key. Callers must check `getLabAccess()` first. */
async function fetchPrivateSchedule(id: string, fromIso: string, toIso: string): Promise<ScheduleRow[]> {
  const { data, error } = await createAdminClient().rpc("public_schedule", { p_project_id: id, p_from: fromIso, p_to: toIso });
  if (error) throw error;
  return (data ?? []) as ScheduleRow[];
}

const getCachedPublicSchedule = cache(async (id: string, fromIso: string, toIso: string, priv: boolean): Promise<ScheduleRow[]> => {
  try {
    return await unstable_cache(
      async () => (priv ? fetchPrivateSchedule(id, fromIso, toIso) : fetchPublicSchedule(id, fromIso, toIso)),
      [priv ? "private-schedule" : "public-schedule", id, fromIso, toIso],
      { tags: [scheduleTag(id)], revalidate: 300 },
    )();
  } catch (err) {
    console.error("schedule: public_schedule failed", err instanceof Error ? err.message : err);
    return [];
  }
});

/** The viewer's standing in one lab: staff (or platform admin) and/or on its invite list. Signed-out visitors get both false. */
export const getLabAccess = cache(async (projectId: string): Promise<{ staff: boolean; invited: boolean }> => {
  try {
    const supabase = await createUserClient();
    const { data: claims } = await supabase.auth.getClaims();
    if (!claims?.claims?.sub) return { staff: false, invited: false };
    const [staff, invited] = await Promise.all([
      supabase.rpc("is_project_admin", { p_project_id: projectId }),
      supabase.rpc("is_project_invited", { p_project_id: projectId }),
    ]);
    return { staff: staff.data === true, invited: invited.data === true };
  } catch {
    return { staff: false, invited: false };
  }
});

/** Whether the viewer may see this lab's schedule (false only for private invite-only labs and outsiders). */
export async function canSeeSchedule(project: Pick<Project, "id" | "access_mode" | "private_schedule">): Promise<boolean> {
  if (!(project.access_mode === "invite_only" && project.private_schedule)) return true;
  const access = await getLabAccess(project.id);
  return access.staff || access.invited;
}

/** Seat counts for one project's kits and turns between two instants (max 200 days), via the anon-safe function. Defaults to the project in the URL. */
export async function getPublicSchedule(from: Date, to: Date, projectId?: string, opts?: { fresh?: boolean }): Promise<ScheduleRow[]> {
  const project = projectId ? await getProjectById(projectId) : await getPublicSettings();
  if (!project) return [];
  const id = project.id;
  const priv = project.access_mode === "invite_only" && project.private_schedule;
  if (priv && !(await canSeeSchedule(project))) return [];
  const fromIso = from.toISOString();
  const toIso = to.toISOString();
  if (opts?.fresh) {
    try {
      return await (priv ? fetchPrivateSchedule(id, fromIso, toIso) : fetchPublicSchedule(id, fromIso, toIso));
    } catch (err) {
      console.error("schedule: public_schedule failed", err instanceof Error ? err.message : err);
      return [];
    }
  }
  return getCachedPublicSchedule(id, fromIso, toIso, priv);
}
