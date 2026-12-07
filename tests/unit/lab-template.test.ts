import { describe, expect, it } from "vitest";
import {
  buildExportTemplate,
  LAB_TEMPLATE_SCHEMA,
  labTemplateSchema,
  MAX_TEMPLATE_BYTES,
  parseLabTemplate,
} from "@/lib/lab-template";
import rawSandboxTemplate from "@/lib/sandbox-template.json";

describe("lab template export & import", () => {
  it("validates the built-in official sandbox-template.json cleanly", () => {
    const parsed = labTemplateSchema.parse(rawSandboxTemplate);
    expect(parsed.schema).toBe(LAB_TEMPLATE_SCHEMA);
    expect(parsed.hardware.length).toBeGreaterThanOrEqual(3);
    expect(parsed.sessions.length).toBeGreaterThanOrEqual(2);
    expect(parsed.recurring_series.length).toBeGreaterThanOrEqual(1);
    expect(parsed.sample_reservations.length).toBeGreaterThan(0);
    // Every sample reservation index points to a valid session, hardware group, and unit
    const distinctSlots = new Set<string>();
    for (const r of parsed.sample_reservations) {
      expect(parsed.sessions[r.session_index]).toBeDefined();
      expect(parsed.hardware[r.hardware_index]?.units[r.kit_index]).toBeDefined();
      distinctSlots.add(`${r.session_index}:${r.slot_index}`);
    }
    // Enough distinct booked slots to demonstrate Admin → Bookings pagination (> DEFAULT_ADMIN_PAGE_SIZE = 10)
    expect(distinctSlots.size).toBeGreaterThan(10);
  });

  it("round-trips an exported lab through JSON without leaking personal data", () => {
    const now = new Date("2026-12-06T12:00:00Z");
    const exported = buildExportTemplate(
      {
        course_name: "Control Lab",
        course_code: "ROB-101",
        term_label: "Fall 2026",
        description: "Shared hardware lab",
        seats_per_turn: 5,
        turn_minutes: 60,
        timezone: "Europe/Berlin",
        max_upcoming_bookings: 2,
        max_bookings_per_hardware: 1,
        booking_window_days: 14,
        schedule_open_sessions_limit: 8,
        waitlist_enabled: true,
        session_types: ["official", "optional"],
        schedule_intro: "Pick a slot",
        schedule_end_enabled: false,
        schedule_end_eyebrow: "",
        schedule_end_title: "",
        schedule_end_note: "",
        guide_intro: "How to book",
        guide_key_points: "Rule: Be on time",
        guide_extra_note: null,
        guide_faqs: [{ q: "Walk-ins?", a: "Yes." }],
        contact_note: "Room B2.14",
      },
      [
        { id: "g1", name: "Robot · Labs 1–2", sort: 1, note: "Check battery", seats_per_turn: 3 },
        { id: "g2", name: "Lab visit · No hardware", sort: 2, note: null, seats_per_turn: 20 },
      ],
      [
        { lab_group_id: "g1", label: "Robot 1", available: true },
        { lab_group_id: "g1", label: "Robot 2", available: false }, // out-of-service excluded
        { lab_group_id: "g2", label: "Visit 1", available: true },
      ],
      [
        {
          title: "Weekly Lab",
          kind: "official",
          start_time: "09:45:00",
          end_time: "12:45:00",
          room: "B2.14",
          contact: "Tutor",
          note: null,
          turn_minutes: 60,
          gap_minutes: 0,
          max_people: null,
          freq: "weekly",
          interval_n: 1,
          weekdays: [3],
          monthly_mode: "day_of_month",
          ends_type: "never",
          ends_count: null,
          active: true,
        },
      ],
      [
        {
          starts_at: "2026-12-09T08:45:00Z",
          ends_at: "2026-12-09T11:45:00Z",
          kind: "official",
          room: "B2.14",
          title: "Kickoff",
          contact: null,
          note: null,
          max_people: 20,
          turn_minutes: 60,
          gap_minutes: 0,
          series_id: null,
          cancelled: false,
        },
        {
          // Past session should be excluded
          starts_at: "2026-12-01T08:45:00Z",
          ends_at: "2026-12-01T11:45:00Z",
          kind: "official",
          room: "B2.14",
          title: "Old",
          contact: null,
          note: null,
          max_people: null,
          turn_minutes: 60,
          gap_minutes: 0,
          series_id: null,
          cancelled: false,
        },
      ],
      now,
    );

    const json = JSON.stringify(exported);
    const parsed = parseLabTemplate(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.template.lab.max_bookings_per_hardware).toBe(1);
    expect(parsed.template.hardware[0].units).toEqual(["Robot 1"]);
    expect(parsed.template.hardware.map((h) => h.seats_per_turn)).toEqual([3, 20]);
    expect(parsed.template.recurring_series[0].start_time).toBe("09:45");
    expect(parsed.template.sessions).toHaveLength(1);
    expect(parsed.template.sessions[0].offset_days).toBe(3);
    // Privacy check: no domain restriction or coordinator email in exported template
    expect(json).not.toContain("allowed_domains");
    expect(json).not.toContain("coordinator_email");
  });

  it("accepts ISO Sunday (7) in recurring weekdays and normalises legacy 0 to 7", () => {
    const withSunday = {
      schema: LAB_TEMPLATE_SCHEMA,
      lab: { course_name: "Weekend Lab" },
      recurring_series: [
        {
          start_time: "10:00",
          end_time: "12:00",
          freq: "weekly",
          weekdays: [6, 7],
        },
        {
          start_time: "13:00",
          end_time: "15:00",
          freq: "weekly",
          weekdays: [0, 2],
        },
      ],
    };
    const res = parseLabTemplate(JSON.stringify(withSunday));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.template.recurring_series[0].weekdays).toEqual([6, 7]);
    expect(res.template.recurring_series[1].weekdays).toEqual([2, 7]);
  });

  it("rejects malformed, oversized, or wrong-schema template JSON", () => {
    expect(parseLabTemplate("").ok).toBe(false);
    expect(parseLabTemplate("{not json").ok).toBe(false);
    expect(parseLabTemplate(JSON.stringify({ schema: "wrong" })).ok).toBe(false);
    expect(parseLabTemplate("x".repeat(MAX_TEMPLATE_BYTES + 1)).ok).toBe(false);
  });

  it("carries included_hardware names through export & import and showcases full sandbox features", () => {
    const now = new Date("2026-12-06T12:00:00Z");
    const exported = buildExportTemplate(
      {
        course_name: "Demo Lab",
        course_code: "DEM-1",
        term_label: null,
        description: null,
        seats_per_turn: 5,
        turn_minutes: 60,
        timezone: "Europe/Berlin",
        max_upcoming_bookings: null,
        booking_window_days: null,
        schedule_open_sessions_limit: 10,
        waitlist_enabled: true,
        schedule_intro: null,
        guide_intro: null,
        guide_key_points: null,
        guide_extra_note: null,
        guide_faqs: [],
        contact_note: null,
      },
      [
        { id: "g-robot", name: "Robot", sort: 1, note: null, seats_per_turn: 4 },
        { id: "g-visit", name: "Lab visit", sort: 2, note: null, seats_per_turn: 10 },
      ],
      [
        { lab_group_id: "g-robot", label: "R1", available: true },
        { lab_group_id: "g-visit", label: "V1", available: true },
      ],
      [
        {
          title: "Visit Series",
          kind: "guided visit",
          start_time: "14:00:00",
          end_time: "16:00:00",
          room: null,
          contact: null,
          note: null,
          turn_minutes: 60,
          gap_minutes: 0,
          max_people: null,
          freq: "weekly",
          interval_n: 1,
          weekdays: [4],
          monthly_mode: "day_of_month",
          ends_type: "never",
          ends_count: null,
          active: true,
          included_group_ids: ["g-visit"],
        },
      ],
      [
        {
          starts_at: "2026-12-09T09:00:00Z",
          ends_at: "2026-12-09T11:00:00Z",
          kind: "official",
          room: null,
          title: "Robot Only",
          contact: null,
          note: null,
          max_people: null,
          turn_minutes: 60,
          gap_minutes: 15,
          series_id: null,
          cancelled: false,
          included_group_ids: ["g-robot"],
        },
      ],
      now,
    );
    expect(exported.recurring_series[0].included_hardware).toEqual(["Lab visit"]);
    expect(exported.sessions[0].included_hardware).toEqual(["Robot"]);

    const parsed = parseLabTemplate(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.template.recurring_series[0].included_hardware).toEqual(["Lab visit"]);
    expect(parsed.template.sessions[0].included_hardware).toEqual(["Robot"]);

    // Verify sandbox-template.json exercises out-of-service units, distinct group sizes, hardware restrictions, and cancelled state.
    const sandbox = labTemplateSchema.parse(rawSandboxTemplate);
    expect(new Set(sandbox.hardware.map((h) => h.seats_per_turn)).size).toBeGreaterThanOrEqual(3);
    expect(sandbox.hardware.some((h) => h.unavailable_units.length > 0)).toBe(true);
    expect(sandbox.sessions.some((s) => (s.included_hardware?.length ?? 0) > 0)).toBe(true);
    expect(sandbox.sessions.some((s) => s.cancelled)).toBe(true);
  });
});
