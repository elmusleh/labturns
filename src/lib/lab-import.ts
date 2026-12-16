import "server-only";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { invalidateProjectCache, invalidateUserRoles } from "@/lib/cache";
import type { Database, Json } from "@/lib/database.types";
import { env } from "@/lib/env";
import { labTemplateSchema, type LabTemplate } from "@/lib/lab-template";
import rawSandboxTemplate from "@/lib/sandbox-template.json";
import { berlinInstant, materializeSeries } from "@/lib/series";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { addDays, berlinDay } from "@/lib/time";
import { hashKey } from "@/lib/tokens";

export const SANDBOX_EXPIRY_DAYS = 7;

/** Returns the validated built-in official Sandbox template. */
export function getSandboxTemplate(): LabTemplate {
  return labTemplateSchema.parse(rawSandboxTemplate);
}

/**
 * Applies a validated LabTemplate onto a newly created project (settings, hardware groups & kits,
 * recurring series, relative upcoming sessions, and optional sample reserved slots).
 */
export async function applyLabTemplateToProject(
  supabase: SupabaseClient<Database>,
  projectId: string,
  template: LabTemplate,
  opts: {
    openImmediately?: boolean;
    expiryDays?: number;
    includeSampleReservations?: boolean;
    now?: Date;
  } = {},
): Promise<void> {
  const admin = createAdminClient();
  const now = opts.now ?? new Date();
  const today = berlinDay(now, template.lab.timezone);
  const lab = template.lab;

  const retentionPatch = opts.expiryDays
    ? {
        retention_mode: "semester",
        delete_after: addDays(today, opts.expiryDays),
        delete_project_after: addDays(today, opts.expiryDays),
      }
    : {};

  // 1. Apply template settings & copy (preserving the user's chosen slug, course_name, course_code, term_label).
  await admin
    .from("projects")
    .update({
      description: lab.description,
      seats_per_turn: lab.seats_per_turn,
      turn_minutes: lab.turn_minutes,
      default_gap_minutes: lab.default_gap_minutes,
      timezone: lab.timezone,
      max_upcoming_bookings: lab.max_upcoming_bookings,
      max_bookings_per_hardware: lab.max_bookings_per_hardware,
      booking_window_days: lab.booking_window_days,
      schedule_open_sessions_limit: lab.schedule_open_sessions_limit,
      expected_students: lab.expected_students ?? null,
      capacity_alerts_enabled: Boolean(lab.capacity_alerts_enabled),
      notify_teammates: lab.notify_teammates ?? true,
      teams_mode: lab.teams_mode ?? "off",
      teams_max_size: lab.teams_max_size ?? 4,
      teams_lock_on_book: lab.teams_lock_on_book ?? true,
      waitlist_enabled: lab.waitlist_enabled,
      session_types: lab.session_types,
      schedule_intro: lab.schedule_intro,
      schedule_end_enabled: lab.schedule_end_enabled,
      schedule_end_eyebrow: lab.schedule_end_eyebrow,
      schedule_end_title: lab.schedule_end_title,
      schedule_end_note: lab.schedule_end_note,
      guide_intro: lab.guide_intro,
      guide_key_points: lab.guide_key_points,
      guide_extra_note: lab.guide_extra_note,
      guide_faqs: lab.guide_faqs as unknown as NonNullable<Json>,
      contact_note: lab.contact_note,
      ...(opts.openImmediately ? { status: "open", allowed_domains: [] } : {}),
      ...retentionPatch,
    })
    .eq("id", projectId);

  // 2. Insert hardware groups and physical units (before sessions so the DB trigger generates turns automatically).
  const createdGroups: { id: string; name: string; kitIds: string[] }[] = [];
  for (let i = 0; i < template.hardware.length; i++) {
    const g = template.hardware[i];
    const resolvedSeats = g.seats_per_turn ?? lab.seats_per_turn ?? 5;
    const resolvedMode = g.booking_mode ?? (resolvedSeats === 1 ? "solo" : "seats");
    const effectiveSeats = resolvedMode === "seats" ? Math.max(resolvedSeats, 2) : 1;
    const { data: grp } = await admin
      .from("lab_groups")
      .insert({
        project_id: projectId,
        name: g.name,
        sort: g.sort || i + 1,
        note: g.note,
        seats_per_turn: effectiveSeats,
        booking_mode: resolvedMode,
        max_team_size: g.max_team_size ?? 4,
        turns_needed: g.turns_needed ?? 1,
      })
      .select("id")
      .single();
    if (!grp) continue;

    const kitIds: string[] = [];
    for (const label of g.units) {
      const { data: kit } = await admin
        .from("kits")
        .insert({
          project_id: projectId,
          lab_group_id: grp.id,
          label,
          available: true,
        })
        .select("id")
        .single();
      if (kit) kitIds.push(kit.id);
    }
    for (const label of g.unavailable_units ?? []) {
      await admin.from("kits").insert({
        project_id: projectId,
        lab_group_id: grp.id,
        label,
        available: false,
      });
    }
    createdGroups.push({ id: grp.id, name: g.name, kitIds });
  }

  const groupIdByName = new Map(createdGroups.map((g) => [g.name.toLowerCase(), g.id]));
  const resolveIncludedGroupIds = (names: string[] | null | undefined): string[] | null => {
    if (!names?.length) return null;
    const ids = names.map((n) => groupIdByName.get(n.toLowerCase())).filter((id): id is string => Boolean(id));
    return ids.length > 0 ? ids : null;
  };

  // 2b. Insert template holiday closures before materializing recurring series so series skip them.
  for (const h of template.holidays ?? []) {
    const startDate = addDays(today, h.start_offset_days);
    const endDate = addDays(today, Math.max(h.start_offset_days, h.end_offset_days));
    await admin.from("project_holidays").insert({
      project_id: projectId,
      label: h.label,
      start_date: startDate,
      end_date: endDate,
    });
  }

  // 3. Insert standalone relative sessions (turns auto-generate via sessions_generate_turns trigger).
  const createdSessionIds: string[] = [];
  for (const s of template.sessions) {
    const day = addDays(today, s.offset_days);
    const startsAt = berlinInstant(day, s.start_time, lab.timezone);
    const endsAt = berlinInstant(day, s.end_time, lab.timezone);
    if (Date.parse(endsAt) <= Date.parse(startsAt)) continue;
    const { data: sess } = await admin
      .from("sessions")
      .insert({
        project_id: projectId,
        starts_at: startsAt,
        ends_at: endsAt,
        kind: s.kind,
        room: s.room,
        title: s.title,
        contact: s.contact,
        note: s.note,
        max_people: s.max_people,
        turn_minutes: s.turn_minutes ?? lab.turn_minutes,
        gap_minutes: s.gap_minutes,
        included_group_ids: resolveIncludedGroupIds(s.included_hardware),
        cancelled: Boolean(s.cancelled),
      })
      .select("id")
      .single();
    if (sess) createdSessionIds.push(sess.id);
  }

  // 4. Insert recurring session series and materialize upcoming occurrences.
  for (const r of template.recurring_series) {
    const startDate = addDays(today, r.start_offset_days);
    const { data: series } = await admin
      .from("session_series")
      .insert({
        project_id: projectId,
        title: r.title,
        kind: r.kind,
        start_time: r.start_time,
        end_time: r.end_time,
        room: r.room,
        contact: r.contact,
        note: r.note,
        turn_minutes: r.turn_minutes ?? lab.turn_minutes,
        gap_minutes: r.gap_minutes,
        max_people: r.max_people,
        freq: r.freq,
        interval_n: r.interval_n,
        weekdays: r.weekdays,
        monthly_mode: r.monthly_mode,
        start_date: startDate,
        ends_type: r.ends_type,
        ends_count: r.ends_type === "count" ? r.ends_count : null,
        included_group_ids: resolveIncludedGroupIds(r.included_hardware),
        active: true,
      })
      .select("id")
      .single();
    if (series) {
      await materializeSeries(series.id);
    }
  }

  // 5. Optionally seed realistic sample reserved benches (uses real admin_reserve RPC so letters & invariants match).
  if (opts.includeSampleReservations && template.sample_reservations.length > 0 && createdSessionIds.length > 0) {
    const { data: turns } = await admin
      .from("turns")
      .select("id, session_id, kit_id, starts_at")
      .eq("project_id", projectId)
      .in("session_id", createdSessionIds)
      .order("starts_at");

    const turnsBySessionKit = new Map<string, string[]>();
    for (const t of turns ?? []) {
      const k = `${t.session_id}|${t.kit_id}`;
      turnsBySessionKit.set(k, [...(turnsBySessionKit.get(k) ?? []), t.id]);
    }

    for (const res of template.sample_reservations) {
      const sessionId = createdSessionIds[res.session_index];
      const kitId = createdGroups[res.hardware_index]?.kitIds[res.kit_index];
      if (!sessionId || !kitId) continue;
      const turnId = turnsBySessionKit.get(`${sessionId}|${kitId}`)?.[res.slot_index];
      if (!turnId) continue;
      await supabase.rpc("admin_reserve", {
        p_turn_id: turnId,
        p_lab_id: null as unknown as string,
        p_seats: Math.min(res.seats, template.hardware[res.hardware_index]?.seats_per_turn ?? lab.seats_per_turn ?? 5),
        p_open: true,
        p_note: res.note,
      });
    }
  }
}

/**
 * Resumes this user's existing active sandbox lab (`sandbox-*`) if they already have one;
 * otherwise creates a brand-new real sandbox lab from the official template (7-day auto-expiry,
 * editable in Settings, respects the normal 3-lab limit and 3/24h creation rate limit).
 */
export async function provisionOrResumeSandbox(
  user: { id: string; email: string; isPlatformAdmin: boolean },
): Promise<{ ok: true; slug: string; created: boolean } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const email = user.email.toLowerCase();

  // 1. Check if the user already administers an active sandbox-* lab → resume it!
  const { data: staffRows } = await admin.from("project_staff").select("project_id").eq("email", email);
  const staffIds = (staffRows ?? []).map((r) => r.project_id);
  if (staffIds.length > 0) {
    const { data: existing } = await admin
      .from("projects")
      .select("project_slug")
      .in("id", staffIds)
      .neq("status", "archived")
      .like("project_slug", "sandbox-%")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existing?.project_slug) {
      return { ok: true, slug: existing.project_slug, created: false };
    }
  }

  // 2. Anti-abuse rate limit: max 3 fresh sandbox creations per user per 24 hours.
  if (!user.isPlatformAdmin) {
    const { data: allowed } = await admin.rpc("rate_limit_hit", {
      p_key: `sandbox_create:${hashKey(user.id, env.appSecret())}`,
      p_limit: 3,
      p_window_seconds: 86_400,
    });
    if (allowed === false) {
      return { ok: false, error: "sandbox_rate_limited" };
    }
  }

  // 3. Create a normal project via the real create_project RPC (enforces the standard 3-lab cap).
  const template = getSandboxTemplate();
  const supabase = await createClient();
  let slug = "";
  let projectId: string | null = null;
  let lastError = "unknown";

  for (let attempt = 0; attempt < 5; attempt++) {
    slug = `sandbox-${randomBytes(3).toString("hex")}`;
    const { data, error } = await supabase.rpc("create_project", {
      p_slug: slug,
      p_course_name: template.lab.course_name,
      p_course_code: template.lab.course_code,
      p_term_label: template.lab.term_label,
      p_copy_from: null as unknown as string,
    });
    if (!error && data) {
      projectId = data;
      break;
    }
    if (error?.code === "23505" || error?.message?.includes("project_code_taken")) continue;
    lastError = error?.message?.includes("project_limit_reached") ? "project_limit_reached" : "unknown";
    break;
  }

  if (!projectId) return { ok: false, error: lastError };

  // 4. Populate hardware, sessions, recurring schedule, guide/FAQs, sample reservations, and 7-day expiry.
  await applyLabTemplateToProject(supabase, projectId, template, {
    openImmediately: true,
    expiryDays: SANDBOX_EXPIRY_DAYS,
    includeSampleReservations: true,
  });
  invalidateProjectCache({ id: projectId, slugs: [slug], includeSchedule: true });
  invalidateUserRoles(user.email);

  return { ok: true, slug, created: true };
}
