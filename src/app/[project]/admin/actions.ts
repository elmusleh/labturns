"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { canManageCourse, requireAdmin, requireLabAdmin, type SessionUser } from "@/lib/auth";
import { invalidateProjectCache, invalidateScheduleCache, invalidateUserRoles } from "@/lib/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ruleCode } from "@/lib/errors";
import { extractEmails, hasPlusAlias, normaliseEmail, isValidEmail } from "@/lib/domain";
import { projectLabel, projectShortName } from "@/lib/brand";
import { sendEmail } from "@/lib/email/send";
import * as tpl from "@/lib/email/templates";
import { env } from "@/lib/env";
import { getOperator } from "@/lib/legal";
import { hashKey } from "@/lib/tokens";
import { isValidProjectSlug, projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";
import { hasActiveSupportAccess, listProjectCourses, type Course, type Project } from "@/lib/public";
import {
  notifyBookingMovedByStaff,
  notifyHardwareModeChanged,
  notifySessionRoomChanged,
  notifyStaffCancellation,
  notifyStaffCancellationDetailed,
  notifyWaitlistForBooking,
  notifyWaitlistForNewSession,
  notifyWaitlistForRestoredHardware,
} from "@/lib/notify";
import { normaliseSessionTypes, sessionKindLabel, splitGroupName } from "@/lib/schedule";
import { parseIncludedGroupIdsField } from "@/lib/hardware-selection";
import { validateRetentionDates, validateSessionAgainstRetention } from "@/lib/retention";
import { berlinInstant, getProjectHolidayRanges, materializeSeries, topUpProjectSeries, topUpSeriesForSession } from "@/lib/series";
import { generateOccurrences, isoWeekday, type EndsType, type MonthlyMode, type RecurrenceFreq } from "@/lib/recurrence";
import { parseTeamRoster } from "@/lib/teams";
import { addDays, berlinDay, formatDay, formatRange, isValidTimeZone } from "@/lib/time";

const uuid = z.uuid();
function go(path: string, key: "ok" | "error", code: string): never {
  const hashIdx = path.indexOf("#");
  const basePath = hashIdx >= 0 ? path.slice(0, hashIdx) : path;
  const hash = hashIdx >= 0 ? path.slice(hashIdx) : "";
  redirect(`${basePath}${basePath.includes("?") ? "&" : "?"}${key}=${code}${hash}`);
}
/**
 * Checks the caller administers the project in the URL; returns that project and
 * its base path ("/mro-m-1-f26"). Every query below is also limited to this
 * project, so a form posted from one project's page can never touch another's rows
 * (the database policies enforce the same per project).
 */
async function adminContext(): Promise<{
  base: string;
  project: Project;
  effective: Project;
  course: Course | null;
  courseId: string | null;
  me: SessionUser;
}> {
  const [me, ctx] = await Promise.all([requireAdmin(), requireRouteContext()]);
  return {
    base: projectHref(ctx.slug),
    project: ctx.project,
    effective: ctx.effective,
    course: ctx.course,
    courseId: ctx.courseId,
    me,
  };
}

/** Lab-wide Admin only (`course_id IS NULL`); Course Staff are redirected to Bookings. */
async function labAdminContext(): Promise<{
  base: string;
  project: Project;
  effective: Project;
  course: Course | null;
  courseId: string | null;
  me: SessionUser;
}> {
  const [me, ctx] = await Promise.all([requireLabAdmin(), requireRouteContext()]);
  return {
    base: projectHref(ctx.slug),
    project: ctx.project,
    effective: ctx.effective,
    course: ctx.course,
    courseId: ctx.courseId,
    me,
  };
}

/** Invalidate project + all of its courses' cached route/schedule tags. */
async function invalidateWorkspaceCache(
  project: Pick<Project, "id" | "project_slug" | "previous_project_slugs">,
  extraSlugs: string[] = [],
  includeSchedule = true,
) {
  const courses = await listProjectCourses(project.id);
  const slugs = [
    project.project_slug,
    ...project.previous_project_slugs,
    ...courses.flatMap((c) => [c.slug, ...c.previous_slugs]),
    ...extraSlugs,
  ];
  invalidateProjectCache({ id: project.id, slugs: [...new Set(slugs.filter(Boolean))], includeSchedule });
}

type HardwareOverrideInput = {
  courseId: string;
  bookingMode: "solo" | "team_unit" | "seats";
  seatsPerTurn: number;
  maxTeamSize: number;
};

type HardwareQuotaInput = {
  labGroupId: string;
  courseId: string | null;
  maxUnits: number;
  releaseBeforeHours: number | null;
};

function parseCourseOverridesField(raw: unknown, validCourseIds: Set<string>): HardwareOverrideInput[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const seen = new Set<string>();
    const out: HardwareOverrideInput[] = [];
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const cid = String((item as Record<string, unknown>).courseId ?? "");
      if (!validCourseIds.has(cid) || seen.has(cid)) continue;
      const modeRaw = String((item as Record<string, unknown>).bookingMode ?? "");
      if (modeRaw !== "solo" && modeRaw !== "team_unit" && modeRaw !== "seats") continue;
      const seatsRaw = Math.trunc(Number((item as Record<string, unknown>).seatsPerTurn) || 1);
      const teamRaw = Math.trunc(Number((item as Record<string, unknown>).maxTeamSize) || 4);
      seen.add(cid);
      out.push({
        courseId: cid,
        bookingMode: modeRaw,
        seatsPerTurn: modeRaw === "seats" ? Math.max(2, Math.min(50, seatsRaw)) : 1,
        maxTeamSize: Math.max(2, Math.min(50, teamRaw)),
      });
    }
    return out;
  } catch {
    return [];
  }
}

function parseHardwareQuotasField(
  raw: unknown,
  validGroupIds: Set<string>,
  validCourseIds: Set<string>,
): HardwareQuotaInput[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const seen = new Set<string>();
    const out: HardwareQuotaInput[] = [];
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const gid = String(r.labGroupId ?? "");
      if (!validGroupIds.has(gid)) continue;
      const cidRaw = r.courseId === null || r.courseId === undefined || r.courseId === "" ? null : String(r.courseId);
      if (cidRaw !== null && !validCourseIds.has(cidRaw)) continue;
      const maxUnits = Math.trunc(Number(r.maxUnits) || 0);
      if (maxUnits < 1 || maxUnits > 50) continue;
      const relRaw = r.releaseBeforeHours === null || r.releaseBeforeHours === undefined || r.releaseBeforeHours === ""
        ? null
        : Math.trunc(Number(r.releaseBeforeHours));
      const releaseBeforeHours = relRaw !== null && Number.isFinite(relRaw) && relRaw >= 1 && relRaw <= 168 ? relRaw : null;
      const key = `${gid}:${cidRaw ?? "all"}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ labGroupId: gid, courseId: cidRaw, maxUnits, releaseBeforeHours });
    }
    return out;
  } catch {
    return [];
  }
}

async function resolveCourseIdsScope(
  projectId: string,
  me: SessionUser,
  modeRaw: string | undefined,
  idsRaw: string | undefined,
): Promise<{ ok: true; value: string[] | null } | { ok: false; error: "invalid_course_scope" | "admin_only" }> {
  const courses = await listProjectCourses(projectId);
  if (courses.length === 0) return { ok: true, value: null };
  const validIds = new Set(courses.map((c) => c.id));

  if (!me.isLabAdmin) {
    const allowed = new Set((me.staffCourseIds ?? []).filter((id) => validIds.has(id)));
    if (allowed.size === 0) return { ok: false, error: "admin_only" };
    if (modeRaw === "selected") {
      const picked = [...new Set((idsRaw ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
      if (picked.length === 0 || picked.some((id) => !allowed.has(id))) {
        return { ok: false, error: "admin_only" };
      }
      return { ok: true, value: picked };
    }
    // Course staff default strictly to their assigned course(s).
    return { ok: true, value: [...allowed] };
  }

  if (modeRaw !== "selected") return { ok: true, value: null };
  const picked = [...new Set((idsRaw ?? "").split(",").map((s) => s.trim()).filter((id) => validIds.has(id)))];
  if (picked.length === 0) return { ok: false, error: "invalid_course_scope" };
  if (picked.length >= validIds.size) return { ok: true, value: null };
  return { ok: true, value: picked };
}

async function syncSessionHardwareQuotas(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
  sessionId: string,
  quotas: HardwareQuotaInput[],
) {
  await supabase.from("session_hardware_quotas").delete().eq("session_id", sessionId).eq("project_id", projectId);
  if (quotas.length > 0) {
    await supabase.from("session_hardware_quotas").insert(
      quotas.map((q) => ({
        project_id: projectId,
        session_id: sessionId,
        lab_group_id: q.labGroupId,
        course_id: q.courseId,
        max_units: q.maxUnits,
        release_before_hours: q.releaseBeforeHours,
      })),
    );
  }
}

async function syncSeriesHardwareQuotas(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
  seriesId: string,
  quotas: HardwareQuotaInput[],
) {
  await supabase.from("session_series_hardware_quotas").delete().eq("series_id", seriesId).eq("project_id", projectId);
  if (quotas.length > 0) {
    await supabase.from("session_series_hardware_quotas").insert(
      quotas.map((q) => ({
        project_id: projectId,
        series_id: seriesId,
        lab_group_id: q.labGroupId,
        course_id: q.courseId,
        max_units: q.maxUnits,
        release_before_hours: q.releaseBeforeHours,
      })),
    );
  }
}
/** Does this kit / session / booking belong to the project? Guards actions that take an id from the form. */
async function inProject(table: "kits" | "sessions" | "bookings", id: string, projectId: string): Promise<boolean> {
  const supabase = await createClient();
  const { count } = await supabase.from(table).select("id", { count: "exact", head: true }).eq("id", id).eq("project_id", projectId);
  return Boolean(count);
}

/** A same-site return path from the form, or the fallback. */
const returnPath = (f: FormData, fallback: string) => {
  const v = String(f.get("return") ?? "");
  return v.startsWith("/") && !v.startsWith("//") ? v : fallback;
};
const text = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").trim();
  return v === "" ? null : v;
};

// ---------------------------------------------------------------- settings
export async function saveSettings(f: FormData) {
  const { base, project } = await labAdminContext();
  const parsed = z
    .object({
      course_name: z.string().min(1).max(200),
      term_label: z.string().max(60).default(""),
      course_code: z.string().max(24).default(""),
      project_slug: z.string().trim().toLowerCase().refine(isValidProjectSlug),
      status: z.enum(["draft", "open", "closed", "archived"]),
      description: z.string().max(500).default(""),
      institution_name: z.string().max(160).default(""),
      timezone: z.string().trim().min(1).max(60).refine(isValidTimeZone).default("Europe/Berlin"),
      retention_mode: z.enum(["semester", "rolling"]).default("semester"),
      rolling_retention_days: z.coerce.number().int().min(1).max(365).default(30),
      last_regular_day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")),
      delete_after: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      delete_project_after: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
      submission_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
      submission_label: z.string().max(120).default("Final report submission"),
      max_upcoming_bookings: z.string().default(""),
      max_bookings_per_hardware: z.string().default(""),
      booking_window_days: z.string().default(""),
      schedule_open_sessions_limit: z.string().default(""),
      schedule_intro: z.string().min(1).max(300),
      schedule_end_eyebrow: z.string().max(120).default(""),
      schedule_end_title: z.string().max(200).default(""),
      schedule_end_note: z.string().max(1000).default(""),
      guide_intro: z.string().min(1).max(300),
      guide_key_points: z.string().max(2000).default(""),
      guide_extra_note: z.string().max(1000).default(""),
      guide_faqs: z.string().max(40000).default("[]"),
    })
    .safeParse(Object.fromEntries(f));
  if (!parsed.success) {
    const slugBad = parsed.error.issues.some((i) => i.path[0] === "project_slug");
    go(`${base}/admin/settings`, "error", slugBad ? "invalid_project_code" : "unknown");
  }
  const d = parsed.data!;
  let parsedFaqs: { q: string; a: string }[] = [];
  try {
    const faqSchema = z.array(z.object({ q: z.string().trim().min(1).max(300), a: z.string().trim().min(1).max(1500) })).max(50);
    const res = faqSchema.safeParse(JSON.parse(d.guide_faqs));
    if (!res.success) go(`${base}/admin/settings`, "error", "unknown");
    parsedFaqs = res.data!;
  } catch {
    go(`${base}/admin/settings`, "error", "unknown");
  }
  // Renaming the project code keeps the old one, so links already shared still redirect.
  const oldSlug = project.project_slug;
  const previous = new Set(project.previous_project_slugs);
  if (oldSlug !== d.project_slug) previous.add(oldSlug);
  previous.delete(d.project_slug);
  const supabase = await createClient();

  // Guard against setting delete_after earlier than existing upcoming sessions (semester mode)
  // or setting delete_project_after before delete_after.
  let latestUpcomingSessionDay: string | null = null;
  if (d.retention_mode === "semester") {
    const { data: latestRow } = await supabase
      .from("sessions")
      .select("starts_at")
      .eq("project_id", project.id)
      .eq("cancelled", false)
      .gt("ends_at", new Date().toISOString())
      .order("starts_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestRow?.starts_at) {
      latestUpcomingSessionDay = berlinDay(new Date(latestRow.starts_at), d.timezone);
    }
  }
  const retentionErr = validateRetentionDates({
    retentionMode: d.retention_mode,
    deleteAfter: d.delete_after,
    deleteProjectAfter: d.delete_project_after || null,
    latestUpcomingSessionDay,
  });
  if (retentionErr) go(`${base}/admin/settings`, "error", retentionErr);

  const { error } = await supabase
    .from("projects")
    .update({
      status: d.status,
      description: d.description.trim(),
      course_name: d.course_name,
      term_label: d.term_label.trim(),
      course_code: d.course_code.trim().toUpperCase(),
      project_slug: d.project_slug,
      previous_project_slugs: [...previous],
      institution_name: d.institution_name.trim(),
      timezone: d.timezone,
      retention_mode: d.retention_mode,
      rolling_retention_days: d.rolling_retention_days,
      last_regular_day: d.last_regular_day || null,
      delete_after: d.delete_after,
      delete_project_after: d.delete_project_after || null,
      submission_date: d.submission_date || null,
      submission_label: d.submission_label.trim(),
      max_upcoming_bookings: /^\d+$/.test(d.max_upcoming_bookings) && Number(d.max_upcoming_bookings) >= 1 ? Math.min(Number(d.max_upcoming_bookings), 50) : null,
      max_bookings_per_hardware: /^\d+$/.test(d.max_bookings_per_hardware) && Number(d.max_bookings_per_hardware) >= 1 ? Math.min(Number(d.max_bookings_per_hardware), 20) : null,
      booking_window_days: /^\d+$/.test(d.booking_window_days) && Number(d.booking_window_days) >= 1 ? Math.min(Number(d.booking_window_days), 180) : null,
      schedule_open_sessions_limit: /^\d+$/.test(d.schedule_open_sessions_limit) && Number(d.schedule_open_sessions_limit) >= 1
        ? Math.min(Number(d.schedule_open_sessions_limit), 50)
        : null,
      schedule_intro: d.schedule_intro.trim(),
      schedule_end_enabled: f.get("schedule_end_enabled") === "on",
      schedule_end_eyebrow: d.schedule_end_eyebrow.trim(),
      schedule_end_title: d.schedule_end_title.trim(),
      schedule_end_note: d.schedule_end_note.trim(),
      guide_intro: d.guide_intro.trim(),
      guide_key_points: d.guide_key_points.trim(),
      guide_extra_note: d.guide_extra_note.trim() || null,
      guide_faqs: parsedFaqs,
      waitlist_enabled: f.get("waitlist_enabled") === "on",
      borrowing_enabled: f.get("borrowing_enabled") === "on",
    })
    .eq("id", project.id);
  if (error) go(`${base}/admin/settings`, "error", error.message.includes("project_code_taken") || error.code === "23505" ? "project_code_taken" : "unknown");
  // If the admin increased the rolling open-session target, top up active recurring schedules right away.
  await topUpProjectSeries(project.id);
  invalidateProjectCache({
    id: project.id,
    slugs: [oldSlug, d.project_slug, ...project.previous_project_slugs],
    includeSchedule: true,
  });
  // Same address: refresh the project frame (status banner, badge, footer). A new code is a
  // different URL, which renders the frame fresh anyway.
  if (d.project_slug === oldSlug) revalidatePath(projectHref(oldSlug), "layout");
  go(`${projectHref(d.project_slug)}/admin/settings`, "ok", "saved");
}

/** Save only the lab identity and basic operating state. */
export async function saveLabBasics(f: FormData) {
  const { base, project } = await labAdminContext();
  const parsed = z.object({
    course_name: z.string().min(1).max(200),
    term_label: z.string().max(60).default(""),
    course_code: z.string().max(24).default(""),
    project_slug: z.string().trim().toLowerCase().refine(isValidProjectSlug),
    status: z.enum(["draft", "open", "closed", "archived"]),
    description: z.string().max(500).default(""),
    institution_name: z.string().max(160).default(""),
    timezone: z.string().trim().min(1).max(60).refine(isValidTimeZone),
  }).safeParse(Object.fromEntries(f));
  if (!parsed.success) go(`${base}/admin/settings`, "error", parsed.error.issues.some((i) => i.path[0] === "project_slug") ? "invalid_project_code" : "unknown");
  const d = parsed.data!;
  const oldSlug = project.project_slug;
  const previous = new Set(project.previous_project_slugs);
  if (oldSlug !== d.project_slug) previous.add(oldSlug);
  previous.delete(d.project_slug);
  const { error } = await (await createClient()).from("projects").update({
    course_name: d.course_name,
    term_label: d.term_label.trim(),
    course_code: d.course_code.trim().toUpperCase(),
    project_slug: d.project_slug,
    previous_project_slugs: [...previous],
    status: d.status,
    description: d.description.trim(),
    institution_name: d.institution_name.trim(),
    timezone: d.timezone,
  }).eq("id", project.id);
  if (error) go(`${base}/admin/settings`, "error", error.message.includes("project_code_taken") || error.code === "23505" ? "project_code_taken" : "unknown");
  invalidateProjectCache({ id: project.id, slugs: [oldSlug, d.project_slug, ...project.previous_project_slugs], includeSchedule: true });
  if (d.project_slug === oldSlug) revalidatePath(projectHref(oldSlug), "layout");
  go(`${projectHref(d.project_slug)}/admin/settings`, "ok", "saved");
}

function cappedSetting(f: FormData, key: string, min: number, max: number): number | null {
  const raw = String(f.get(key) ?? "").trim();
  return /^\d+$/.test(raw) && Number(raw) >= min ? Math.min(Number(raw), max) : null;
}

/** Save booking limits, class size, and notification behaviour from Admin → Bookings → Booking settings. */
export async function saveBookingRules(f: FormData) {
  const { base, project } = await labAdminContext();
  const back = `${base}/admin/bookings`;
  const expectedStudents = cappedSetting(f, "expected_students", 1, 5000);
  const { error } = await (await createClient()).from("projects").update({
    max_upcoming_bookings: cappedSetting(f, "max_upcoming_bookings", 1, 50),
    max_bookings_per_hardware: cappedSetting(f, "max_bookings_per_hardware", 1, 20),
    booking_window_days: cappedSetting(f, "booking_window_days", 1, 180),
    expected_students: expectedStudents,
    capacity_alerts_enabled: f.get("capacity_alerts_enabled") === "on",
    notify_teammates: f.get("notify_teammates") === "on",
    waitlist_enabled: f.get("waitlist_enabled") === "on",
  }).eq("id", project.id);
  if (error) go(back, "error", "unknown");
  invalidateProjectCache({ id: project.id, slugs: [project.project_slug, ...project.previous_project_slugs], includeSchedule: true });
  go(back, "ok", "saved");
}

/** Save only the retention policy and its dates (from Admin → Advanced). */
export async function saveRetentionSettings(f: FormData) {
  const { base, project } = await labAdminContext();
  const back = `${base}/admin/advanced`;
  const parsed = z.object({
    retention_mode: z.enum(["semester", "rolling"]),
    rolling_retention_days: z.coerce.number().int().min(1).max(365),
    last_regular_day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")),
    delete_after: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    delete_project_after: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")),
  }).safeParse(Object.fromEntries(f));
  if (!parsed.success) go(back, "error", "unknown");
  const d = parsed.data!;
  let latestUpcomingSessionDay: string | null = null;
  if (d.retention_mode === "semester") {
    const { data } = await (await createClient()).from("sessions").select("starts_at").eq("project_id", project.id).eq("cancelled", false).gt("ends_at", new Date().toISOString()).order("starts_at", { ascending: false }).limit(1).maybeSingle();
    if (data?.starts_at) latestUpcomingSessionDay = berlinDay(new Date(data.starts_at), project.timezone);
  }
  const retentionErr = validateRetentionDates({ retentionMode: d.retention_mode, deleteAfter: d.delete_after, deleteProjectAfter: d.delete_project_after || null, latestUpcomingSessionDay });
  if (retentionErr) go(back, "error", retentionErr);
  const { error } = await (await createClient()).from("projects").update({
    retention_mode: d.retention_mode,
    rolling_retention_days: d.rolling_retention_days,
    last_regular_day: d.last_regular_day || null,
    delete_after: d.delete_after,
    delete_project_after: d.delete_project_after || null,
  }).eq("id", project.id);
  if (error) go(back, "error", "unknown");
  invalidateProjectCache({ id: project.id, slugs: [project.project_slug, ...project.previous_project_slugs], includeSchedule: true });
  go(back, "ok", "saved");
}

/** Save the schedule intro, end banner, and submission details. */
export async function saveScheduleContent(f: FormData) {
  const { base, project } = await labAdminContext();
  const parsed = z.object({
    submission_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
    submission_label: z.string().max(120).default("Final report submission"),
    schedule_intro: z.string().min(1).max(300),
    schedule_end_eyebrow: z.string().max(120).default(""),
    schedule_end_title: z.string().max(200).default(""),
    schedule_end_note: z.string().max(1000).default(""),
  }).safeParse(Object.fromEntries(f));
  if (!parsed.success) go(`${base}/admin/settings`, "error", "unknown");
  const d = parsed.data!;
  const { error } = await (await createClient()).from("projects").update({
    submission_date: d.submission_date || null,
    submission_label: d.submission_label.trim(),
    schedule_intro: d.schedule_intro.trim(),
    schedule_end_enabled: f.get("schedule_end_enabled") === "on",
    schedule_end_eyebrow: d.schedule_end_eyebrow.trim(),
    schedule_end_title: d.schedule_end_title.trim(),
    schedule_end_note: d.schedule_end_note.trim(),
  }).eq("id", project.id);
  if (error) go(`${base}/admin/settings`, "error", "unknown");
  invalidateProjectCache({ id: project.id, slugs: [project.project_slug, ...project.previous_project_slugs], includeSchedule: true });
  revalidatePath(projectHref(project.project_slug), "layout");
  go(`${base}/admin/settings`, "ok", "saved");
}

/** Save the Guide copy and FAQ content. */
export async function saveGuideContent(f: FormData) {
  const { base, project } = await labAdminContext();
  const parsed = z.object({
    guide_intro: z.string().min(1).max(300),
    guide_key_points: z.string().max(2000).default(""),
    guide_extra_note: z.string().max(1000).default(""),
    guide_faqs: z.string().max(40000).default("[]"),
  }).safeParse(Object.fromEntries(f));
  if (!parsed.success) go(`${base}/admin/settings`, "error", "unknown");
  const d = parsed.data!;
  let parsedFaqs: { q: string; a: string }[] = [];
  try {
    const faqSchema = z.array(z.object({ q: z.string().trim().min(1).max(300), a: z.string().trim().min(1).max(1500) })).max(50);
    const result = faqSchema.safeParse(JSON.parse(d.guide_faqs));
    if (!result.success) go(`${base}/admin/settings`, "error", "unknown");
    parsedFaqs = result.data!;
  } catch {
    go(`${base}/admin/settings`, "error", "unknown");
  }
  const { error } = await (await createClient()).from("projects").update({
    guide_intro: d.guide_intro.trim(),
    guide_key_points: d.guide_key_points.trim(),
    guide_extra_note: d.guide_extra_note.trim() || null,
    guide_faqs: parsedFaqs,
  }).eq("id", project.id);
  if (error) go(`${base}/admin/settings`, "error", "unknown");
  invalidateProjectCache({ id: project.id, slugs: [project.project_slug, ...project.previous_project_slugs], includeSchedule: true });
  revalidatePath(projectHref(project.project_slug), "layout");
  go(`${base}/admin/settings`, "ok", "saved");
}

/** Lab-wide hardware borrowing switch, kept with the hardware administration UI. */
export async function saveHardwareSettings(f: FormData) {
  const { base, project } = await labAdminContext();
  const { error } = await (await createClient()).from("projects").update({ borrowing_enabled: f.get("borrowing_enabled") === "on" }).eq("id", project.id);
  if (error) go(`${base}/admin/hardware`, "error", "unknown");
  invalidateProjectCache({ id: project.id, slugs: [project.project_slug, ...project.previous_project_slugs], includeSchedule: true });
  go(`${base}/admin/hardware`, "ok", "saved");
}

/** Session settings dialog: rolling queue length for recurring schedules. */
export async function saveSessionDefaults(f: FormData) {
  const { base, project } = await labAdminContext();
  const back = `${base}/admin/sessions`;
  const openSessionsLimit = cappedSetting(f, "schedule_open_sessions_limit", 1, 50);
  if (openSessionsLimit === null) go(back, "error", "unknown");
  const supabase = await createClient();
  const { error } = await supabase
    .from("projects")
    .update({ schedule_open_sessions_limit: openSessionsLimit })
    .eq("id", project.id);
  if (error) go(back, "error", "unknown");
  await topUpProjectSeries(project.id);
  invalidateProjectCache({ id: project.id, slugs: [project.project_slug, ...project.previous_project_slugs], includeSchedule: true });
  go(back, "ok", "saved");
}

/** Coordinator contact, edited on the Staff page with its own Save button. */
export async function saveContact(f: FormData) {
  const { base, project } = await labAdminContext();
  const back = `${base}/admin/staff`;
  const email = normaliseEmail(String(f.get("coordinator_email") ?? ""));
  const note = String(f.get("contact_note") ?? "").trim();
  if (email && !isValidEmail(email)) go(back, "error", "invalid_email");
  if (note.length > 500) go(back, "error", "unknown");
  const supabase = await createClient();
  const { error } = await supabase
    .from("projects")
    .update({ coordinator_email: email || null, contact_note: note || null })
    .eq("id", project.id);
  if (error) go(back, "error", "unknown");
  invalidateProjectCache({ id: project.id, slugs: [project.project_slug, ...project.previous_project_slugs], includeSchedule: false });
  revalidatePath(projectHref(project.project_slug), "layout");
  go(back, "ok", "saved");
}

// ---------------------------------------------------------------- access (who can book)
const MAX_ALLOWLIST = 2000;

async function refreshAccess(project: Project) {
  await invalidateWorkspaceCache(project, [], true);
  revalidatePath(projectHref(project.project_slug), "layout");
}

/** Who can book: anyone, listed email domains, or only invited emails. The domain list is kept only in "domains" mode. */
export async function saveAccess(f: FormData) {
  const { base, project } = await labAdminContext();
  const back = `${base}/admin/staff#access`;
  const raw = String(f.get("access_mode") ?? "");
  const mode = raw === "domains" || raw === "invite_only" ? raw : "open";
  const domains =
    mode === "domains"
      ? [...new Set(String(f.get("allowed_domains") ?? "").slice(0, 1000).split(/[\s,;]+/).map((x) => x.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))]
      : [];
  if (mode === "domains" && (domains.length === 0 || domains.some((d) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)))) {
    go(back, "error", "invalid_domains");
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from("projects")
    .update({ access_mode: mode, allowed_domains: domains, private_schedule: mode === "invite_only" && f.get("private_schedule") === "on" })
    .eq("id", project.id);
  if (error) go(back, "error", "unknown");
  await refreshAccess(project);
  go(back, "ok", "access_saved");
}

/** Resolves optional course_id for invite-list operations, enforcing Course Staff scoping. */
function resolveAllowlistCourseId(f: FormData, me: SessionUser, fallbackCourseId: string | null): { ok: true; courseId: string | null } | { ok: false } {
  const raw = String(f.get("course_id") ?? "").trim();
  let targetCourseId: string | null = null;
  if (raw) {
    const parsed = uuid.safeParse(raw);
    if (!parsed.success) return { ok: false };
    targetCourseId = parsed.data;
  } else if (!me.isLabAdmin) {
    targetCourseId = fallbackCourseId ?? (me.staffCourseIds?.length === 1 ? me.staffCourseIds[0] : null);
  }
  if (!me.isLabAdmin && !canManageCourse(me, targetCourseId)) return { ok: false };
  return { ok: true, courseId: targetCourseId };
}

/** Adds pasted email addresses (names and '+' aliases dropped) to this lab's or course's invite list. */
export async function addAllowlistEmails(f: FormData) {
  const { base, project, courseId, me } = await adminContext();
  const back = returnPath(f, `${base}/admin/staff#access`);
  const resolved = resolveAllowlistCourseId(f, me, courseId);
  if (!resolved.ok) go(back, "error", "admin_only");
  const targetCourseId = resolved.courseId;

  const { valid } = extractEmails(String(f.get("emails") ?? "").slice(0, 200_000));
  if (valid.length === 0) go(back, "error", "allowlist_empty");
  const supabase = await createClient();
  let existingQuery = supabase
    .from("project_allowlist")
    .select("email")
    .eq("project_id", project.id);
  existingQuery = targetCourseId ? existingQuery.eq("course_id", targetCourseId) : existingQuery.is("course_id", null);
  const { data: existingRows } = await existingQuery;
  const existingSet = new Set((existingRows ?? []).map((r) => r.email.toLowerCase()));
  const fresh = [...new Set(valid.map((e) => e.toLowerCase()))].filter((e) => !existingSet.has(e));
  if (existingSet.size + fresh.length > MAX_ALLOWLIST) go(back, "error", "allowlist_full");
  if (fresh.length > 0) {
    const { error } = await supabase
      .from("project_allowlist")
      .insert(fresh.map((email) => ({ project_id: project.id, course_id: targetCourseId, email })));
    if (error && error.code !== "23505") go(back, "error", "unknown");
  }
  await refreshAccess(project);
  go(back, "ok", "allowlist_added");
}

export async function removeAllowlistEmail(f: FormData) {
  const { base, project, courseId, me } = await adminContext();
  const back = returnPath(f, `${base}/admin/staff#access`);
  const resolved = resolveAllowlistCourseId(f, me, courseId);
  if (!resolved.ok) go(back, "error", "admin_only");
  const email = normaliseEmail(String(f.get("email") ?? ""));
  if (!email) go(back, "error", "unknown");
  const supabase = await createClient();
  let del = supabase.from("project_allowlist").delete().eq("project_id", project.id).eq("email", email);
  del = resolved.courseId ? del.eq("course_id", resolved.courseId) : del.is("course_id", null);
  const { error } = await del;
  if (error) go(back, "error", "unknown");
  await refreshAccess(project);
  go(back, "ok", "allowlist_removed");
}

export async function clearAllowlist(f?: FormData) {
  const { base, project, courseId, me } = await adminContext();
  const back = f ? returnPath(f, `${base}/admin/staff#access`) : `${base}/admin/staff#access`;
  const resolved = f ? resolveAllowlistCourseId(f, me, courseId) : { ok: true as const, courseId: me.isLabAdmin ? null : courseId };
  if (!resolved.ok) go(back, "error", "admin_only");
  const supabase = await createClient();
  let del = supabase.from("project_allowlist").delete().eq("project_id", project.id);
  del = resolved.courseId ? del.eq("course_id", resolved.courseId) : del.is("course_id", null);
  const { error } = await del;
  if (error) go(back, "error", "unknown");
  await refreshAccess(project);
  go(back, "ok", "allowlist_cleared");
}

// ---------------------------------------------------------------- hardware
/** "Students per group" from a hardware form (1–50), else the fallback; null when neither is usable. */
function groupSeats(f: FormData, fallback: number | null): number | null {
  const n = Number(f.get("seats_per_turn"));
  if (Number.isInteger(n) && n >= 1 && n <= 50) return n;
  return fallback && fallback >= 1 && fallback <= 50 ? fallback : null;
}

function parseBookingMode(f: FormData, seats: number): "solo" | "team_unit" | "seats" {
  const raw = String(f.get("booking_mode") ?? "");
  if (raw === "solo" || raw === "team_unit" || raw === "seats") return raw;
  return seats === 1 ? "solo" : "seats";
}

export async function addLabGroup(f: FormData) {
  const { base, project, me } = await labAdminContext();
  const rawName = text(f, "name");
  if (!rawName) go(`${base}/admin/hardware`, "error", "unknown");
  const labsLabel = text(f, "labs");
  const fullName = labsLabel ? `${rawName} · ${labsLabel}` : rawName!;
  const units = Math.max(0, Math.min(50, Math.trunc(Number(f.get("units") ?? 0) || 0)));
  const rawSeats = groupSeats(f, project.seats_per_turn) ?? 1;
  const bookingMode = parseBookingMode(f, rawSeats);
  const seats = bookingMode === "seats" ? Math.max(2, rawSeats) : 1;
  const maxTeamSize =
    bookingMode === "team_unit" && project.teams_mode !== "off"
      ? project.teams_max_size
      : (cappedSetting(f, "max_team_size", 2, 50) ?? 5);
  const turnsNeeded = cappedSetting(f, "turns_needed", 1, 20) ?? 1;

  const scopeRes = await resolveCourseIdsScope(
    project.id,
    me,
    String(f.get("course_scope") ?? "all"),
    String(f.get("course_ids") ?? ""),
  );
  if (!scopeRes.ok) go(`${base}/admin/hardware`, "error", scopeRes.error);

  const supabase = await createClient();
  const { data: created, error } = await supabase
    .from("lab_groups")
    .insert({
      project_id: project.id,
      name: fullName,
      note: text(f, "note"),
      sort: Number(f.get("sort") ?? 0) || 0,
      seats_per_turn: seats,
      booking_mode: bookingMode,
      max_team_size: maxTeamSize,
      turns_needed: turnsNeeded,
      allow_unit_choice: f.get("allow_unit_choice") === "on",
      course_ids: scopeRes.value,
    })
    .select("id")
    .single();
  if (error || !created) go(`${base}/admin/hardware`, "error", "unknown");

  const courses = await listProjectCourses(project.id);
  const overrides = parseCourseOverridesField(f.get("course_overrides"), new Set(courses.map((c) => c.id)));
  if (overrides.length > 0) {
    await supabase.from("lab_group_course_settings").insert(
      overrides.map((o) => ({
        project_id: project.id,
        lab_group_id: created!.id,
        course_id: o.courseId,
        booking_mode: o.bookingMode,
        seats_per_turn: o.seatsPerTurn,
        max_team_size: o.maxTeamSize,
      })),
    );
  }

  if (units > 0) {
    const prefix = rawName!.split(" ")[0] || "Unit";
    const fresh = Array.from({ length: units }, (_, i) => ({ project_id: project.id, lab_group_id: created!.id, label: `${prefix} ${i + 1}` }));
    const { error: kitErr } = await supabase.from("kits").insert(fresh);
    if (kitErr) go(`${base}/admin/hardware`, "error", "unknown");
  }
  invalidateScheduleCache(project.id);
  go(`${base}/admin/hardware`, "ok", "saved");
}

export async function updateLabGroup(f: FormData) {
  const { base, project, me } = await labAdminContext();
  const id = uuid.safeParse(f.get("lab_group_id"));
  const rawName = text(f, "name");
  if (!id.success || !rawName) go(`${base}/admin/hardware`, "error", "unknown");
  const labsLabel = text(f, "labs");
  const fullName = labsLabel ? `${rawName} · ${labsLabel}` : rawName!;
  const rawSeats = groupSeats(f, null);
  const hasMode = f.has("booking_mode");
  const bookingMode = hasMode ? parseBookingMode(f, rawSeats ?? 1) : undefined;
  const seats = bookingMode ? (bookingMode === "seats" ? Math.max(2, rawSeats ?? 5) : 1) : rawSeats;
  const maxTeamSize =
    bookingMode === "team_unit" && project.teams_mode !== "off"
      ? project.teams_max_size
      : cappedSetting(f, "max_team_size", 2, 50);
  const turnsNeeded = cappedSetting(f, "turns_needed", 1, 20);
  const supabase = await createClient();
  const { data: prevGroup } = await supabase
    .from("lab_groups")
    .select("booking_mode, seats_per_turn")
    .eq("id", id.data!)
    .eq("project_id", project.id)
    .maybeSingle();
  const prevMode: "solo" | "team_unit" | "seats" =
    prevGroup?.booking_mode === "team_unit" || prevGroup?.booking_mode === "solo"
      ? prevGroup.booking_mode
      : (prevGroup?.seats_per_turn ?? 1) === 1
        ? "solo"
        : "seats";

  let courseScopePatch: { course_ids: string[] | null } | Record<string, never> = {};
  if (f.has("course_scope")) {
    const scopeRes = await resolveCourseIdsScope(
      project.id,
      me,
      String(f.get("course_scope") ?? "all"),
      String(f.get("course_ids") ?? ""),
    );
    if (!scopeRes.ok) go(`${base}/admin/hardware`, "error", scopeRes.error);
    courseScopePatch = { course_ids: scopeRes.value };
  }

  const { error } = await supabase
    .from("lab_groups")
    .update({
      name: fullName,
      note: text(f, "note"),
      allow_unit_choice: f.get("allow_unit_choice") === "on",
      ...(seats ? { seats_per_turn: seats } : {}),
      ...(bookingMode ? { booking_mode: bookingMode } : {}),
      ...(maxTeamSize ? { max_team_size: maxTeamSize } : {}),
      ...(turnsNeeded ? { turns_needed: turnsNeeded } : {}),
      ...courseScopePatch,
    })
    .eq("id", id.data!)
    .eq("project_id", project.id);
  if (error) go(`${base}/admin/hardware`, "error", "unknown");

  if (f.has("course_overrides")) {
    const courses = await listProjectCourses(project.id);
    const overrides = parseCourseOverridesField(f.get("course_overrides"), new Set(courses.map((c) => c.id)));
    await supabase.from("lab_group_course_settings").delete().eq("lab_group_id", id.data!).eq("project_id", project.id);
    if (overrides.length > 0) {
      await supabase.from("lab_group_course_settings").insert(
        overrides.map((o) => ({
          project_id: project.id,
          lab_group_id: id.data!,
          course_id: o.courseId,
          booking_mode: o.bookingMode,
          seats_per_turn: o.seatsPerTurn,
          max_team_size: o.maxTeamSize,
        })),
      );
    }
  }

  let notifiedStudents = false;
  if (bookingMode && bookingMode !== prevMode) {
    const admin = createAdminClient();
    const { data: groupKits } = await admin
      .from("kits")
      .select("id")
      .eq("lab_group_id", id.data!)
      .eq("project_id", project.id);
    const kitIds = (groupKits ?? []).map((k) => k.id);
    if (kitIds.length > 0) {
      const { data: activeRows } = await admin
        .from("bookings")
        .select("id, kind, turns!inner(kit_id, ends_at)")
        .eq("project_id", project.id)
        .eq("status", "active")
        .in("turns.kit_id", kitIds)
        .gt("turns.ends_at", new Date().toISOString());
      const upcoming = activeRows ?? [];
      const upcomingIds = upcoming.map((b) => b.id);
      const keepPrivate = prevMode !== "seats" && bookingMode === "seats" && f.get("keep_existing_private") === "on";
      if (keepPrivate && upcomingIds.length > 0) {
        const studentIds = upcoming.filter((b) => b.kind !== "reserved").map((b) => b.id);
        const reservedIds = upcoming.filter((b) => b.kind === "reserved").map((b) => b.id);
        if (studentIds.length > 0) {
          await admin
            .from("bookings")
            .update({ kind: "team", open_to_join: false })
            .in("id", studentIds)
            .eq("project_id", project.id);
        }
        if (reservedIds.length > 0) {
          await admin
            .from("bookings")
            .update({ open_to_join: false })
            .in("id", reservedIds)
            .eq("project_id", project.id);
        }
      }
      if (f.get("notify_students") === "on" && upcomingIds.length > 0) {
        const res = await notifyHardwareModeChanged(upcomingIds, bookingMode, seats ?? 1, keepPrivate);
        notifiedStudents = res.sent > 0;
      }
    }
  }

  invalidateScheduleCache(project.id);
  // The Edit hardware dialog also sends the unit count; apply it after the details are saved.
  if (f.has("count")) {
    const target = Number(f.get("count"));
    if (!Number.isInteger(target) || target < 0 || target > 50) go(`${base}/admin/hardware`, "error", "unknown");
    const err = await applyUnitCount(project.id, id.data!, target);
    if (err) go(`${base}/admin/hardware`, "error", err);
  }
  go(`${base}/admin/hardware`, "ok", notifiedStudents ? "saved_notified" : "saved");
}

export async function deleteLabGroup(f: FormData) {
  const { base, project } = await labAdminContext();
  const id = uuid.safeParse(f.get("lab_group_id"));
  if (!id.success) go(`${base}/admin/hardware`, "error", "unknown");
  const staffMessage = String(f.get("staffMessage") ?? "").trim().slice(0, 400) || null;
  const supabase = await createClient();
  const { data: groupKits } = await supabase
    .from("kits")
    .select("id")
    .eq("lab_group_id", id.data!)
    .eq("project_id", project.id);
  const kitIds = (groupKits ?? []).map((k) => k.id);

  let delivery: { attempted: number; sent: number; failed: number } | null = null;
  if (kitIds.length > 0) {
    const { data: active } = await supabase
      .from("bookings")
      .select("id, turns!inner(kit_id, ends_at)")
      .eq("project_id", project.id)
      .eq("status", "active")
      .gt("turns.ends_at", new Date().toISOString())
      .in("turns.kit_id", kitIds);
    const affectedIds = (active ?? []).map((b) => b.id);
    if (affectedIds.length > 0) {
      delivery = await notifyStaffCancellationDetailed(affectedIds, "kit_unavailable", staffMessage);
    }
    const { error: kitErr } = await supabase
      .from("kits")
      .delete()
      .eq("lab_group_id", id.data!)
      .eq("project_id", project.id);
    if (kitErr) go(`${base}/admin/hardware`, "error", "unknown");
  }

  // Clean up any legacy lab rows pointing to this hardware type so FK restrict doesn't block deletion.
  await supabase.from("labs").delete().eq("lab_group_id", id.data!).eq("project_id", project.id);
  const { error } = await supabase.from("lab_groups").delete().eq("id", id.data!).eq("project_id", project.id);
  invalidateScheduleCache(project.id);
  if (error) go(`${base}/admin/hardware`, "error", "unknown");
  if (delivery && delivery.attempted > 0) {
    go(`${base}/admin/hardware`, "ok", delivery.failed === 0 ? "hardware_deleted_emailed" : "hardware_deleted_email_failed");
  }
  go(`${base}/admin/hardware`, "ok", "hardware_deleted");
}

export async function saveLab(f: FormData) {
  const { base, project } = await labAdminContext();
  const parsed = z
    .object({
      id: uuid.optional().or(z.literal("")),
      code: z.string().min(1).max(20),
      title: z.string().min(1).max(120),
      lab_group_id: uuid,
      sort: z.coerce.number().int().default(0),
      note: z.string().max(300).default(""),
    })
    .safeParse(Object.fromEntries(f));
  if (!parsed.success) go(`${base}/admin/hardware`, "error", "unknown");
  const d = parsed.data!;
  const row = { project_id: project.id, code: d.code.trim(), title: d.title.trim(), lab_group_id: d.lab_group_id, sort: d.sort, note: d.note.trim() || null, active: f.get("active") === "on" };
  const supabase = await createClient();
  const { error } = d.id ? await supabase.from("labs").update(row).eq("id", d.id).eq("project_id", project.id) : await supabase.from("labs").insert(row);
  if (!error) invalidateScheduleCache(project.id);
  go(`${base}/admin/hardware`, error ? "error" : "ok", error ? "unknown" : "saved");
}

export async function addKit(f: FormData) {
  const { base, project } = await labAdminContext();
  const group = uuid.safeParse(f.get("lab_group_id"));
  const label = text(f, "label");
  if (!group.success || !label) go(`${base}/admin/hardware`, "error", "unknown");
  const supabase = await createClient();
  const { error } = await supabase.from("kits").insert({ project_id: project.id, lab_group_id: group.data!, label: label!, note: text(f, "note") });
  if (!error) invalidateScheduleCache(project.id);
  go(`${base}/admin/hardware`, error ? "error" : "ok", error ? "unknown" : "saved");
}

/**
 * "Units in service: N" for one hardware type. More: put parked units back, then add
 * new ones ("Cart 4"…). Fewer: park units without upcoming bookings (never cancels one).
 * Returns an error code, or null when the count was applied.
 */
async function applyUnitCount(projectId: string, groupId: string, target: number): Promise<string | null> {
  const supabase = await createClient();
  const { data: kits } = await supabase.from("kits").select("id, label, available").eq("lab_group_id", groupId).eq("project_id", projectId);
  const all = (kits ?? []).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const inService = all.filter((k) => k.available);
  if (target === inService.length) return null;

  if (target > inService.length) {
    let need = target - inService.length;
    for (const k of all.filter((x) => !x.available)) {
      if (need === 0) break;
      await supabase.rpc("set_kit_available", { p_kit_id: k.id, p_available: true });
      need -= 1;
    }
    const prefix = all[0]?.label.replace(/\s*\d+$/, "") || "Unit";
    let n = Math.max(0, ...all.map((k) => Number(k.label.match(/(\d+)$/)?.[1] ?? 0)));
    const fresh = Array.from({ length: need }, () => ({ project_id: projectId, lab_group_id: groupId, label: `${prefix} ${++n}` }));
    if (fresh.length) {
      const { error } = await supabase.from("kits").insert(fresh);
      if (error) return "unknown";
    }
    invalidateScheduleCache(projectId);
    await notifyWaitlistForRestoredHardware(projectId, groupId);
    return null;
  }

  const { data: booked } = await supabase
    .from("bookings").select("turns!inner(kit_id, ends_at)")
    .eq("project_id", projectId)
    .eq("status", "active").gt("turns.ends_at", new Date().toISOString());
  const busy = new Set((booked ?? []).map((b) => (b.turns as unknown as { kit_id: string }).kit_id));
  const free = inService.filter((k) => !busy.has(k.id)).reverse();
  const surplus = inService.length - target;
  if (free.length < surplus) return "kit_has_bookings";
  for (const k of free.slice(0, surplus)) await supabase.rpc("set_kit_available", { p_kit_id: k.id, p_available: false });
  invalidateScheduleCache(projectId);
  return null;
}

export async function setKitAvailable(f: FormData) {
  const { base, project } = await labAdminContext();
  const id = uuid.safeParse(f.get("kitId"));
  if (!id.success) go(`${base}/admin/hardware`, "error", "unknown");
  const available = f.get("available") === "yes";
  const staffMessage = String(f.get("staffMessage") ?? "").trim().slice(0, 400) || null;
  if (!(await inProject("kits", id.data!, project.id))) go(`${base}/admin/hardware`, "error", "unknown");
  const supabase = await createClient();
  const { data: kitRow } = available
    ? await supabase.from("kits").select("lab_group_id").eq("id", id.data!).maybeSingle()
    : { data: null };
  const { data, error } = await supabase.rpc("set_kit_available", { p_kit_id: id.data!, p_available: available });
  if (error) go(`${base}/admin/hardware`, "error", ruleCode(error));
  invalidateScheduleCache(project.id);
  if (!available && data?.length) {
    const delivery = await notifyStaffCancellationDetailed(
      data.map((r) => r.booking_id),
      "kit_unavailable",
      staffMessage,
    );
    if (delivery.attempted > 0) {
      go(`${base}/admin/hardware`, "ok", delivery.failed === 0 ? "kit_disabled_emailed" : "kit_disabled_email_failed");
    }
  } else if (available && kitRow?.lab_group_id) {
    await notifyWaitlistForRestoredHardware(project.id, kitRow.lab_group_id);
  }
  go(`${base}/admin/hardware`, "ok", "saved");
}

export async function deleteKit(f: FormData) {
  const { base, project } = await labAdminContext();
  const id = uuid.safeParse(f.get("kitId"));
  if (!id.success) go(`${base}/admin/hardware`, "error", "unknown");
  const staffMessage = String(f.get("staffMessage") ?? "").trim().slice(0, 400) || null;
  const supabase = await createClient();
  const { data: active } = await supabase
    .from("bookings")
    .select("id, turns!inner(kit_id, ends_at)")
    .eq("project_id", project.id)
    .eq("status", "active")
    .gt("turns.ends_at", new Date().toISOString())
    .eq("turns.kit_id", id.data!);
  const affectedIds = (active ?? []).map((b) => b.id);
  let delivery: { attempted: number; sent: number; failed: number } | null = null;
  if (affectedIds.length > 0) {
    delivery = await notifyStaffCancellationDetailed(affectedIds, "kit_unavailable", staffMessage);
  }
  const { error } = await supabase.from("kits").delete().eq("id", id.data!).eq("project_id", project.id);
  if (!error) invalidateScheduleCache(project.id);
  if (error) go(`${base}/admin/hardware`, "error", "unknown");
  if (delivery && delivery.attempted > 0) {
    go(`${base}/admin/hardware`, "ok", delivery.failed === 0 ? "kit_disabled_emailed" : "kit_disabled_email_failed");
  }
  go(`${base}/admin/hardware`, "ok", "saved");
}

/** Edit an individual unit's name, specifications/note, and staff-only serial/asset tag. */
export async function updateKit(f: FormData) {
  const { base, project } = await labAdminContext();
  const id = uuid.safeParse(f.get("kitId"));
  const label = text(f, "label")?.slice(0, 40);
  if (!id.success || !label) go(`${base}/admin/hardware`, "error", "unknown");
  const note = text(f, "note")?.slice(0, 300) ?? null;
  const assetTag = text(f, "asset_tag")?.slice(0, 80) ?? null;
  const supabase = await createClient();
  const { error } = await supabase
    .from("kits")
    .update({ label: label!, note, asset_tag: assetTag })
    .eq("id", id.data!)
    .eq("project_id", project.id);
  if (!error) invalidateScheduleCache(project.id);
  go(`${base}/admin/hardware`, error ? "error" : "ok", error ? "unknown" : "saved");
}

/** Direct staff assignment: lend a unit (take home) or reserve it in-lab (thesis/project). */
export async function createKitLoan(f: FormData) {
  const { base, project } = await labAdminContext();
  const kitId = uuid.safeParse(f.get("kitId"));
  const kind = f.get("kind") === "take_home" ? "take_home" : "in_lab";
  const email = normaliseEmail(String(f.get("borrower_email") ?? ""));
  if (!kitId.success || !isValidEmail(email)) go(`${base}/admin/hardware`, "error", "invalid_email");
  if (!(await inProject("kits", kitId.data!, project.id))) go(`${base}/admin/hardware`, "error", "unknown");
  const dueRaw = String(f.get("due_at") ?? "").trim();
  const dueAt = /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) ? dueRaw : null;
  const location = text(f, "location")?.slice(0, 80) ?? null;
  const note = text(f, "note")?.slice(0, 300) ?? null;

  const supabase = await createClient();
  const { error } = await supabase.from("kit_loans").insert({
    project_id: project.id,
    kit_id: kitId.data!,
    borrower_email: email,
    kind,
    status: "active",
    due_at: dueAt,
    location,
    note,
    approved_at: new Date().toISOString(),
  });
  if (error) go(`${base}/admin/hardware`, "error", "unknown");

  const { data: cancelled } = await supabase.rpc("set_kit_available", { p_kit_id: kitId.data!, p_available: false });
  if (cancelled?.length) {
    await notifyStaffCancellation(cancelled.map((r) => r.booking_id), "kit_unavailable");
  }
  invalidateScheduleCache(project.id);
  go(`${base}/admin/hardware`, "ok", "loan_created");
}

/** Approve a student's pending borrow / in-lab reservation request. */
export async function approveKitLoan(f: FormData) {
  const { base, project } = await labAdminContext();
  const loanId = uuid.safeParse(f.get("loanId"));
  if (!loanId.success) go(`${base}/admin/hardware`, "error", "unknown");
  const supabase = await createClient();
  const { data: loan } = await supabase
    .from("kit_loans")
    .select("id, kit_id, status")
    .eq("id", loanId.data!)
    .eq("project_id", project.id)
    .maybeSingle();
  if (!loan || loan.status !== "requested") return go(`${base}/admin/hardware`, "error", "unknown");

  const { error } = await supabase
    .from("kit_loans")
    .update({ status: "active", approved_at: new Date().toISOString() })
    .eq("id", loan.id)
    .eq("project_id", project.id);
  if (error) return go(`${base}/admin/hardware`, "error", "unknown");

  const { data: cancelled } = await supabase.rpc("set_kit_available", { p_kit_id: loan.kit_id, p_available: false });
  if (cancelled?.length) {
    await notifyStaffCancellation(cancelled.map((r) => r.booking_id), "kit_unavailable");
  }
  invalidateScheduleCache(project.id);
  go(`${base}/admin/hardware`, "ok", "loan_approved");
}

/** Decline a student's pending borrow / in-lab reservation request. */
export async function declineKitLoan(f: FormData) {
  const { base, project } = await labAdminContext();
  const loanId = uuid.safeParse(f.get("loanId"));
  if (!loanId.success) go(`${base}/admin/hardware`, "error", "unknown");
  const supabase = await createClient();
  const { error } = await supabase
    .from("kit_loans")
    .update({ status: "declined" })
    .eq("id", loanId.data!)
    .eq("project_id", project.id)
    .eq("status", "requested");
  go(`${base}/admin/hardware`, error ? "error" : "ok", error ? "unknown" : "loan_declined");
}

/** Mark an active loan / in-lab reservation as returned and put the unit back in service. */
export async function returnKitLoan(f: FormData) {
  const { base, project } = await labAdminContext();
  const loanId = uuid.safeParse(f.get("loanId"));
  if (!loanId.success) go(`${base}/admin/hardware`, "error", "unknown");
  const supabase = await createClient();
  const { data: loan } = await supabase
    .from("kit_loans")
    .select("id, kit_id, status")
    .eq("id", loanId.data!)
    .eq("project_id", project.id)
    .maybeSingle();
  if (!loan || loan.status !== "active") return go(`${base}/admin/hardware`, "error", "unknown");

  const { error } = await supabase
    .from("kit_loans")
    .update({ status: "returned", returned_at: new Date().toISOString() })
    .eq("id", loan.id)
    .eq("project_id", project.id);
  if (error) return go(`${base}/admin/hardware`, "error", "unknown");

  const { data: kitRow } = await supabase.from("kits").select("lab_group_id").eq("id", loan.kit_id).maybeSingle();
  await supabase.rpc("set_kit_available", { p_kit_id: loan.kit_id, p_available: true });
  invalidateScheduleCache(project.id);
  if (kitRow?.lab_group_id) await notifyWaitlistForRestoredHardware(project.id, kitRow.lab_group_id);
  go(`${base}/admin/hardware`, "ok", "loan_returned");
}

// ---------------------------------------------------------------- sessions
/** Ensures a newly used session type label is saved to this lab's reusable dropdown list. */
async function rememberSessionType(project: Project, rawKind: string) {
  const label = sessionKindLabel(rawKind);
  if (!label) return;
  const current = normaliseSessionTypes(project.session_types ?? []);
  if (current.some((t) => t.toLowerCase() === label.toLowerCase()) || current.length >= 20) return;
  const supabase = await createClient();
  await supabase
    .from("projects")
    .update({ session_types: [...current, label] })
    .eq("id", project.id);
  invalidateProjectCache({ id: project.id, slugs: [project.project_slug] });
}

export async function addSessionType(f: FormData) {
  const { base, project } = await labAdminContext();
  const label = sessionKindLabel(String(f.get("label") ?? "").slice(0, 40));
  if (!label) go(`${base}/admin/sessions`, "error", "unknown");
  const current = normaliseSessionTypes(project.session_types ?? []);
  if (!current.some((t) => t.toLowerCase() === label.toLowerCase()) && current.length < 20) {
    const supabase = await createClient();
    const { error } = await supabase
      .from("projects")
      .update({ session_types: [...current, label] })
      .eq("id", project.id);
    if (error) go(`${base}/admin/sessions`, "error", "unknown");
    invalidateProjectCache({ id: project.id, slugs: [project.project_slug] });
  }
  go(`${base}/admin/sessions`, "ok", "saved");
}

export async function removeSessionType(f: FormData) {
  const { base, project } = await labAdminContext();
  const target = sessionKindLabel(String(f.get("label") ?? "")).toLowerCase();
  if (!target) go(`${base}/admin/sessions`, "error", "unknown");
  const next = normaliseSessionTypes(project.session_types ?? []).filter((t) => t.toLowerCase() !== target);
  const supabase = await createClient();
  const { error } = await supabase
    .from("projects")
    .update({ session_types: next })
    .eq("id", project.id);
  if (!error) invalidateProjectCache({ id: project.id, slugs: [project.project_slug] });
  go(`${base}/admin/sessions`, error ? "error" : "ok", error ? "unknown" : "saved");
}

async function resolveIncludedGroupIds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
  mode: string | undefined,
  rawIds: string | undefined,
): Promise<{ ok: true; value: string[] | null } | { ok: false; error: "hardware_required" }> {
  if (mode !== "custom") return { ok: true, value: null };
  const { data: groups } = await supabase
    .from("lab_groups")
    .select("id")
    .eq("project_id", projectId);
  const validIds = new Set((groups ?? []).map((g) => g.id));
  if (validIds.size === 0) return { ok: true, value: null };
  return parseIncludedGroupIdsField(mode, rawIds, validIds);
}

export async function addSession(f: FormData) {
  const { base, project, me } = await adminContext();
  const parsed = z
    .object({
      title: z.string().max(80).default(""),
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      start: z.string().regex(/^\d{2}:\d{2}$/),
      end: z.string().regex(/^\d{2}:\d{2}$/),
      kind: z.string().max(40).default(""),
      room: z.string().max(80).default(""),
      contact: z.string().max(160).default(""),
      note: z.string().max(500).default(""),
      turn_minutes: z.string().default(""),
      max_people: z.string().default(""),
      gap_minutes: z.coerce.number().int().min(0).max(120).default(0),
      repeat_enabled: z.enum(["no", "yes"]).default("no"),
      freq: z.enum(["daily", "weekly", "monthly", "yearly"]).default("weekly"),
      interval: z.coerce.number().int().min(1).max(52).default(1),
      weekdays: z.string().default(""),
      monthly_mode: z.enum(["day_of_month", "nth_weekday"]).default("day_of_month"),
      ends_type: z.enum(["never", "until", "count"]).default("never"),
      ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
      ends_count: z.string().default(""),
      hardware_mode: z.enum(["all", "custom"]).default("all"),
      included_group_ids: z.string().default(""),
      course_scope: z.string().default("all"),
      course_ids: z.string().default(""),
      hardware_quotas: z.string().default(""),
    })
    .safeParse(Object.fromEntries(f));
  if (!parsed.success) go(`${base}/admin/sessions`, "error", "unknown");
  const d = parsed.data!;
  const starts = berlinInstant(d.day, d.start, project.timezone);
  const ends = berlinInstant(d.day, d.end, project.timezone);
  if (ends <= starts) go(`${base}/admin/sessions`, "error", "session_times");

  const sessionRetentionErr = validateSessionAgainstRetention({
    retentionMode: project.retention_mode,
    deleteAfter: project.delete_after,
    day: d.day,
    repeatEnabled: d.repeat_enabled === "yes",
    endsType: d.ends_type,
    endsOn: d.ends_on || null,
  });
  if (sessionRetentionErr) go(`${base}/admin/sessions`, "error", sessionRetentionErr);

  const kind = sessionKindLabel(d.kind).slice(0, 40);
  const minutes = d.turn_minutes ? Number(d.turn_minutes) : null;
  const turnMinutes = minutes && minutes >= 15 && minutes <= 240 ? minutes : null;
  const maxPeople = peopleLimit(d.max_people);
  const title = d.title.trim() || null;
  const room = d.room.trim() || null;
  const contact = d.contact.trim() || null;
  const note = d.note.trim() || null;
  const supabase = await createClient();
  const hwRes = await resolveIncludedGroupIds(supabase, project.id, d.hardware_mode, d.included_group_ids);
  if (!hwRes.ok) return go(`${base}/admin/sessions`, "error", hwRes.error);
  const includedGroupIds = hwRes.value;

  const courseRes = await resolveCourseIdsScope(project.id, me, d.course_scope, d.course_ids);
  if (!courseRes.ok) return go(`${base}/admin/sessions`, "error", courseRes.error);
  const courseIds = courseRes.value;

  const [{ data: projectGroups }, courses] = await Promise.all([
    supabase.from("lab_groups").select("id").eq("project_id", project.id),
    listProjectCourses(project.id),
  ]);
  const validGroupIds = new Set((projectGroups ?? []).map((g) => g.id));
  const validCourseIds = new Set(courses.map((c) => c.id));
  const parsedQuotas = parseHardwareQuotasField(d.hardware_quotas, validGroupIds, validCourseIds);

  if (d.repeat_enabled === "yes") {
    const parsedWeekdays = d.weekdays
      .split(",")
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
    const weekdays = d.freq === "weekly" ? (parsedWeekdays.length > 0 ? [...new Set(parsedWeekdays)].sort((a, b) => a - b) : [isoWeekday(d.day)]) : null;

    let endsOn: string | null = null;
    let endsCount: number | null = null;
    if (d.ends_type === "until") {
      if (!d.ends_on || d.ends_on < d.day) go(`${base}/admin/sessions`, "error", "recurrence_end_before_start");
      endsOn = d.ends_on;
    } else if (d.ends_type === "count") {
      const n = Number(d.ends_count);
      if (!Number.isInteger(n) || n < 1 || n > 200) go(`${base}/admin/sessions`, "error", "unknown");
      endsCount = n;
    }

    const { data: created, error } = await supabase
      .from("session_series")
      .insert({
        project_id: project.id,
        title,
        kind,
        start_time: d.start,
        end_time: d.end,
        room,
        contact,
        note,
        turn_minutes: turnMinutes,
        gap_minutes: d.gap_minutes,
        max_people: maxPeople,
        included_group_ids: includedGroupIds,
        course_ids: courseIds,
        freq: d.freq,
        interval_n: d.interval,
        weekdays,
        monthly_mode: d.freq === "monthly" ? d.monthly_mode : "day_of_month",
        start_date: d.day,
        ends_type: d.ends_type,
        ends_on: endsOn,
        ends_count: endsCount,
      })
      .select("id")
      .single();

    if (error || !created) go(`${base}/admin/sessions`, "error", ruleCode(error));
    if (parsedQuotas.length > 0) {
      await syncSeriesHardwareQuotas(supabase, project.id, created!.id, parsedQuotas);
    }
    if (me.isLabAdmin) await rememberSessionType(project, kind);
    await materializeSeries(created!.id);
    invalidateScheduleCache(project.id, { includeDirectory: true });
    go(`${base}/admin/sessions`, "ok", "series_created");
  }

  const { data: createdSess, error } = await supabase
    .from("sessions")
    .insert({
      project_id: project.id,
      title,
      starts_at: starts,
      ends_at: ends,
      kind,
      room,
      contact,
      note,
      turn_minutes: turnMinutes,
      max_people: maxPeople,
      gap_minutes: d.gap_minutes,
      included_group_ids: includedGroupIds,
      course_ids: courseIds,
    })
    .select("id")
    .single();
  if (!error && createdSess) {
    if (parsedQuotas.length > 0) {
      await syncSessionHardwareQuotas(supabase, project.id, createdSess.id, parsedQuotas);
    }
    if (me.isLabAdmin) await rememberSessionType(project, kind);
    invalidateScheduleCache(project.id, { includeDirectory: true });
    await notifyWaitlistForNewSession(project.id, createdSess.id);
  }
  go(`${base}/admin/sessions`, error ? "error" : "ok", error ? ruleCode(error) : "saved");
}

/** "" → no room limit; otherwise 1–500 people at once. */
function peopleLimit(v: string): number | null {
  const n = Number(v);
  return v.trim() && Number.isInteger(n) && n >= 1 && n <= 500 ? n : null;
}

/**
 * Update a session's details (title, type, room, room limit, contact, note, hardware, course scope, quotas)
 * and — when the session has 0 active bookings — its date, start/end times, turn length, and break.
 */
export async function updateSessionRoom(f: FormData) {
  const { base, project, me } = await adminContext();
  const parsed = z
    .object({
      sessionId: uuid,
      title: z.string().max(80).default(""),
      kind: z.string().max(40).optional(),
      room: z.string().max(80).default(""),
      max_people: z.string().default(""),
      contact: z.string().max(160).default(""),
      note: z.string().max(500).default(""),
      hardware_mode: z.enum(["all", "custom"]).optional(),
      included_group_ids: z.string().optional(),
      course_scope: z.string().optional(),
      course_ids: z.string().optional(),
      hardware_quotas: z.string().optional(),
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      start: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      end: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      turn_minutes: z.string().optional(),
      gap_minutes: z.string().optional(),
    })
    .safeParse(Object.fromEntries(f));
  if (!parsed.success) go(`${base}/admin/sessions`, "error", "unknown");
  const d = parsed.data!;
  const newRoom = d.room.trim() || null;
  const supabase = await createClient();
  const { data: prev } = await supabase
    .from("sessions")
    .select("room")
    .eq("id", d.sessionId)
    .eq("project_id", project.id)
    .maybeSingle();
  const oldRoom = prev?.room?.trim() || null;

  // Inspect active bookings so we preserve booked hardware and only allow schedule edits when unbooked.
  const { data: activeRows } = await supabase
    .from("bookings")
    .select("course_id, turns!inner(session_id, kits!inner(lab_group_id))")
    .eq("project_id", project.id)
    .eq("status", "active")
    .eq("turns.session_id", d.sessionId);
  const activeCount = activeRows?.length ?? 0;

  let hardwarePatch: { included_group_ids: string[] | null } | Record<string, never> = {};
  if (d.hardware_mode !== undefined) {
    const hwRes = await resolveIncludedGroupIds(supabase, project.id, d.hardware_mode, d.included_group_ids);
    if (!hwRes.ok) return go(`${base}/admin/sessions`, "error", hwRes.error);
    let nextIncluded = hwRes.value;
    if (nextIncluded) {
      const merged = new Set(nextIncluded);
      for (const row of activeRows ?? []) {
        const turn = row.turns as unknown as { kits?: { lab_group_id?: string } } | null;
        const gid = turn?.kits?.lab_group_id;
        if (gid) merged.add(gid);
      }
      const { count: totalGroups } = await supabase
        .from("lab_groups")
        .select("id", { count: "exact", head: true })
        .eq("project_id", project.id);
      nextIncluded = totalGroups && merged.size >= totalGroups ? null : [...merged];
    }
    hardwarePatch = { included_group_ids: nextIncluded };
  }

  let coursePatch: { course_ids: string[] | null } | Record<string, never> = {};
  if (d.course_scope !== undefined) {
    const courseRes = await resolveCourseIdsScope(project.id, me, d.course_scope, d.course_ids);
    if (!courseRes.ok) return go(`${base}/admin/sessions`, "error", courseRes.error);
    let nextCourses = courseRes.value;
    if (nextCourses) {
      // Preserve any course that already has active bookings in this session.
      const mergedCourses = new Set(nextCourses);
      for (const row of activeRows ?? []) {
        if (row.course_id) mergedCourses.add(row.course_id);
      }
      const allCourses = await listProjectCourses(project.id);
      nextCourses = me.isLabAdmin && allCourses.length > 0 && mergedCourses.size >= allCourses.length ? null : [...mergedCourses];
    }
    coursePatch = { course_ids: nextCourses };
  }

  let schedulePatch: { starts_at?: string; ends_at?: string; turn_minutes?: number | null; gap_minutes?: number } = {};
  let timeLockedMidEdit = activeCount > 0 && Boolean(d.day);
  if (activeCount === 0 && d.day && d.start && d.end) {
    const starts = berlinInstant(d.day, d.start, project.timezone);
    const ends = berlinInstant(d.day, d.end, project.timezone);
    if (ends <= starts) go(`${base}/admin/sessions`, "error", "session_times");
    const retentionErr = validateSessionAgainstRetention({
      retentionMode: project.retention_mode,
      deleteAfter: project.delete_after,
      day: d.day,
      repeatEnabled: false,
      endsType: "never",
      endsOn: null,
    });
    if (retentionErr) go(`${base}/admin/sessions`, "error", retentionErr);
    const minutes = d.turn_minutes ? Number(d.turn_minutes) : null;
    const turnMinutes = minutes && minutes >= 15 && minutes <= 240 ? minutes : null;
    const parsedGap = d.gap_minutes !== undefined ? Number(d.gap_minutes) : 0;
    const gapMinutes = Number.isInteger(parsedGap) && parsedGap >= 0 && parsedGap <= 120 ? parsedGap : 0;
    schedulePatch = { starts_at: starts, ends_at: ends, turn_minutes: turnMinutes, gap_minutes: gapMinutes };
  }

  const metaPatch = {
    title: d.title.trim() || null,
    ...(d.kind !== undefined ? { kind: sessionKindLabel(d.kind).slice(0, 40) } : {}),
    room: newRoom,
    max_people: peopleLimit(d.max_people),
    contact: d.contact.trim() || null,
    note: d.note.trim() || null,
    ...hardwarePatch,
    ...coursePatch,
  };

  let { error } = await supabase
    .from("sessions")
    .update({ ...metaPatch, ...schedulePatch })
    .eq("id", d.sessionId)
    .eq("project_id", project.id);

  // Part 1 atomic race guard: if a booking arrived between our pre-check and UPDATE, the Postgres trigger
  // raises `session_has_bookings`. Retry with metadata/hardware/course updates only so the admin's edits still save!
  if (error && ruleCode(error) === "session_has_bookings" && Object.keys(schedulePatch).length > 0) {
    timeLockedMidEdit = true;
    const retry = await supabase
      .from("sessions")
      .update(metaPatch)
      .eq("id", d.sessionId)
      .eq("project_id", project.id);
    error = retry.error;
  }

  if (!error) {
    if (d.hardware_quotas !== undefined) {
      const [{ data: projectGroups }, courses] = await Promise.all([
        supabase.from("lab_groups").select("id").eq("project_id", project.id),
        listProjectCourses(project.id),
      ]);
      const quotas = parseHardwareQuotasField(
        d.hardware_quotas,
        new Set((projectGroups ?? []).map((g) => g.id)),
        new Set(courses.map((c) => c.id)),
      );
      await syncSessionHardwareQuotas(supabase, project.id, d.sessionId, quotas);
    }
    invalidateScheduleCache(project.id);
    if (oldRoom !== newRoom) {
      await notifySessionRoomChanged(d.sessionId, oldRoom);
    }
  }
  go(`${base}/admin/sessions`, error ? "error" : "ok", error ? ruleCode(error) : timeLockedMidEdit ? "saved_time_locked" : "saved");
}

/**
 * Update a recurring series's schedule (times, turns, break, repeat pattern, end rule) and metadata,
 * optionally propagating safely to upcoming non-cancelled sessions:
 * - Unbooked upcoming sessions sync times/turns/metadata and drop dates no longer in the rule.
 * - Sessions with active bookings are NEVER cancelled or rescheduled (only metadata updates,
 *   booked hardware stays preserved, and out-of-rule dates are detached into standalone sessions).
 */
export async function updateSeriesFuture(f: FormData) {
  const { base, project, me } = await adminContext();
  const parsed = z
    .object({
      seriesId: uuid,
      title: z.string().max(80).default(""),
      kind: z.string().max(40).default(""),
      start: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      end: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      turn_minutes: z.string().optional(),
      gap_minutes: z.coerce.number().int().min(0).max(120).optional(),
      freq: z.enum(["daily", "weekly", "monthly", "yearly"]).optional(),
      interval: z.coerce.number().int().min(1).max(52).optional(),
      weekdays: z.string().optional(),
      monthly_mode: z.enum(["day_of_month", "nth_weekday"]).optional(),
      ends_type: z.enum(["never", "until", "count"]).optional(),
      ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional(),
      ends_count: z.string().optional(),
      room: z.string().max(80).default(""),
      max_people: z.string().default(""),
      contact: z.string().max(160).default(""),
      note: z.string().max(500).default(""),
      apply_future: z.enum(["yes", "no"]).default("yes"),
      hardware_mode: z.enum(["all", "custom"]).default("all"),
      included_group_ids: z.string().default(""),
      course_scope: z.string().optional(),
      course_ids: z.string().optional(),
      hardware_quotas: z.string().optional(),
    })
    .safeParse(Object.fromEntries(f));
  if (!parsed.success) go(`${base}/admin/sessions`, "error", "unknown");
  const d = parsed.data!;

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("session_series")
    .select("*")
    .eq("id", d.seriesId)
    .eq("project_id", project.id)
    .maybeSingle();
  if (!existing) go(`${base}/admin/sessions`, "error", "unknown");
  const cur = existing!;

  const title = d.title.trim() || null;
  const kind = sessionKindLabel(d.kind).slice(0, 40);
  const newRoom = d.room.trim() || null;
  const maxPeople = peopleLimit(d.max_people);
  const contact = d.contact.trim() || null;
  const note = d.note.trim() || null;

  const nextStart = d.start ?? cur.start_time.slice(0, 5);
  const nextEnd = d.end ?? cur.end_time.slice(0, 5);
  if (nextEnd <= nextStart) go(`${base}/admin/sessions`, "error", "session_times");

  const nextTurnMinutes =
    d.turn_minutes !== undefined
      ? (() => {
          const n = d.turn_minutes ? Number(d.turn_minutes) : null;
          return n && n >= 15 && n <= 240 ? n : null;
        })()
      : cur.turn_minutes;
  const nextGapMinutes = d.gap_minutes !== undefined ? d.gap_minutes : cur.gap_minutes;

  const nextFreq: RecurrenceFreq = d.freq ?? (cur.freq as RecurrenceFreq);
  const nextInterval = d.interval ?? cur.interval_n;
  const parsedWeekdays = (d.weekdays ?? "")
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
  const nextWeekdays =
    nextFreq === "weekly"
      ? d.weekdays !== undefined
        ? parsedWeekdays.length > 0
          ? [...new Set(parsedWeekdays)].sort((a, b) => a - b)
          : [isoWeekday(cur.start_date)]
        : cur.weekdays
      : null;
  const nextMonthlyMode: MonthlyMode =
    nextFreq === "monthly" ? (d.monthly_mode ?? (cur.monthly_mode as MonthlyMode)) : "day_of_month";
  const nextEndsType: EndsType = d.ends_type ?? (cur.ends_type as EndsType);
  let nextEndsOn: string | null = cur.ends_on;
  let nextEndsCount: number | null = cur.ends_count;
  if (nextEndsType === "until") {
    const rawEndsOn = d.ends_on !== undefined ? d.ends_on : (cur.ends_on ?? "");
    if (!rawEndsOn || rawEndsOn < cur.start_date) go(`${base}/admin/sessions`, "error", "recurrence_end_before_start");
    nextEndsOn = rawEndsOn;
    nextEndsCount = null;
  } else if (nextEndsType === "count") {
    const n = d.ends_count !== undefined ? Number(d.ends_count) : Number(cur.ends_count ?? 10);
    if (!Number.isInteger(n) || n < 1 || n > 200) go(`${base}/admin/sessions`, "error", "unknown");
    nextEndsCount = n;
    nextEndsOn = null;
  } else {
    nextEndsOn = null;
    nextEndsCount = null;
  }

  const retentionErr = validateSessionAgainstRetention({
    retentionMode: project.retention_mode,
    deleteAfter: project.delete_after,
    day: cur.start_date,
    repeatEnabled: true,
    endsType: nextEndsType,
    endsOn: nextEndsOn,
  });
  if (retentionErr) go(`${base}/admin/sessions`, "error", retentionErr);

  const hwRes = await resolveIncludedGroupIds(supabase, project.id, d.hardware_mode, d.included_group_ids);
  if (!hwRes.ok) return go(`${base}/admin/sessions`, "error", hwRes.error);
  const includedGroupIds = hwRes.value;

  let nextCourseIds: string[] | null = cur.course_ids;
  if (d.course_scope !== undefined) {
    const courseRes = await resolveCourseIdsScope(project.id, me, d.course_scope, d.course_ids);
    if (!courseRes.ok) return go(`${base}/admin/sessions`, "error", courseRes.error);
    nextCourseIds = courseRes.value;
  }

  let parsedQuotas: HardwareQuotaInput[] | null = null;
  if (d.hardware_quotas !== undefined) {
    const [{ data: projectGroups }, courses] = await Promise.all([
      supabase.from("lab_groups").select("id").eq("project_id", project.id),
      listProjectCourses(project.id),
    ]);
    parsedQuotas = parseHardwareQuotasField(
      d.hardware_quotas,
      new Set((projectGroups ?? []).map((g) => g.id)),
      new Set(courses.map((c) => c.id)),
    );
  }

  const patternChanged =
    nextFreq !== cur.freq ||
    nextInterval !== cur.interval_n ||
    JSON.stringify(nextWeekdays ?? []) !== JSON.stringify(cur.weekdays ?? []) ||
    nextMonthlyMode !== cur.monthly_mode ||
    nextEndsType !== cur.ends_type ||
    nextEndsOn !== cur.ends_on ||
    nextEndsCount !== cur.ends_count;

  const { error } = await supabase
    .from("session_series")
    .update({
      title,
      kind,
      start_time: nextStart,
      end_time: nextEnd,
      turn_minutes: nextTurnMinutes,
      gap_minutes: nextGapMinutes,
      freq: nextFreq,
      interval_n: nextInterval,
      weekdays: nextWeekdays,
      monthly_mode: nextMonthlyMode,
      ends_type: nextEndsType,
      ends_on: nextEndsOn,
      ends_count: nextEndsCount,
      room: newRoom,
      max_people: maxPeople,
      contact,
      note,
      included_group_ids: includedGroupIds,
      course_ids: nextCourseIds,
    })
    .eq("id", d.seriesId)
    .eq("project_id", project.id);
  if (error) go(`${base}/admin/sessions`, "error", ruleCode(error));

  if (parsedQuotas !== null) {
    await syncSeriesHardwareQuotas(supabase, project.id, d.seriesId, parsedQuotas);
  }

  if (me.isLabAdmin) await rememberSessionType(project, kind);

  let keptBookedSchedule = false;
  if (d.apply_future === "yes") {
    const nowIso = new Date().toISOString();
    const today = berlinDay(new Date(), project.timezone);
    const [{ data: futureSessions }, { count: totalGroups }, holidays] = await Promise.all([
      supabase
        .from("sessions")
        .select("id, room, starts_at, series_occurrence_date")
        .eq("series_id", d.seriesId)
        .eq("project_id", project.id)
        .eq("cancelled", false)
        .gt("ends_at", nowIso),
      supabase.from("lab_groups").select("id", { count: "exact", head: true }).eq("project_id", project.id),
      getProjectHolidayRanges(project.id),
    ]);

    const targets = futureSessions ?? [];
    const targetIds = targets.map((s) => s.id);
    const bookedGroupsBySession = new Map<string, Set<string>>();
    const bookedCoursesBySession = new Map<string, Set<string>>();
    if (targetIds.length > 0) {
      const { data: activeRows } = await supabase
        .from("bookings")
        .select("course_id, turns!inner(session_id, kits!inner(lab_group_id))")
        .eq("project_id", project.id)
        .eq("status", "active")
        .in("turns.session_id", targetIds);
      for (const row of activeRows ?? []) {
        const turn = row.turns as unknown as { session_id?: string; kits?: { lab_group_id?: string } } | null;
        if (!turn?.session_id) continue;
        const set = bookedGroupsBySession.get(turn.session_id) ?? new Set<string>();
        if (turn.kits?.lab_group_id) set.add(turn.kits.lab_group_id);
        bookedGroupsBySession.set(turn.session_id, set);
        if (row.course_id) {
          const cset = bookedCoursesBySession.get(turn.session_id) ?? new Set<string>();
          cset.add(row.course_id);
          bookedCoursesBySession.set(turn.session_id, cset);
        }
      }
    }

    const validFutureDates = patternChanged
      ? new Set(
          generateOccurrences(
            {
              freq: nextFreq,
              interval: nextInterval,
              weekdays: nextWeekdays,
              monthlyMode: nextMonthlyMode,
              startDate: cur.start_date,
              endsType: nextEndsType,
              endsOn: nextEndsOn,
              endsCount: nextEndsCount,
            },
            {
              afterDate: null,
              minDate: today,
              maxDate: addDays(today, 365),
              maxCount: 250,
              alreadyGenerated: 0,
              excludedRanges: holidays,
            },
          ),
        )
      : null;

    const timingChanged =
      nextStart !== cur.start_time.slice(0, 5) ||
      nextEnd !== cur.end_time.slice(0, 5) ||
      nextTurnMinutes !== cur.turn_minutes ||
      nextGapMinutes !== cur.gap_minutes;

    const allCourses = await listProjectCourses(project.id);

    for (const s of targets) {
      const occDay = s.series_occurrence_date ?? berlinDay(new Date(s.starts_at), project.timezone);
      const bookedSet = bookedGroupsBySession.get(s.id);
      const bookedCourseSet = bookedCoursesBySession.get(s.id);
      const hasBookings = Boolean(bookedSet && bookedSet.size > 0);
      const stillInRule = !validFutureDates || validFutureDates.has(occDay);

      if (!hasBookings && !stillInRule) {
        await supabase.from("sessions").delete().eq("id", s.id).eq("project_id", project.id);
        continue;
      }

      let nextIncluded = includedGroupIds;
      if (hasBookings && nextIncluded && bookedSet) {
        const merged = new Set(nextIncluded);
        for (const gid of bookedSet) merged.add(gid);
        nextIncluded = totalGroups && merged.size >= totalGroups ? null : [...merged];
      }

      let sessCourses = nextCourseIds;
      if (hasBookings && sessCourses && bookedCourseSet) {
        const merged = new Set(sessCourses);
        for (const cid of bookedCourseSet) merged.add(cid);
        sessCourses = me.isLabAdmin && allCourses.length > 0 && merged.size >= allCourses.length ? null : [...merged];
      }

      const basePatch = {
        title,
        kind,
        room: newRoom,
        max_people: maxPeople,
        contact,
        note,
        included_group_ids: nextIncluded,
        course_ids: sessCourses,
        ...(hasBookings && !stillInRule ? { series_id: null } : {}),
      };

      const fullPatch = hasBookings
        ? basePatch
        : {
            ...basePatch,
            starts_at: berlinInstant(occDay, nextStart, project.timezone),
            ends_at: berlinInstant(occDay, nextEnd, project.timezone),
            turn_minutes: nextTurnMinutes,
            gap_minutes: nextGapMinutes,
          };

      if (hasBookings && (timingChanged || !stillInRule)) keptBookedSchedule = true;

      let { error: sessErr } = await supabase
        .from("sessions")
        .update(fullPatch)
        .eq("id", s.id)
        .eq("project_id", project.id);

      // Part 1 atomic race guard: if a booking arrived mid-loop, retry metadata-only update cleanly.
      if (sessErr && ruleCode(sessErr) === "session_has_bookings" && !hasBookings) {
        keptBookedSchedule = true;
        const retry = await supabase
          .from("sessions")
          .update({ ...basePatch, ...(!stillInRule ? { series_id: null } : {}) })
          .eq("id", s.id)
          .eq("project_id", project.id);
        sessErr = retry.error;
      }
      if (sessErr) go(`${base}/admin/sessions`, "error", ruleCode(sessErr));

      if (parsedQuotas !== null) {
        await syncSessionHardwareQuotas(supabase, project.id, s.id, parsedQuotas);
      }

      const oldRoom = s.room?.trim() || null;
      if (oldRoom !== newRoom) {
        await notifySessionRoomChanged(s.id, oldRoom);
      }
    }

    if (patternChanged) {
      await materializeSeries(d.seriesId, { resyncFromToday: true });
    }
    invalidateScheduleCache(project.id, { includeDirectory: true });
  } else if (patternChanged) {
    await materializeSeries(d.seriesId, { resyncFromToday: true });
    invalidateScheduleCache(project.id, { includeDirectory: true });
  }

  go(`${base}/admin/sessions`, "ok", keptBookedSchedule ? "series_updated_booked_kept" : "series_updated");
}

/** Pause or resume automatic rolling generation for a recurring series. */
export async function setSeriesActive(f: FormData) {
  const { base, project } = await adminContext();
  const id = uuid.safeParse(f.get("seriesId"));
  if (!id.success) go(`${base}/admin/sessions`, "error", "unknown");
  const active = f.get("active") === "yes";
  const supabase = await createClient();
  const { error } = await supabase
    .from("session_series")
    .update({ active })
    .eq("id", id.data!)
    .eq("project_id", project.id);
  if (error) go(`${base}/admin/sessions`, "error", "unknown");
  if (active) {
    const added = await materializeSeries(id.data!);
    if (added > 0) invalidateScheduleCache(project.id, { includeDirectory: true });
  }
  go(`${base}/admin/sessions`, "ok", active ? "series_resumed" : "series_paused");
}

/** Stop a recurring series, optionally deleting its upcoming occurrences (notifying booked students first). */
export async function deleteSeries(f: FormData) {
  const { base, project } = await adminContext();
  const id = uuid.safeParse(f.get("seriesId"));
  if (!id.success) go(`${base}/admin/sessions`, "error", "unknown");
  const deleteFuture = f.get("delete_future") === "yes";
  const staffMessage = String(f.get("staffMessage") ?? "").trim().slice(0, 400) || null;
  const supabase = await createClient();

  let delivery: { attempted: number; sent: number; failed: number } | null = null;
  if (deleteFuture) {
    const nowIso = new Date().toISOString();
    const { data: futureSessions } = await supabase
      .from("sessions")
      .select("id")
      .eq("series_id", id.data!)
      .eq("project_id", project.id)
      .gt("ends_at", nowIso);
    const futureIds = (futureSessions ?? []).map((s) => s.id);
    if (futureIds.length > 0) {
      const { data: activeBookings } = await supabase
        .from("bookings")
        .select("id, turns!inner(session_id, ends_at)")
        .eq("project_id", project.id)
        .eq("status", "active")
        .gt("turns.ends_at", nowIso)
        .in("turns.session_id", futureIds);
      const affectedIds = (activeBookings ?? []).map((b) => b.id);
      if (affectedIds.length > 0) {
        delivery = await notifyStaffCancellationDetailed(affectedIds, "session_deleted", staffMessage);
      }
      await supabase.from("sessions").delete().in("id", futureIds).eq("project_id", project.id);
    }
  }

  const { error } = await supabase.from("session_series").delete().eq("id", id.data!).eq("project_id", project.id);
  if (deleteFuture) invalidateScheduleCache(project.id, { includeDirectory: true });
  if (error) go(`${base}/admin/sessions`, "error", ruleCode(error));
  if (delivery && delivery.attempted > 0) {
    go(`${base}/admin/sessions`, "ok", delivery.failed === 0 ? "series_stopped_emailed" : "series_stopped_email_failed");
  }
  go(`${base}/admin/sessions`, "ok", "series_stopped");
}

/** Add a lab-wide holiday or multi-day closure range; optionally drops unbooked recurring sessions in that range. */
export async function addHoliday(f: FormData) {
  const { base, project } = await labAdminContext();
  const parsed = z
    .object({
      label: z.string().trim().min(1).max(80),
      start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
      remove_unbooked: z.enum(["yes", "no"]).default("yes"),
    })
    .safeParse(Object.fromEntries(f));
  if (!parsed.success) go(`${base}/admin/sessions`, "error", "unknown");
  const d = parsed.data!;
  const endDate = d.end_date || d.start_date;
  if (endDate < d.start_date) go(`${base}/admin/sessions`, "error", "holiday_range_invalid");

  const supabase = await createClient();
  const { error } = await supabase.from("project_holidays").insert({
    project_id: project.id,
    label: d.label,
    start_date: d.start_date,
    end_date: endDate,
  });
  if (error) go(`${base}/admin/sessions`, "error", "unknown");

  let keptBooked = false;
  if (d.remove_unbooked === "yes") {
    const nowIso = new Date().toISOString();
    const { data: recurringUpcoming } = await supabase
      .from("sessions")
      .select("id, starts_at, series_occurrence_date")
      .eq("project_id", project.id)
      .not("series_id", "is", null)
      .eq("cancelled", false)
      .gt("ends_at", nowIso);

    const matching = (recurringUpcoming ?? []).filter((s) => {
      const occDay = s.series_occurrence_date ?? berlinDay(new Date(s.starts_at), project.timezone);
      return occDay >= d.start_date && occDay <= endDate;
    });

    if (matching.length > 0) {
      const matchIds = matching.map((s) => s.id);
      const { data: activeBookings } = await supabase
        .from("bookings")
        .select("turns!inner(session_id)")
        .eq("project_id", project.id)
        .eq("status", "active")
        .in("turns.session_id", matchIds);

      const bookedIds = new Set(
        (activeBookings ?? [])
          .map((row) => (row.turns as unknown as { session_id?: string } | null)?.session_id)
          .filter((x): x is string => Boolean(x)),
      );
      const toDelete = matchIds.filter((id) => !bookedIds.has(id));
      if (bookedIds.size > 0) keptBooked = true;
      if (toDelete.length > 0) {
        await supabase.from("sessions").delete().in("id", toDelete).eq("project_id", project.id);
        await topUpProjectSeries(project.id);
        invalidateScheduleCache(project.id, { includeDirectory: true });
      }
    }
  }

  go(`${base}/admin/sessions`, "ok", keptBooked ? "holiday_added_booked_kept" : "holiday_added");
}

/** Remove a lab-wide holiday range. Never resurrects manually deleted sessions. */
export async function deleteHoliday(f: FormData) {
  const { base, project } = await labAdminContext();
  const id = uuid.safeParse(f.get("holidayId"));
  if (!id.success) go(`${base}/admin/sessions`, "error", "unknown");
  const supabase = await createClient();
  const { error } = await supabase
    .from("project_holidays")
    .delete()
    .eq("id", id.data!)
    .eq("project_id", project.id);
  if (error) go(`${base}/admin/sessions`, "error", "unknown");
  go(`${base}/admin/sessions`, "ok", "holiday_removed");
}

export async function setSessionCancelled(f: FormData) {
  const { base, project } = await adminContext();
  const id = uuid.safeParse(f.get("sessionId"));
  if (!id.success) go(`${base}/admin/sessions`, "error", "unknown");
  const cancelled = f.get("cancelled") === "yes";
  const staffMessage = String(f.get("staffMessage") ?? "").trim().slice(0, 400) || null;
  if (!(await inProject("sessions", id.data!, project.id))) go(`${base}/admin/sessions`, "error", "unknown");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_session_cancelled", { p_session_id: id.data!, p_cancelled: cancelled });
  if (error) go(`${base}/admin/sessions`, "error", ruleCode(error));
  invalidateScheduleCache(project.id, { includeDirectory: true });
  if (cancelled && data?.length) {
    const delivery = await notifyStaffCancellationDetailed(
      data.map((r) => r.booking_id),
      "session_cancelled",
      staffMessage,
    );
    if (delivery.attempted > 0) {
      go(`${base}/admin/sessions`, "ok", delivery.failed === 0 ? "session_cancelled_emailed" : "session_cancelled_email_failed");
    }
  }
  go(`${base}/admin/sessions`, "ok", "saved");
}

export async function deleteSession(f: FormData) {
  const { base, project } = await adminContext();
  const id = uuid.safeParse(f.get("sessionId"));
  if (!id.success) go(`${base}/admin/sessions`, "error", "unknown");
  const staffMessage = String(f.get("staffMessage") ?? "").trim().slice(0, 400) || null;
  const supabase = await createClient();
  const { data: active } = await supabase
    .from("bookings")
    .select("id, turns!inner(session_id, ends_at)")
    .eq("project_id", project.id)
    .eq("turns.session_id", id.data!)
    .eq("status", "active")
    .gt("turns.ends_at", new Date().toISOString());
  const affectedIds = (active ?? []).map((b) => b.id);
  let delivery: { attempted: number; sent: number; failed: number } | null = null;
  if (affectedIds.length) {
    delivery = await notifyStaffCancellationDetailed(affectedIds, "session_deleted", staffMessage);
  }
  const { error } = await supabase.from("sessions").delete().eq("id", id.data!).eq("project_id", project.id);
  if (!error) invalidateScheduleCache(project.id, { includeDirectory: true });
  if (error) go(`${base}/admin/sessions`, "error", ruleCode(error));
  if (delivery && delivery.attempted > 0) {
    go(`${base}/admin/sessions`, "ok", delivery.failed === 0 ? "session_deleted_emailed" : "session_deleted_email_failed");
  }
  go(`${base}/admin/sessions`, "ok", "saved");
}

export async function regenerateTurns() {
  const { base, project } = await labAdminContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("regenerate_turns", { p_project_id: project.id });
  if (!error) invalidateScheduleCache(project.id);
  go(`${base}/admin/sessions`, error ? "error" : "ok", error ? ruleCode(error) : "saved");
}

// ---------------------------------------------------------------- bookings
export async function adminCancelBooking(f: FormData) {
  const { base, project } = await adminContext();
  const id = uuid.safeParse(f.get("bookingId"));
  const ret = returnPath(f, `${base}/admin/bookings`);
  if (!id.success || !(await inProject("bookings", id.data!, project.id))) go(ret, "error", "booking_not_found");
  const staffMessage = String(f.get("staffMessage") ?? "").trim().slice(0, 400) || null;
  const supabase = await createClient();
  const { data: bkRow } = await supabase
    .from("bookings")
    .select("turns!inner(ends_at)")
    .eq("id", id.data!)
    .eq("project_id", project.id)
    .maybeSingle();
  const turnEndsAt = (bkRow?.turns as unknown as { ends_at?: string } | null)?.ends_at ?? null;
  const isPast = Boolean(turnEndsAt && new Date(turnEndsAt) <= new Date());

  const { data, error } = await supabase.rpc("cancel_booking", { p_booking_id: id.data! });
  if (error) go(ret, "error", ruleCode(error));
  invalidateScheduleCache(project.id);
  if (isPast) go(ret, "ok", "cancelled_past");

  const delivery = await notifyStaffCancellationDetailed([id.data!], "admin_cancelled", staffMessage);
  if (data?.[0]) await notifyWaitlistForBooking(id.data!);
  if (delivery.attempted === 0) go(ret, "ok", "cancelled_no_email");
  if (delivery.failed === 0) go(ret, "ok", delivery.sent > 1 ? "cancelled_emailed_team" : "cancelled_emailed");
  if (delivery.sent > 0) go(ret, "error", "cancelled_email_partial");
  go(ret, "error", "cancelled_email_failed");
}

export async function adminMoveBooking(f: FormData) {
  const { base, project } = await adminContext();
  const bookingId = uuid.safeParse(f.get("bookingId"));
  const targetTurnId = uuid.safeParse(f.get("targetTurnId"));
  const ret = returnPath(f, `${base}/admin/bookings`);
  if (!bookingId.success || !targetTurnId.success) go(ret, "error", "unknown");
  if (!(await inProject("bookings", bookingId.data!, project.id))) go(ret, "error", "booking_not_found");
  const staffMessage = String(f.get("staffMessage") ?? "").trim().slice(0, 400) || null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_move_booking", {
    p_booking_id: bookingId.data!,
    p_target_turn_id: targetTurnId.data!,
  });
  if (error) go(ret, "error", ruleCode(error));
  invalidateScheduleCache(project.id);
  const row = data?.[0];
  const delivery = await notifyBookingMovedByStaff(bookingId.data!, row?.old_letter ?? null, staffMessage);
  if (delivery.attempted === 0) go(ret, "ok", "admin_moved_no_email");
  if (delivery.failed === 0) go(ret, "ok", delivery.sent > 1 ? "admin_moved_emailed_team" : "admin_moved_emailed");
  if (delivery.sent > 0) go(ret, "error", "admin_moved_email_partial");
  go(ret, "error", "admin_moved_email_failed");
}

export async function adminReserve(f: FormData) {
  const { base, project, effective, courseId, me } = await adminContext();
  const parsed = z
    .object({
      sessionId: uuid,
      startsAt: z.string().min(1),
      hardwareId: uuid,
      seats: z.coerce.number().int().min(1).max(50),
      email: z.string().max(254).default(""),
      courseId: uuid.optional().or(z.literal("")),
    })
    .safeParse(Object.fromEntries(f));
  const ret = returnPath(f, `${base}/admin/bookings`);
  if (!parsed.success) go(ret, "error", "unknown");
  const d = parsed.data!;
  const rawEmail = d.email.trim();
  const notifyEmail = rawEmail ? normaliseEmail(rawEmail) : null;
  if (notifyEmail && !isValidEmail(notifyEmail)) go(ret, "error", "invalid_email");

  const courses = await listProjectCourses(project.id);
  let targetCourseId: string | null = d.courseId || courseId || null;
  if (!targetCourseId && courses.length > 0 && !me.isLabAdmin && me.staffCourseIds?.length === 1) {
    targetCourseId = me.staffCourseIds[0];
  }
  if (!me.isLabAdmin && !canManageCourse(me, targetCourseId)) go(ret, "error", "admin_only");

  const supabase = await createClient();
  const [{ data: session }, { data: turnsData }, { data: overrideRow }] = await Promise.all([
    supabase.from("sessions").select("room, course_ids").eq("id", d.sessionId).eq("project_id", project.id).single(),
    supabase
      .from("turns")
      .select("id, starts_at, ends_at, letter, kit_id, kit:kits!inner(label, available, lab_group_id, lab_group:lab_groups(name, note, seats_per_turn)), bookings(seats, status, open_to_join, kind, course_id)")
      .eq("project_id", project.id)
      .eq("session_id", d.sessionId)
      .eq("kits.lab_group_id", d.hardwareId)
      .eq("kits.available", true)
      .gt("ends_at", new Date().toISOString())
      .order("starts_at"),
    targetCourseId
      ? supabase
          .from("lab_group_course_settings")
          .select("seats_per_turn")
          .eq("lab_group_id", d.hardwareId)
          .eq("course_id", targetCourseId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  if (!targetCourseId && courses.length > 0) {
    if (session?.course_ids && session.course_ids.length === 1) {
      targetCourseId = session.course_ids[0];
    } else if (courses.length === 1) {
      targetCourseId = courses[0].id;
    }
  }

  type Candidate = {
    id: string;
    starts_at: string;
    ends_at: string;
    letter: string | null;
    kit_id: string;
    kit: { label: string; lab_group: { name: string; note: string | null; seats_per_turn: number } | null };
    bookings: { seats: number; status: string; open_to_join: boolean; kind: string; course_id: string | null }[];
  };
  const candidates = ((turnsData ?? []) as unknown as Candidate[]).filter(
    (t) => d.startsAt === "any" || Date.parse(t.starts_at) === Date.parse(d.startsAt),
  );

  // Prefer an empty unit first; otherwise join an open same-course group with enough free seats.
  const ranked = candidates
    .map((t) => {
      const active = t.bookings.filter((b) => b.status === "active");
      const taken = active.reduce((n, b) => n + b.seats, 0);
      const closed = active.some((b) => !b.open_to_join && b.kind !== "solo");
      const otherCourse = Boolean(
        targetCourseId && active.some((b) => b.course_id && b.course_id !== targetCourseId),
      );
      const maxSeats = overrideRow?.seats_per_turn ?? (t.kit.lab_group?.seats_per_turn ?? 0);
      return { t, taken, closed, otherCourse, maxSeats };
    })
    .filter((x) => !x.closed && !x.otherCourse && x.taken + d.seats <= x.maxSeats)
    .sort((a, b) => a.t.starts_at.localeCompare(b.t.starts_at) || (a.taken === 0 ? 0 : 1) - (b.taken === 0 ? 0 : 1));

  // Try candidates in priority order so if one physical kit is busy in an overlapping session, we fall through cleanly.
  let picked: Candidate | null = null;
  let lastErr: { message?: string } | null = null;
  for (const cand of ranked) {
    const { error } = await supabase.rpc("admin_reserve", {
      p_turn_id: cand.t.id,
      p_lab_id: null as unknown as string,
      p_seats: d.seats,
      p_open: true,
      p_note: "",
      ...(targetCourseId ? { p_course_id: targetCourseId } : {}),
    });
    if (!error) {
      picked = cand.t;
      break;
    }
    lastErr = error;
    const code = ruleCode(error);
    if (code !== "hardware_unavailable" && code !== "group_other_course" && code !== "slot_full") {
      go(ret, "error", code);
    }
  }
  if (!picked) go(ret, "error", lastErr ? ruleCode(lastErr) : "hardware_unavailable");

  const added = await topUpSeriesForSession(d.sessionId);
  invalidateScheduleCache(project.id, { includeDirectory: added > 0 });

  let emailed = false;
  if (notifyEmail) {
    const matchedCourse = targetCourseId ? courses.find((c) => c.id === targetCourseId) ?? null : null;
    const mailBase = matchedCourse ? projectHref(matchedCourse.slug) : base;
    const mailShort = matchedCourse ? (matchedCourse.code || matchedCourse.name) : projectShortName(effective);
    const mailLabel = matchedCourse ? (matchedCourse.code ? `${matchedCourse.code} · ${matchedCourse.name}` : matchedCourse.name) : projectLabel(effective);
    const mailReplyTo = matchedCourse?.coordinator_email || effective.coordinator_email;
    const { data: updated } = await supabase.from("turns").select("letter").eq("id", picked!.id).single();
    const hwName = splitGroupName(picked!.kit.lab_group?.name ?? "Lab").name;
    emailed = await sendEmail(
      tpl.withProject(
        tpl.bookingConfirmation(
          notifyEmail,
          {
            lab: (updated?.letter ? `Group ${updated.letter} · ` : "") + hwName,
            kit: picked!.kit.label,
            day: formatDay(picked!.starts_at, project.timezone),
            time: formatRange(picked!.starts_at, picked!.ends_at, project.timezone),
            room: session?.room ?? null,
            note: picked!.kit.lab_group?.note ?? null,
          },
          `${env.siteUrl()}${mailBase}/me`,
        ),
        mailShort,
        mailLabel,
        mailReplyTo,
      ),
    );
  }
  go(ret, "ok", emailed ? "reserved_emailed" : "reserved");
}

// ---------------------------------------------------------------- admins
export async function addAdmin(f: FormData) {
  const { base, project, me } = await labAdminContext();
  const email = normaliseEmail(String(f.get("email") ?? ""));
  if (!isValidEmail(email)) go(`${base}/admin/staff`, "error", "invalid_email");
  const rawCourseId = String(f.get("course_id") ?? "").trim();
  let staffCourseId: string | null = null;
  if (rawCourseId) {
    const parsed = uuid.safeParse(rawCourseId);
    if (!parsed.success) go(`${base}/admin/staff`, "error", "course_not_found");
    staffCourseId = parsed.data!;
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from("project_staff")
    .insert({
      project_id: project.id,
      course_id: staffCourseId,
      email,
      added_by: me.email,
      title: staffText(f, "title", 60),
      room: staffText(f, "room", 80),
    });
  if (!error) invalidateUserRoles(email);
  if (!error && email !== normaliseEmail(me.email ?? "")) {
    const courses = staffCourseId ? await listProjectCourses(project.id) : [];
    const course = staffCourseId ? courses.find((c) => c.id === staffCourseId) ?? null : null;
    const labTitle = course ? `${course.name} (${project.course_name})` : (projectLabel(project) || project.course_name);
    const adminHref = course ? `${env.siteUrl()}${projectHref(course.slug)}/admin` : `${env.siteUrl()}${base}/admin`;
    await sendEmail(
      tpl.withProject(
        tpl.staffAdded(email, labTitle, me.email || null, adminHref),
        course?.code || projectShortName(project),
        labTitle,
        course?.coordinator_email || project.coordinator_email,
      ),
    );
  }
  go(`${base}/admin/staff`, error ? "error" : "ok", error ? "unknown" : "saved");
}

/** Optional short staff field: trimmed, capped, empty → null. */
function staffText(f: FormData, key: string, max: number): string | null {
  const v = String(f.get(key) ?? "").trim().slice(0, max);
  return v === "" ? null : v;
}

/** Title and room of one staff member; any lab admin may set them. */
export async function updateStaffProfile(f: FormData) {
  const { base, project } = await labAdminContext();
  const staffId = uuid.safeParse(f.get("staff_id"));
  const email = normaliseEmail(String(f.get("email") ?? ""));
  if (!staffId.success && !isValidEmail(email)) go(`${base}/admin/staff`, "error", "invalid_email");
  const supabase = await createClient();
  let q = supabase
    .from("project_staff")
    .update({ title: staffText(f, "title", 60), room: staffText(f, "room", 80) })
    .eq("project_id", project.id);
  q = staffId.success ? q.eq("id", staffId.data!) : q.eq("email", email);
  const { error } = await q;
  if (error) go(`${base}/admin/staff`, "error", ruleCode(error));
  revalidatePath(projectHref(project.project_slug), "layout");
  go(`${base}/admin/staff`, "ok", "saved");
}

/** Make one of this lab's staff its coordinator (shown on Lab contact; emails to students reply to them). */
export async function setCoordinator(f: FormData) {
  const { base, project } = await labAdminContext();
  const email = normaliseEmail(String(f.get("email") ?? ""));
  const supabase = await createClient();
  const { count } = await supabase
    .from("project_staff")
    .select("email", { count: "exact", head: true })
    .eq("project_id", project.id)
    .eq("email", email);
  if (!count) go(`${base}/admin/staff`, "error", "unknown");
  const { error } = await supabase.from("projects").update({ coordinator_email: email }).eq("id", project.id);
  if (error) go(`${base}/admin/staff`, "error", ruleCode(error));
  await invalidateWorkspaceCache(project, [], false);
  revalidatePath(projectHref(project.project_slug), "layout");
  go(`${base}/admin/staff`, "ok", "saved");
}

/** Show or hide yourself on the public Contact page; only the person can do this (checked in Postgres). */
export async function setMyContactVisibility(f: FormData) {
  const { base, project, me } = await adminContext();
  const supabase = await createClient();
  const { error } = await supabase
    .from("project_staff")
    .update({ show_on_contact: f.get("show") === "yes" })
    .eq("project_id", project.id)
    .eq("email", normaliseEmail(me.email ?? ""));
  if (error) go(`${base}/admin/staff`, "error", ruleCode(error));
  revalidatePath(projectHref(project.project_slug), "layout");
  go(`${base}/admin/staff`, "ok", "saved");
}

export async function removeAdmin(f: FormData) {
  const { base, project, me } = await labAdminContext();
  const staffId = uuid.safeParse(f.get("staff_id"));
  const email = normaliseEmail(String(f.get("email") ?? ""));
  const supabase = await createClient();
  let del = supabase.from("project_staff").delete().eq("project_id", project.id);
  del = staffId.success ? del.eq("id", staffId.data!) : del.eq("email", email);
  const { error } = await del;
  if (error) go(`${base}/admin/staff`, "error", "last_admin");
  if (email) invalidateUserRoles(email);
  const removedSelf =
    email === normaliseEmail(me.email ?? "") &&
    !(me.isPlatformAdmin && hasActiveSupportAccess(project));
  go(removedSelf ? base : `${base}/admin/staff`, "ok", "saved");
}

// ---------------------------------------------------------------- lab teams
export async function saveTeamsSettings(f: FormData) {
  const { base, project } = await labAdminContext();
  const rawMode = String(f.get("teams_mode") ?? "off");
  const mode = rawMode === "required" || rawMode === "optional" ? rawMode : "off";
  const rawSize = Number(f.get("teams_max_size") ?? 4);
  const maxSize = Number.isInteger(rawSize) ? Math.max(2, Math.min(20, rawSize)) : 4;
  const lockOnBook = f.get("teams_lock_on_book") === "on";

  const supabase = await createClient();
  const { error } = await supabase
    .from("projects")
    .update({ teams_mode: mode, teams_max_size: maxSize, teams_lock_on_book: lockOnBook })
    .eq("id", project.id);
  if (error) go(`${base}/admin/teams`, "error", "unknown");

  // Keep team_unit hardware synced with Team settings so there is a single source of truth.
  if (mode !== "off") {
    await supabase
      .from("lab_groups")
      .update({ max_team_size: maxSize })
      .eq("project_id", project.id)
      .eq("booking_mode", "team_unit");
  }

  invalidateProjectCache({ id: project.id, slugs: [project.project_slug, ...project.previous_project_slugs], includeSchedule: mode !== "off" });
  revalidatePath(projectHref(project.project_slug), "layout");
  go(`${base}/admin/teams`, "ok", "saved");
}

function makeTeamJoinCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)]!;
  return out;
}

export async function adminCreateTeam(f: FormData) {
  const { base, project, courseId, me } = await adminContext();
  const rawName = String(f.get("name") ?? "").trim().slice(0, 60);
  const rawMembers = String(f.get("members") ?? "").trim();
  const access = String(f.get("membership_access") ?? "");
  const locked = access ? access === "locked" : f.get("locked") === "on";
  const openToJoin = access ? access === "open" : !locked && f.get("open_to_join") === "on";
  const resolved = resolveAllowlistCourseId(f, me, courseId);
  if (!resolved.ok) go(`${base}/admin/teams`, "error", "admin_only");
  const targetCourseId = resolved.courseId;

  const supabase = await createClient();
  let name = rawName;
  if (!name) {
    let q = supabase.from("project_teams").select("name").eq("project_id", project.id);
    if (targetCourseId) q = q.eq("course_id", targetCourseId);
    const { data: existing } = await q;
    let maxNum = 0;
    for (const row of existing ?? []) {
      const m = row.name.match(/^Team (\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    name = `Team ${maxNum + 1}`;
  }

  let teamId: string | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await supabase
      .from("project_teams")
      .insert({
        project_id: project.id,
        course_id: targetCourseId,
        name,
        join_code: makeTeamJoinCode(),
        locked,
        open_to_join: openToJoin,
        created_by: me.id,
      })
      .select("id")
      .single();
    if (!error && data) {
      teamId = data.id;
      break;
    }
    if (error?.code !== "23505") break;
  }
  if (!teamId) go(`${base}/admin/teams`, "error", "unknown");

  let skipped = 0;
  if (rawMembers) {
    const { valid, invalid } = extractEmails(rawMembers);
    skipped += invalid.length;
    for (const addr of valid) {
      const { error: memberErr } = await supabase.rpc("add_project_team_member", { p_team_id: teamId!, p_email: addr });
      if (memberErr) skipped += 1;
    }
  }
  revalidatePath(`${base}/admin/teams`);
  go(`${base}/admin/teams`, "ok", skipped > 0 ? "admin_team_created_some_skipped" : "admin_team_created");
}

export async function adminImportTeams(f: FormData) {
  const { base, project, courseId, me } = await adminContext();
  const raw = String(f.get("roster") ?? "");
  const lockImported = f.get("lock_imported") === "on";
  const resolved = resolveAllowlistCourseId(f, me, courseId);
  if (!resolved.ok) go(`${base}/admin/teams`, "error", "admin_only");
  const targetCourseId = resolved.courseId;
  const supabase = await createClient();

  let q = supabase.from("project_teams").select("name").eq("project_id", project.id);
  if (targetCourseId) q = q.eq("course_id", targetCourseId);
  const { data: existingTeams } = await q;
  let maxNum = 0;
  for (const row of existingTeams ?? []) {
    const m = row.name.match(/^Team (\d+)$/);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }

  const parsed = parseTeamRoster(raw, maxNum + 1);
  if (parsed.teams.length === 0) go(`${base}/admin/teams`, "error", "roster_empty");

  let skipped = parsed.duplicates.length + parsed.invalid.length;
  for (const t of parsed.teams) {
    let teamId: string | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await supabase
        .from("project_teams")
        .insert({
          project_id: project.id,
          course_id: targetCourseId,
          name: t.name,
          join_code: makeTeamJoinCode(),
          locked: lockImported,
          created_by: me.id,
        })
        .select("id")
        .single();
      if (!error && data) {
        teamId = data.id;
        break;
      }
      if (error?.code !== "23505") break;
    }
    if (!teamId) continue;
    for (const addr of t.emails) {
      const { error: memberErr } = await supabase.rpc("add_project_team_member", { p_team_id: teamId, p_email: addr });
      if (memberErr) skipped += 1;
    }
  }
  revalidatePath(`${base}/admin/teams`);
  go(`${base}/admin/teams`, "ok", skipped > 0 ? "teams_imported_some_skipped" : "teams_imported");
}

export async function adminAddTeamMember(f: FormData) {
  const { base, project } = await adminContext();
  const teamId = uuid.safeParse(f.get("teamId"));
  const email = normaliseEmail(String(f.get("email") ?? ""));
  if (!teamId.success) go(`${base}/admin/teams`, "error", "team_not_found");
  if (!email || !isValidEmail(email)) go(`${base}/admin/teams`, "error", "invalid_email");
  if (hasPlusAlias(email)) go(`${base}/admin/teams`, "error", "email_alias_not_allowed");

  const supabase = await createClient();
  const { count: ownsTeam } = await supabase
    .from("project_teams")
    .select("id", { count: "exact", head: true })
    .eq("id", teamId.data!)
    .eq("project_id", project.id);
  if (!ownsTeam) go(`${base}/admin/teams`, "error", "team_not_found");
  const { error } = await supabase.rpc("add_project_team_member", { p_team_id: teamId.data!, p_email: email });
  if (error) go(`${base}/admin/teams`, "error", ruleCode(error));
  revalidatePath(`${base}/admin/teams`);
  go(`${base}/admin/teams`, "ok", "team_member_added");
}

export async function adminRemoveTeamMember(f: FormData) {
  const { base, project } = await adminContext();
  const teamId = uuid.safeParse(f.get("teamId"));
  const memberId = uuid.safeParse(f.get("memberId"));
  if (!teamId.success || !memberId.success) go(`${base}/admin/teams`, "error", "team_not_found");

  const supabase = await createClient();
  const { count: ownsTeam } = await supabase
    .from("project_teams")
    .select("id", { count: "exact", head: true })
    .eq("id", teamId.data!)
    .eq("project_id", project.id);
  if (!ownsTeam) go(`${base}/admin/teams`, "error", "team_not_found");
  const { error } = await supabase.rpc("remove_project_team_member", {
    p_team_id: teamId.data!,
    p_member_id: memberId.data!,
  });
  if (error) go(`${base}/admin/teams`, "error", ruleCode(error));
  revalidatePath(`${base}/admin/teams`);
  go(`${base}/admin/teams`, "ok", "team_member_removed");
}

export async function adminSetTeamLocked(f: FormData) {
  const { base, project } = await adminContext();
  const teamId = uuid.safeParse(f.get("teamId"));
  if (!teamId.success) go(`${base}/admin/teams`, "error", "team_not_found");
  const locked = f.get("locked") === "yes";
  const supabase = await createClient();
  const { error } = await supabase
    .from("project_teams")
    .update({ locked })
    .eq("id", teamId.data!)
    .eq("project_id", project.id);
  if (error) go(`${base}/admin/teams`, "error", "unknown");
  revalidatePath(`${base}/admin/teams`);
  go(`${base}/admin/teams`, "ok", locked ? "team_locked_ok" : "team_unlocked_ok");
}

export async function adminSetAllTeamsLocked(f: FormData) {
  const { base, project, me } = await adminContext();
  const locked = f.get("locked") === "yes";
  const rawCourseId = String(f.get("course_id") ?? "").trim();
  const parsedCourseId = rawCourseId ? uuid.safeParse(rawCourseId) : null;
  const supabase = await createClient();
  let upd = supabase.from("project_teams").update({ locked }).eq("project_id", project.id);
  if (parsedCourseId?.success) {
    if (!me.isLabAdmin && !canManageCourse(me, parsedCourseId.data)) go(`${base}/admin/teams`, "error", "admin_only");
    upd = upd.eq("course_id", parsedCourseId.data);
  } else if (!me.isLabAdmin) {
    upd = upd.in("course_id", me.staffCourseIds ?? []);
  }
  const { error } = await upd;
  if (error) go(`${base}/admin/teams`, "error", "unknown");
  revalidatePath(`${base}/admin/teams`);
  go(`${base}/admin/teams`, "ok", locked ? "teams_locked_all" : "teams_unlocked_all");
}

export async function adminDeleteTeam(f: FormData) {
  const { base, project } = await adminContext();
  const teamId = uuid.safeParse(f.get("teamId"));
  if (!teamId.success) go(`${base}/admin/teams`, "error", "team_not_found");
  const supabase = await createClient();
  const { error } = await supabase
    .from("project_teams")
    .delete()
    .eq("id", teamId.data!)
    .eq("project_id", project.id);
  if (error) go(`${base}/admin/teams`, "error", "unknown");
  revalidatePath(`${base}/admin/teams`);
  go(`${base}/admin/teams`, "ok", "team_deleted");
}

/** Update team name, locked state, and open_to_join listing in one action. */
export async function adminUpdateTeam(f: FormData) {
  const { base, project } = await adminContext();
  const teamId = uuid.safeParse(f.get("teamId"));
  const name = String(f.get("name") ?? "").trim().slice(0, 60);
  if (!teamId.success) go(`${base}/admin/teams`, "error", "team_not_found");
  if (!name) go(`${base}/admin/teams`, "error", "invalid_team_name");
  const access = String(f.get("membership_access") ?? "");
  const locked = access ? access === "locked" : f.get("locked") === "on";
  const openToJoin = access ? access === "open" : !locked && f.get("open_to_join") === "on";

  const supabase = await createClient();
  const { error } = await supabase
    .from("project_teams")
    .update({ name, locked, open_to_join: openToJoin })
    .eq("id", teamId.data!)
    .eq("project_id", project.id);
  if (error) go(`${base}/admin/teams`, "error", "unknown");
  revalidatePath(`${base}/admin/teams`);
  go(`${base}/admin/teams`, "ok", "team_updated");
}

/** Move a student cleanly from one team to another within the same lab in one atomic update. */
export async function adminMoveTeamMember(f: FormData) {
  const { base, project } = await adminContext();
  const memberId = uuid.safeParse(f.get("memberId"));
  const targetTeamId = uuid.safeParse(f.get("targetTeamId"));
  if (!memberId.success || !targetTeamId.success) go(`${base}/admin/teams`, "error", "team_not_found");

  const supabase = await createClient();
  const { count } = await supabase
    .from("project_teams")
    .select("id", { count: "exact", head: true })
    .eq("id", targetTeamId.data!)
    .eq("project_id", project.id);
  if (!count) go(`${base}/admin/teams`, "error", "team_not_found");

  const { error } = await supabase
    .from("project_team_members")
    .update({ team_id: targetTeamId.data! })
    .eq("id", memberId.data!)
    .eq("project_id", project.id);
  if (error) go(`${base}/admin/teams`, "error", "unknown");
  revalidatePath(`${base}/admin/teams`);
  go(`${base}/admin/teams`, "ok", "team_member_moved");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Direct support / bug report from Admin → Advanced to OPERATOR_EMAIL (rate-limited, zero student PII). */
export async function submitSupportReport(f: FormData) {
  const { base, project, me } = await labAdminContext();
  const back = `${base}/admin/advanced`;

  const parsed = z
    .object({
      topic: z.enum(["bug", "feature", "question"]).default("bug"),
      message: z.string().trim().min(10).max(2000),
      client_info: z.string().trim().max(240).default(""),
    })
    .safeParse({
      topic: f.get("topic") ?? "bug",
      message: f.get("message") ?? "",
      client_info: f.get("client_info") ?? "",
    });
  if (!parsed.success) go(back, "error", "support_message_short");

  const recipient = getOperator().fallbackEmail || env.emailReplyTo();
  if (!recipient) go(back, "error", "support_unconfigured");

  const { data: allowed } = await createAdminClient().rpc("rate_limit_hit", {
    p_key: `support:${hashKey(me.id, env.appSecret())}`,
    p_limit: 5,
    p_window_seconds: 3600,
  });
  if (allowed === false) go(back, "error", "support_rate_limited");

  const d = parsed.data!;
  const allowInspect = f.get("allow_inspect") === "on";
  const supportUntil = allowInspect ? new Date(Date.now() + 7 * 86_400_000).toISOString() : null;
  if (supportUntil) {
    await createAdminClient()
      .from("projects")
      .update({ support_access_until: supportUntil })
      .eq("id", project.id);
    invalidateProjectCache({
      id: project.id,
      slugs: [project.project_slug, ...project.previous_project_slugs],
      includeSchedule: false,
    });
    revalidatePath(projectHref(project.project_slug), "layout");
  }
  const topicLabel = d.topic === "bug" ? "Bug report" : d.topic === "feature" ? "Feature request" : "Support question";
  const subject = `${topicLabel} from ${me.email}`;
  const metaLines = [
    `Reporter: ${me.email}`,
    `Lab: ${project.course_name} (${project.project_slug})`,
    `Status: ${project.status} | Access: ${project.access_mode} | Teams: ${project.teams_mode} (max ${project.teams_max_size})`,
    `Retention: ${project.retention_mode} | Timezone: ${project.timezone}`,
    `Operator inspection consent: ${
      supportUntil
        ? `YES — temporary support access enabled until ${supportUntil.slice(0, 10)} (7 days, revocable anytime)`
        : "NO — reply by email only (platform operator has no admin access to this lab)"
    }`,
    ...(d.client_info ? [`Client: ${d.client_info}`] : []),
    `Sent: ${new Date().toISOString()}`,
  ];
  const text = `${topicLabel}\n\n${d.message}\n\n--- Context (no student data) ---\n${metaLines.join("\n")}`;
  const html = `
    <p><strong>${escapeHtml(topicLabel)}</strong></p>
    <p style="white-space:pre-wrap">${escapeHtml(d.message)}</p>
    <hr style="border:none;border-top:1px solid #ddd;margin:16px 0" />
    <p style="font-size:12px;color:#555;font-family:monospace;white-space:pre-line">${escapeHtml(metaLines.join("\n"))}</p>
  `;

  const ok = await sendEmail({ to: recipient!, replyTo: me.email, subject, text, html });
  go(back, ok ? "ok" : "error", ok ? "support_sent" : "support_send_failed");
}

/** Lab staff explicitly grants temporary 7-day support access to the platform operator (opt-in, auto-expiring). */
export async function grantSupportAccess() {
  const { base, project } = await labAdminContext();
  const until = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const { error } = await createAdminClient()
    .from("projects")
    .update({ support_access_until: until })
    .eq("id", project.id);
  if (error) go(`${base}/admin/staff`, "error", "unknown");
  invalidateProjectCache({
    id: project.id,
    slugs: [project.project_slug, ...project.previous_project_slugs],
    includeSchedule: false,
  });
  revalidatePath(projectHref(project.project_slug), "layout");
  go(`${base}/admin/staff`, "ok", "support_access_granted");
}

/** Revokes temporary platform operator support access immediately (callable by lab staff OR the platform operator). */
export async function revokeSupportAccess() {
  const { base, project, me } = await labAdminContext();
  const admin = createAdminClient();
  const [{ error }, { count: isDirectStaff }] = await Promise.all([
    admin.from("projects").update({ support_access_until: null }).eq("id", project.id),
    admin
      .from("project_staff")
      .select("email", { count: "exact", head: true })
      .eq("project_id", project.id)
      .eq("email", me.email.toLowerCase()),
  ]);
  if (error) go(`${base}/admin/staff`, "error", "unknown");
  await invalidateWorkspaceCache(project, [], false);
  invalidateUserRoles(me.email);
  revalidatePath(projectHref(project.project_slug), "layout");
  go(isDirectStaff ? `${base}/admin/staff` : base, "ok", "support_access_revoked");
}

// ---------------------------------------------------------------- courses & lab merge

const courseFormSchema = z.object({
  name: z.string().trim().min(1).max(200),
  code: z.string().trim().max(24).default(""),
  slug: z.string().trim().toLowerCase().refine(isValidProjectSlug),
  status: z.enum(["draft", "open", "closed", "archived"]).default("open"),
  term_label: z.string().trim().max(60).default(""),
  lecturer_name: z.string().trim().max(120).default(""),
  coordinator_email: z.string().trim().max(254).default(""),
  description: z.string().trim().max(500).default(""),
  access_mode: z.enum(["inherit", "open", "domains", "invite_only"]).default("inherit"),
  allowed_domains: z.string().max(1000).default(""),
  teams_mode: z.enum(["inherit", "off", "optional", "required"]).default("inherit"),
  teams_max_size: z.string().default(""),
  retention_mode: z.enum(["inherit", "semester", "rolling"]).default("inherit"),
  delete_after: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
});

function parseCourseForm(f: FormData) {
  return courseFormSchema.safeParse(Object.fromEntries(f));
}

function buildCourseOverrides(f: FormData, d: z.infer<typeof courseFormSchema>) {
  const accessMode = d.access_mode === "inherit" ? null : d.access_mode;
  const domains =
    accessMode === "domains"
      ? [...new Set(d.allowed_domains.split(/[\s,;]+/).map((x) => x.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))]
      : accessMode === null
        ? null
        : [];
  const privateSchedule = accessMode === null ? null : accessMode === "invite_only" && f.get("private_schedule") === "on";
  const teamsMode = d.teams_mode === "inherit" ? null : d.teams_mode;
  const teamsMaxSize = teamsMode && teamsMode !== "off" ? cappedSetting(f, "teams_max_size", 2, 20) : null;
  const teamsLockOnBook = teamsMode === null ? null : f.get("teams_lock_on_book") === "on";
  const retentionMode = d.retention_mode === "inherit" ? null : d.retention_mode;
  const coordinatorEmail = d.coordinator_email ? normaliseEmail(d.coordinator_email) : null;
  return {
    access_mode: accessMode,
    allowed_domains: domains,
    private_schedule: privateSchedule,
    teams_mode: teamsMode,
    teams_max_size: teamsMaxSize,
    teams_lock_on_book: teamsLockOnBook,
    retention_mode: retentionMode,
    delete_after: d.delete_after || null,
    coordinator_email: coordinatorEmail,
    max_upcoming_bookings: cappedSetting(f, "max_upcoming_bookings", 1, 50),
    max_bookings_per_hardware: cappedSetting(f, "max_bookings_per_hardware", 1, 20),
    booking_window_days: cappedSetting(f, "booking_window_days", 1, 180),
    expected_students: cappedSetting(f, "expected_students", 1, 5000),
  };
}

export async function addCourse(f: FormData) {
  const { base, project, me } = await labAdminContext();
  const back = `${base}/admin/courses`;
  const parsed = parseCourseForm(f);
  if (!parsed.success) {
    const slugBad = parsed.error.issues.some((i) => i.path[0] === "slug");
    go(back, "error", slugBad ? "invalid_project_code" : "unknown");
  }
  const d = parsed.data!;
  const overrides = buildCourseOverrides(f, d);
  if (overrides.coordinator_email && !isValidEmail(overrides.coordinator_email)) {
    go(back, "error", "invalid_email");
  }
  if (
    overrides.access_mode === "domains" &&
    (!overrides.allowed_domains ||
      overrides.allowed_domains.length === 0 ||
      overrides.allowed_domains.some((dom) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dom)))
  ) {
    go(back, "error", "invalid_domains");
  }
  const supabase = await createClient();
  const existing = await listProjectCourses(project.id);
  const nextSort = existing.length > 0 ? Math.max(...existing.map((c) => c.sort)) + 1 : 0;

  const { error } = await supabase.from("courses").insert({
    project_id: project.id,
    slug: d.slug,
    name: d.name,
    code: d.code.toUpperCase(),
    status: d.status,
    term_label: d.term_label || null,
    lecturer_name: d.lecturer_name || null,
    description: d.description,
    sort: nextSort,
    created_by: me.email,
    ...overrides,
  });
  if (error) {
    go(back, "error", error.message.includes("project_code_taken") || error.code === "23505" ? "project_code_taken" : ruleCode(error));
  }
  await invalidateWorkspaceCache(project, [d.slug], true);
  revalidatePath(projectHref(project.project_slug), "layout");
  go(back, "ok", "course_created");
}

export async function updateCourse(f: FormData) {
  const { base, project, courseId: activeCourseId } = await labAdminContext();
  const back = `${base}/admin/courses`;
  const id = uuid.safeParse(f.get("course_id"));
  if (!id.success) go(back, "error", "course_not_found");
  const parsed = parseCourseForm(f);
  if (!parsed.success) {
    const slugBad = parsed.error.issues.some((i) => i.path[0] === "slug");
    go(back, "error", slugBad ? "invalid_project_code" : "unknown");
  }
  const d = parsed.data!;
  const overrides = buildCourseOverrides(f, d);
  if (overrides.coordinator_email && !isValidEmail(overrides.coordinator_email)) {
    go(back, "error", "invalid_email");
  }
  if (
    overrides.access_mode === "domains" &&
    (!overrides.allowed_domains ||
      overrides.allowed_domains.length === 0 ||
      overrides.allowed_domains.some((dom) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dom)))
  ) {
    go(back, "error", "invalid_domains");
  }

  const supabase = await createClient();
  const { data: current } = await supabase
    .from("courses")
    .select("slug, previous_slugs")
    .eq("id", id.data!)
    .eq("project_id", project.id)
    .maybeSingle();
  if (!current) go(back, "error", "course_not_found");

  const prev = new Set(current!.previous_slugs ?? []);
  if (current!.slug !== d.slug) prev.add(current!.slug);
  prev.delete(d.slug);

  const { error } = await supabase
    .from("courses")
    .update({
      slug: d.slug,
      previous_slugs: [...prev],
      name: d.name,
      code: d.code.toUpperCase(),
      status: d.status,
      term_label: d.term_label || null,
      lecturer_name: d.lecturer_name || null,
      description: d.description,
      ...overrides,
    })
    .eq("id", id.data!)
    .eq("project_id", project.id);
  if (error) {
    go(back, "error", error.message.includes("project_code_taken") || error.code === "23505" ? "project_code_taken" : ruleCode(error));
  }
  await invalidateWorkspaceCache(project, [current!.slug, d.slug], true);
  revalidatePath(projectHref(project.project_slug), "layout");
  const nextBase = activeCourseId === id.data! ? projectHref(d.slug) : base;
  go(`${nextBase}/admin/courses`, "ok", "course_updated");
}

export async function deleteCourse(f: FormData) {
  const { project } = await labAdminContext();
  const wsBase = projectHref(project.project_slug);
  const id = uuid.safeParse(f.get("course_id"));
  if (!id.success) go(`${wsBase}/admin/courses`, "error", "course_not_found");
  const supabase = await createClient();
  const { data: current } = await supabase
    .from("courses")
    .select("slug, previous_slugs")
    .eq("id", id.data!)
    .eq("project_id", project.id)
    .maybeSingle();
  if (!current) go(`${wsBase}/admin/courses`, "error", "course_not_found");
  const { error } = await supabase.from("courses").delete().eq("id", id.data!).eq("project_id", project.id);
  if (error) go(`${wsBase}/admin/courses`, "error", ruleCode(error));
  await invalidateWorkspaceCache(project, [current!.slug, ...(current!.previous_slugs ?? [])], true);
  revalidatePath(wsBase, "layout");
  go(`${wsBase}/admin/courses`, "ok", "course_deleted");
}

export async function purgeCourse(f: FormData) {
  const { base, project } = await labAdminContext();
  const back = `${base}/admin/courses`;
  const id = uuid.safeParse(f.get("course_id"));
  if (!id.success) go(back, "error", "course_not_found");
  const supabase = await createClient();
  const { error } = await supabase.rpc("purge_course_data", { p_course_id: id.data! });
  if (error) go(back, "error", ruleCode(error));
  await invalidateWorkspaceCache(project, [], true);
  revalidatePath(projectHref(project.project_slug), "layout");
  go(back, "ok", "course_purged");
}

export async function convertToMultiCourse(f: FormData) {
  const { base, project } = await labAdminContext();
  const back = `${base}/admin/courses`;
  const parsed = z
    .object({
      workspace_slug: z.string().trim().toLowerCase().refine(isValidProjectSlug),
      workspace_name: z.string().trim().max(200).default(""),
      course_name: z.string().trim().max(200).default(""),
      course_code: z.string().trim().max(24).default(""),
    })
    .safeParse(Object.fromEntries(f));
  if (!parsed.success) {
    go(back, "error", parsed.error.issues.some((i) => i.path[0] === "workspace_slug") ? "invalid_workspace_slug" : "unknown");
  }
  const d = parsed.data!;
  if (d.workspace_slug === project.project_slug) go(back, "error", "invalid_workspace_slug");

  const oldSlug = project.project_slug;
  const supabase = await createClient();
  const { error } = await supabase.rpc("convert_project_to_multi_course", {
    p_project_id: project.id,
    p_workspace_slug: d.workspace_slug,
    p_course_name: d.course_name || project.course_name,
    p_course_code: d.course_code ? d.course_code.toUpperCase() : project.course_code,
    p_course_slug: oldSlug,
  });
  if (error) {
    go(back, "error", error.message.includes("project_code_taken") || error.code === "23505" ? "project_code_taken" : ruleCode(error));
  }
  if (d.workspace_name) {
    await supabase.from("projects").update({ course_name: d.workspace_name }).eq("id", project.id);
  }
  await invalidateWorkspaceCache(project, [oldSlug, d.workspace_slug], true);
  go(`${projectHref(d.workspace_slug)}/admin/courses`, "ok", "converted_multi_course");
}

export type MergePreviewResult =
  | {
      ok: true;
      preview: {
        target_needs_conversion: boolean;
        target_slug: string;
        source_slug: string;
        source_name: string;
        sessions_count: number;
        active_upcoming_bookings: number;
        invites_count: number;
        teams_count: number;
        overlap_warnings: {
          hardware: string;
          starts_at: string;
          ends_at: string;
          combined_units: number;
          available_units: number;
        }[];
      };
    }
  | { ok: false; error: string };

/** Dry-run preview for the in-app Merge Lab Wizard (Admin → Advanced). */
export async function previewMergeLab(
  sourceProjectId: string,
  groupMap: Record<string, string | null>,
): Promise<MergePreviewResult> {
  const { project } = await labAdminContext();
  const srcParsed = uuid.safeParse(sourceProjectId);
  if (!srcParsed.success) return { ok: false, error: "project_not_found" };

  const cleanMap: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(groupMap)) {
    if (!uuid.safeParse(k).success) continue;
    cleanMap[k] = v && uuid.safeParse(v).success ? v : null;
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("preview_merge_projects", {
    p_target_project_id: project.id,
    p_source_project_id: srcParsed.data,
    p_group_map: cleanMap,
  });
  if (error || !data || typeof data !== "object") {
    return { ok: false, error: ruleCode(error) };
  }
  return { ok: true, preview: data as unknown as Extract<MergePreviewResult, { ok: true }>["preview"] };
}

/** Atomic transactional merge of another single-course lab into this workspace as a course (Admin → Advanced). */
export async function mergeLabAction(f: FormData) {
  const { base, project } = await labAdminContext();
  const back = `${base}/admin/advanced#s-merge`;
  const srcParsed = uuid.safeParse(f.get("source_project_id"));
  if (!srcParsed.success) go(back, "error", "project_not_found");

  const wsSlugRaw = String(f.get("workspace_slug") ?? "").trim().toLowerCase();
  const wsNameRaw = String(f.get("workspace_name") ?? "").trim().slice(0, 200);
  if (wsSlugRaw && !isValidProjectSlug(wsSlugRaw)) go(back, "error", "invalid_workspace_slug");

  let groupMap: Record<string, string | null> = {};
  try {
    const raw = JSON.parse(String(f.get("group_map") ?? "{}"));
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!uuid.safeParse(k).success) continue;
        const val = typeof v === "string" && uuid.safeParse(v).success ? v : null;
        groupMap[k] = val;
      }
    }
  } catch {
    groupMap = {};
  }

  // Capture source slugs & staff before merge deletes the source shell project so we invalidate every cache cleanly.
  const admin = createAdminClient();
  const [{ data: srcProj }, { data: srcStaff }] = await Promise.all([
    admin.from("projects").select("id, project_slug, previous_project_slugs").eq("id", srcParsed.data!).maybeSingle(),
    admin.from("project_staff").select("email").eq("project_id", srcParsed.data!),
  ]);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("merge_projects_into_courses", {
    p_target_project_id: project.id,
    p_source_project_id: srcParsed.data!,
    ...(wsSlugRaw ? { p_workspace_slug: wsSlugRaw } : {}),
    p_group_map: groupMap,
  });
  if (error) {
    go(back, "error", error.message.includes("project_code_taken") || error.code === "23505" ? "project_code_taken" : ruleCode(error));
  }
  const result = (data ?? {}) as { workspace_slug?: string; new_course_slug?: string };
  const finalSlug = result.workspace_slug || wsSlugRaw || project.project_slug;

  if (wsNameRaw) {
    await supabase.from("projects").update({ course_name: wsNameRaw }).eq("id", project.id);
  }

  if (srcProj) {
    invalidateProjectCache({
      id: srcProj.id,
      slugs: [srcProj.project_slug, ...(srcProj.previous_project_slugs ?? [])],
      includeSchedule: true,
    });
  }
  for (const s of srcStaff ?? []) invalidateUserRoles(s.email);
  await invalidateWorkspaceCache(project, [finalSlug, result.new_course_slug ?? ""].filter(Boolean), true);
  go(`${projectHref(finalSlug)}/admin/courses`, "ok", "labs_merged");
}
