import { z } from "zod";
import { berlinDay, formatTime, safeTimeZone } from "@/lib/time";

export const LAB_TEMPLATE_SCHEMA = "labturns-template-v1" as const;
export const MAX_TEMPLATE_BYTES = 100_000; // 100 KB cap against oversized uploads

const hhmm = z.string().regex(/^\d{2}:\d{2}$/, "Time must be HH:MM");

const faqSchema = z.object({
  q: z.string().trim().min(1).max(300),
  a: z.string().trim().min(1).max(2000),
});

const hardwareSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sort: z.number().int().min(0).max(1000).default(0),
  note: z.string().trim().max(500).nullable().optional().default(null),
  units: z.array(z.string().trim().min(1).max(60)).min(0).max(30),
  /** Optional out-of-service units (e.g. for maintenance demos in the sandbox). */
  unavailable_units: z.array(z.string().trim().min(1).max(60)).max(30).optional().default([]),
  /** Students per group on this hardware; older templates leave it out and use the lab value. */
  seats_per_turn: z.number().int().min(1).max(50).nullable().optional().default(null),
  /** Booking model: solo (1 person/unit), team_unit (1 team/unit), or seats (shared bench). */
  booking_mode: z.enum(["solo", "team_unit", "seats"]).optional(),
  /** Max team size when booking_mode is team_unit. */
  max_team_size: z.number().int().min(1).max(50).optional().default(4),
  /** Turns each student/team is expected to complete on this hardware (capacity forecast). */
  turns_needed: z.number().int().min(1).max(20).optional().default(1),
});

const seriesSchema = z.object({
  title: z.string().trim().max(120).nullable().optional().default(null),
  kind: z.string().trim().max(40).default("official"),
  start_time: hhmm,
  end_time: hhmm,
  room: z.string().trim().max(80).nullable().optional().default(null),
  contact: z.string().trim().max(160).nullable().optional().default(null),
  note: z.string().trim().max(500).nullable().optional().default(null),
  turn_minutes: z.number().int().min(15).max(240).nullable().optional().default(null),
  gap_minutes: z.number().int().min(0).max(120).optional().default(0),
  max_people: z.number().int().min(1).max(500).nullable().optional().default(null),
  freq: z.enum(["daily", "weekly", "monthly", "yearly"]).default("weekly"),
  interval_n: z.number().int().min(1).max(52).optional().default(1),
  weekdays: z
    .array(z.number().int().min(0).max(7))
    .max(7)
    .nullable()
    .optional()
    .default(null)
    .transform((arr) => {
      if (!arr || arr.length === 0) return null;
      return [...new Set(arr.map((n) => (n === 0 ? 7 : n)))].sort((a, b) => a - b);
    }),
  monthly_mode: z.enum(["day_of_month", "nth_weekday"]).optional().default("day_of_month"),
  start_offset_days: z.number().int().min(0).max(60).optional().default(1),
  ends_type: z.enum(["never", "count"]).optional().default("never"),
  ends_count: z.number().int().min(1).max(50).nullable().optional().default(null),
  /** Optional hardware group names this series is restricted to (null = all hardware). */
  included_hardware: z.array(z.string().trim().min(1).max(120)).max(20).nullable().optional().default(null),
});

const sessionSchema = z.object({
  offset_days: z.number().int().min(0).max(180),
  start_time: hhmm,
  end_time: hhmm,
  kind: z.string().trim().max(40).default("official"),
  room: z.string().trim().max(80).nullable().optional().default(null),
  title: z.string().trim().max(120).nullable().optional().default(null),
  contact: z.string().trim().max(160).nullable().optional().default(null),
  note: z.string().trim().max(500).nullable().optional().default(null),
  max_people: z.number().int().min(1).max(500).nullable().optional().default(null),
  turn_minutes: z.number().int().min(15).max(240).nullable().optional().default(null),
  gap_minutes: z.number().int().min(0).max(120).optional().default(0),
  /** Optional hardware group names this session is restricted to (null = all hardware). */
  included_hardware: z.array(z.string().trim().min(1).max(120)).max(20).nullable().optional().default(null),
  /** Optional cancelled flag (used by sandbox demo to showcase cancelled/restore UX). */
  cancelled: z.boolean().optional().default(false),
});

const sampleReservationSchema = z.object({
  session_index: z.number().int().min(0).max(19),
  slot_index: z.number().int().min(0).max(15),
  hardware_index: z.number().int().min(0).max(19),
  kit_index: z.number().int().min(0).max(29),
  seats: z.number().int().min(1).max(20),
  note: z.string().trim().max(120).optional().default("Sample team (sandbox)"),
});

const holidaySchema = z.object({
  label: z.string().trim().min(1).max(80),
  start_offset_days: z.number().int().min(0).max(365),
  end_offset_days: z.number().int().min(0).max(365),
});

export const labTemplateSchema = z.object({
  schema: z.literal(LAB_TEMPLATE_SCHEMA),
  exported_at: z.string().optional(),
  lab: z.object({
    course_name: z.string().trim().min(1).max(200),
    course_code: z.string().trim().max(24).optional().default(""),
    term_label: z.string().trim().max(60).optional().default(""),
    description: z.string().trim().max(500).optional().default(""),
    seats_per_turn: z.number().int().min(1).max(50).nullable().optional().default(5),
    turn_minutes: z.number().int().min(15).max(240).nullable().optional().default(60),
    default_gap_minutes: z.number().int().min(0).max(120).nullable().optional().default(null),
    timezone: z.string().trim().max(60).optional().default("Europe/Berlin").transform((v) => safeTimeZone(v)),
    max_upcoming_bookings: z.number().int().min(1).max(50).nullable().optional().default(null),
    max_bookings_per_hardware: z.number().int().min(1).max(20).nullable().optional().default(null),
    booking_window_days: z.number().int().min(1).max(180).nullable().optional().default(null),
    schedule_open_sessions_limit: z.number().int().min(1).max(50).nullable().optional().default(10),
    expected_students: z.number().int().min(1).max(5000).nullable().optional().default(null),
    capacity_alerts_enabled: z.boolean().optional().default(false),
    notify_teammates: z.boolean().optional().default(true),
    teams_mode: z.enum(["off", "optional", "required"]).optional().default("off"),
    teams_max_size: z.number().int().min(2).max(20).optional().default(4),
    teams_lock_on_book: z.boolean().optional().default(true),
    waitlist_enabled: z.boolean().optional().default(true),
    session_types: z.array(z.string().trim().min(1).max(40)).max(20).optional().default(["Official session", "Optional slot"]),
    schedule_intro: z.string().trim().max(500).optional().default(""),
    schedule_end_enabled: z.boolean().optional().default(false),
    schedule_end_eyebrow: z.string().trim().max(120).optional().default(""),
    schedule_end_title: z.string().trim().max(200).optional().default(""),
    schedule_end_note: z.string().trim().max(500).optional().default(""),
    guide_intro: z.string().trim().max(500).optional().default(""),
    guide_key_points: z.string().trim().max(2000).optional().default(""),
    guide_extra_note: z.string().trim().max(1000).nullable().optional().default(null),
    guide_faqs: z.array(faqSchema).max(20).optional().default([]),
    contact_note: z.string().trim().max(500).nullable().optional().default(null),
  }),
  hardware: z.array(hardwareSchema).max(20).optional().default([]),
  holidays: z.array(holidaySchema).max(30).optional().default([]),
  recurring_series: z.array(seriesSchema).max(10).optional().default([]),
  sessions: z.array(sessionSchema).max(20).optional().default([]),
  sample_reservations: z.array(sampleReservationSchema).max(40).optional().default([]),
});

export type LabTemplate = z.infer<typeof labTemplateSchema>;

/** Validates and parses a raw JSON string into a safe LabTemplate (or returns an error string). */
export function parseLabTemplate(raw: string): { ok: true; template: LabTemplate } | { ok: false; error: string } {
  if (!raw || raw.length > MAX_TEMPLATE_BYTES) {
    return { ok: false, error: "Template file is empty or larger than 100 KB." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "File is not valid JSON." };
  }
  const res = labTemplateSchema.safeParse(parsed);
  if (!res.success) {
    const first = res.error.issues[0];
    return { ok: false, error: `Invalid template (${first?.path.join(".") || "format"}): ${first?.message ?? "check schema"}` };
  }
  return { ok: true, template: res.data };
}

type ExportProjectInput = {
  course_name: string;
  course_code: string | null;
  term_label: string | null;
  description: string | null;
  seats_per_turn: number | null;
  turn_minutes: number | null;
  default_gap_minutes?: number | null;
  timezone: string;
  max_upcoming_bookings: number | null;
  max_bookings_per_hardware?: number | null;
  booking_window_days: number | null;
  schedule_open_sessions_limit: number | null;
  expected_students?: number | null;
  capacity_alerts_enabled?: boolean | null;
  notify_teammates?: boolean | null;
  teams_mode?: string | null;
  teams_max_size?: number | null;
  teams_lock_on_book?: boolean | null;
  waitlist_enabled: boolean;
  session_types?: string[] | null;
  schedule_intro: string | null;
  schedule_end_enabled?: boolean | null;
  schedule_end_eyebrow?: string | null;
  schedule_end_title?: string | null;
  schedule_end_note?: string | null;
  guide_intro: string | null;
  guide_key_points: string | null;
  guide_extra_note: string | null;
  guide_faqs: unknown;
  contact_note: string | null;
};

type ExportGroupInput = {
  id: string;
  name: string;
  sort: number;
  note: string | null;
  seats_per_turn: number;
  booking_mode?: string | null;
  max_team_size?: number | null;
  turns_needed?: number | null;
};
type ExportHolidayInput = { label: string; start_date: string; end_date: string };
type ExportKitInput = { lab_group_id: string; label: string; available: boolean };
type ExportSeriesInput = {
  title: string | null;
  kind: string;
  start_time: string;
  end_time: string;
  room: string | null;
  contact: string | null;
  note: string | null;
  turn_minutes: number | null;
  gap_minutes: number;
  max_people: number | null;
  freq: string;
  interval_n: number;
  weekdays: number[] | null;
  monthly_mode: string;
  ends_type: string;
  ends_count: number | null;
  active: boolean;
  included_group_ids?: string[] | null;
};
type ExportSessionInput = {
  starts_at: string;
  ends_at: string;
  kind: string;
  room: string | null;
  title: string | null;
  contact: string | null;
  note: string | null;
  max_people: number | null;
  turn_minutes: number | null;
  gap_minutes: number;
  series_id: string | null;
  cancelled: boolean;
  included_group_ids?: string[] | null;
};

function trimHHMM(time: string): string {
  const m = time.match(/^(\d{2}:\d{2})/);
  return m ? m[1] : "09:00";
}

function dayDiff(fromDay: string, toDay: string): number {
  const a = Date.parse(`${fromDay}T00:00:00Z`);
  const b = Date.parse(`${toDay}T00:00:00Z`);
  return Math.max(0, Math.min(180, Math.round((b - a) / 86_400_000)));
}

/**
 * Builds a privacy-safe LabTemplate JSON object from a live project.
 * Deliberately excludes allowed_domains, coordinator_email, staff, student emails, bookings, and waitlists.
 */
export function buildExportTemplate(
  project: ExportProjectInput,
  groups: ExportGroupInput[],
  kits: ExportKitInput[],
  series: ExportSeriesInput[],
  sessions: ExportSessionInput[],
  now = new Date(),
  holidays: ExportHolidayInput[] = [],
): LabTemplate {
  const tz = safeTimeZone(project.timezone);
  const today = berlinDay(now, tz);
  const rawFaqs = Array.isArray(project.guide_faqs)
    ? project.guide_faqs
        .map((f) => faqSchema.safeParse(f))
        .filter((r) => r.success)
        .map((r) => r.data)
    : [];

  const groupNameById = new Map(groups.map((g) => [g.id, g.name]));
  const mapIncluded = (ids: string[] | null | undefined): string[] | null => {
    if (!ids?.length) return null;
    const names = ids.map((id) => groupNameById.get(id)).filter((n): n is string => Boolean(n));
    return names.length > 0 ? names : null;
  };

  const hardware = groups
    .slice()
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
    .map((g) => ({
      name: g.name,
      sort: g.sort,
      note: g.note,
      seats_per_turn: g.seats_per_turn,
      booking_mode: (g.booking_mode === "solo" || g.booking_mode === "team_unit" || g.booking_mode === "seats"
        ? g.booking_mode
        : g.seats_per_turn === 1
          ? "solo"
          : "seats") as "solo" | "team_unit" | "seats",
      max_team_size: g.max_team_size ?? 4,
      turns_needed: g.turns_needed ?? 1,
      units: kits
        .filter((k) => k.lab_group_id === g.id && k.available)
        .map((k) => k.label),
      unavailable_units: [],
    }));

  const recurring_series = series
    .filter((s) => s.active)
    .slice(0, 10)
    .map((s) => ({
      title: s.title,
      kind: s.kind,
      start_time: trimHHMM(s.start_time),
      end_time: trimHHMM(s.end_time),
      room: s.room,
      contact: s.contact,
      note: s.note,
      turn_minutes: s.turn_minutes,
      gap_minutes: s.gap_minutes,
      max_people: s.max_people,
      freq: (["daily", "weekly", "monthly", "yearly"].includes(s.freq) ? s.freq : "weekly") as
        | "daily"
        | "weekly"
        | "monthly"
        | "yearly",
      interval_n: Math.max(1, Math.min(12, s.interval_n)),
      weekdays: s.weekdays,
      monthly_mode: (s.monthly_mode === "nth_weekday" ? "nth_weekday" : "day_of_month") as "day_of_month" | "nth_weekday",
      start_offset_days: 1,
      ends_type: (s.ends_type === "count" && s.ends_count ? "count" : "never") as "never" | "count",
      ends_count: s.ends_type === "count" ? s.ends_count : null,
      included_hardware: mapIncluded(s.included_group_ids),
    }));

  // Export upcoming standalone (non-series) sessions as relative day offsets so importing them always lands in the future.
  const standaloneUpcoming = sessions
    .filter((s) => !s.cancelled && !s.series_id && Date.parse(s.ends_at) > now.getTime())
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .slice(0, 20)
    .map((s) => ({
      offset_days: dayDiff(today, berlinDay(s.starts_at, tz)),
      start_time: formatTime(s.starts_at, tz),
      end_time: formatTime(s.ends_at, tz),
      kind: s.kind,
      room: s.room,
      title: s.title,
      contact: s.contact,
      note: s.note,
      max_people: s.max_people,
      turn_minutes: s.turn_minutes,
      gap_minutes: s.gap_minutes,
      included_hardware: mapIncluded(s.included_group_ids),
      cancelled: false,
    }));

  return {
    schema: LAB_TEMPLATE_SCHEMA,
    exported_at: now.toISOString(),
    lab: {
      course_name: project.course_name,
      course_code: project.course_code ?? "",
      term_label: project.term_label ?? "",
      description: project.description ?? "",
      seats_per_turn: project.seats_per_turn,
      turn_minutes: project.turn_minutes,
      default_gap_minutes: project.default_gap_minutes ?? null,
      timezone: project.timezone,
      max_upcoming_bookings: project.max_upcoming_bookings,
      max_bookings_per_hardware: project.max_bookings_per_hardware ?? null,
      booking_window_days: project.booking_window_days,
      schedule_open_sessions_limit: project.schedule_open_sessions_limit,
      expected_students: project.expected_students ?? null,
      capacity_alerts_enabled: Boolean(project.capacity_alerts_enabled),
      notify_teammates: project.notify_teammates ?? true,
      teams_mode:
        project.teams_mode === "required" || project.teams_mode === "optional" ? project.teams_mode : "off",
      teams_max_size: project.teams_max_size ?? 4,
      teams_lock_on_book: project.teams_lock_on_book ?? true,
      waitlist_enabled: project.waitlist_enabled,
      session_types: project.session_types?.length ? project.session_types : ["Official session", "Optional slot"],
      schedule_intro: project.schedule_intro ?? "",
      schedule_end_enabled: Boolean(project.schedule_end_enabled),
      schedule_end_eyebrow: project.schedule_end_eyebrow ?? "",
      schedule_end_title: project.schedule_end_title ?? "",
      schedule_end_note: project.schedule_end_note ?? "",
      guide_intro: project.guide_intro ?? "",
      guide_key_points: project.guide_key_points ?? "",
      guide_extra_note: project.guide_extra_note,
      guide_faqs: rawFaqs,
      contact_note: project.contact_note,
    },
    hardware,
    holidays: holidays
      .filter((h) => h.end_date >= today)
      .slice(0, 30)
      .map((h) => ({
        label: h.label,
        start_offset_days: dayDiff(today, h.start_date),
        end_offset_days: Math.max(dayDiff(today, h.start_date), dayDiff(today, h.end_date)),
      })),
    recurring_series,
    sessions: standaloneUpcoming,
    sample_reservations: [],
  };
}
