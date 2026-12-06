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
  seats_per_turn: number;
  turn_minutes: number;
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
};
export type Project = PublicSettings;

const PROJECT_COLUMNS =
  "id, status, is_default, description, course_name, term_label, course_code, project_slug, previous_project_slugs, institution_name, lecturer_name, dpo_contact, supervisory_authority, coordinator_email, contact_note, retention_mode, rolling_retention_days, delete_after, delete_project_after, allowed_domains, seats_per_turn, turn_minutes, timezone, submission_date, submission_label, max_upcoming_bookings, max_bookings_per_hardware, booking_window_days, schedule_open_sessions_limit, session_types, schedule_intro, schedule_end_enabled, schedule_end_eyebrow, schedule_end_title, schedule_end_note, guide_intro, guide_key_points, guide_prep_note, guide_extra_note, guide_faqs, waitlist_enabled";

type ProjectRow = Omit<PublicSettings, "guide_faqs" | "status" | "retention_mode"> & { guide_faqs: unknown; status: string; retention_mode: string };
const toProject = (row: ProjectRow): Project => ({
  ...row,
  status: row.status as ProjectStatus,
  retention_mode: row.retention_mode === "rolling" ? "rolling" : "semester",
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

export type ProjectListItem = ProjectSummary & { next_session_at: string | null; sessions_upcoming: number };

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
export const listProjects = cache(async (): Promise<ProjectListItem[]> => {
  try {
    return await unstable_cache(
      async () => {
        const admin = createAdminClient();
        const [{ data: projects, error: pErr }, { data: sessions, error: sErr }] = await Promise.all([
          admin
            .from("projects")
            .select("id, status, is_default, description, course_name, course_code, term_label, project_slug, institution_name, lecturer_name, created_at")
            .order("created_at", { ascending: false }),
          admin.from("sessions").select("project_id, starts_at").eq("cancelled", false).gt("ends_at", new Date().toISOString()).order("starts_at"),
        ]);
        if (pErr) throw pErr;
        if (sErr) throw sErr;
        const next = new Map<string, { first: string; n: number }>();
        for (const s of sessions ?? []) {
          const cur = next.get(s.project_id);
          if (cur) cur.n += 1;
          else next.set(s.project_id, { first: s.starts_at, n: 1 });
        }
        return (projects ?? []).map((p) => ({
          ...p,
          status: p.status as ProjectStatus,
          next_session_at: next.get(p.id)?.first ?? null,
          sessions_upcoming: next.get(p.id)?.n ?? 0,
        }));
      },
      ["projects-with-sessions"],
      { tags: [PROJECTS_TAG], revalidate: 60 },
    )();
  } catch (err) {
    console.error("public: listProjects failed", err instanceof Error ? err.message : err);
    return [];
  }
});

async function fetchPublicSchedule(id: string, fromIso: string, toIso: string): Promise<ScheduleRow[]> {
  const anon = createClient<Database>(env.supabaseUrl(), env.supabasePublishableKey(), { auth: { persistSession: false } });
  const { data, error } = await anon.rpc("public_schedule", { p_project_id: id, p_from: fromIso, p_to: toIso });
  if (error) throw error;
  return (data ?? []) as ScheduleRow[];
}

const getCachedPublicSchedule = cache(async (id: string, fromIso: string, toIso: string): Promise<ScheduleRow[]> => {
  try {
    return await unstable_cache(
      async () => fetchPublicSchedule(id, fromIso, toIso),
      ["public-schedule", id, fromIso, toIso],
      { tags: [scheduleTag(id)], revalidate: 60 },
    )();
  } catch (err) {
    console.error("schedule: public_schedule failed", err instanceof Error ? err.message : err);
    return [];
  }
});

/** Seat counts for one project's kits and turns between two instants (max 200 days), via the anon-safe function. Defaults to the project in the URL. */
export async function getPublicSchedule(from: Date, to: Date, projectId?: string, opts?: { fresh?: boolean }): Promise<ScheduleRow[]> {
  const id = projectId ?? (await getPublicSettings())?.id;
  if (!id) return [];
  const fromIso = from.toISOString();
  const toIso = to.toISOString();
  if (opts?.fresh) {
    try {
      return await fetchPublicSchedule(id, fromIso, toIso);
    } catch (err) {
      console.error("schedule: public_schedule failed", err instanceof Error ? err.message : err);
      return [];
    }
  }
  return getCachedPublicSchedule(id, fromIso, toIso);
}
