#!/usr/bin/env node
/**
 * Idempotent local development seed for LabTurns multi-course workspaces.
 * Usage:
 *   node --env-file=.env.local scripts/seed-dev.mjs [--reset]
 *
 * Seeds:
 *   1. Physical lab workspace `robotics-lab-cham` with 2 internal courses:
 *      - `mro-m-1-f26` (MRO-M-1, domain-restricted, shared benches of 5)
 *      - `autsys-ws26-27` (AUTSYS, invite-only, solo Tumbller override via Option 1A!)
 *      Includes dynamic shared session, split-quota + 24h auto-release session,
 *      and overlapping official sessions demonstrating physical kit non-overlap.
 *   2. Standalone single-course lab `extra-sensor-lab` (SENS-101) so you can test
 *      the in-app Merge Lab Wizard (Admin → Advanced) or `npm run merge-labs`.
 */

import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY). Run with --env-file=.env.local.");
  process.exit(1);
}

// Safety guard: refuse to seed a non-local Supabase URL unless explicitly forced.
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:\d+)?/.test(SUPABASE_URL);
if (!isLocal && !process.argv.includes("--allow-remote")) {
  console.error(`Refusing to run dev seed against non-local Supabase URL (${SUPABASE_URL}).`);
  console.error("Switch .env.local to your local Supabase instance (http://127.0.0.1:54321) first.");
  process.exit(1);
}

const reset = process.argv.includes("--reset");
const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

const ACCOUNTS = [
  { email: "admin@th-deg.de", role: "Lab Admin (all courses & hardware) + Platform Admin" },
  { email: "prof.autsys@th-deg.de", role: "Course Staff · AUTSYS only (GDPR-isolated)" },
  { email: "student.mro@stud.th-deg.de", role: "Student · MRO-M-1" },
  { email: "student2.mro@stud.th-deg.de", role: "Student · MRO-M-1" },
  { email: "student.autsys@stud.th-deg.de", role: "Student · AUTSYS (invited)" },
  { email: "student2.autsys@stud.th-deg.de", role: "Student · AUTSYS (invited)" },
  { email: "student3.autsys@stud.th-deg.de", role: "Student · AUTSYS (invited)" },
];

function futureIsoDate(offsetDays) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function berlinTs(isoDay, hhmm) {
  // Use Europe/Berlin offset cleanly via Intl (CET +01:00 or CEST +02:00).
  const probe = new Date(`${isoDay}T${hhmm}:00Z`);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    timeZoneName: "shortOffset",
  }).formatToParts(probe);
  const rawOff = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT+1";
  const m = rawOff.match(/GMT([+-])(\d+)(?::(\d+))?/);
  const sign = m?.[1] ?? "+";
  const h = String(m?.[2] ?? "1").padStart(2, "0");
  const min = String(m?.[3] ?? "00").padStart(2, "0");
  return `${isoDay}T${hhmm}:00${sign}${h}:${min}`;
}

async function ensureUser(email) {
  const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  const existing = (list?.users ?? []).find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (existing) return existing.id;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: "dev-local-password-only",
  });
  if (error || !data.user) {
    throw new Error(`Failed creating auth user ${email}: ${error?.message ?? "unknown"}`);
  }
  return data.user.id;
}

async function main() {
  const { data: existingWs } = await admin
    .from("projects")
    .select("id")
    .eq("project_slug", "robotics-lab-cham")
    .maybeSingle();

  if (existingWs && !reset) {
    console.log("Local dev dataset (`robotics-lab-cham`) already exists. Pass --reset to recreate.");
    return;
  }

  if (reset) {
    const slugsToClean = ["robotics-lab-cham", "mro-m-1-f26", "autsys-ws26-27", "extra-sensor-lab"];
    const { data: oldProjs } = await admin
      .from("projects")
      .select("id")
      .in("project_slug", slugsToClean);
    for (const p of oldProjs ?? []) {
      await admin.from("projects").delete().eq("id", p.id);
    }
    const { data: oldCourses } = await admin
      .from("courses")
      .select("project_id")
      .in("slug", slugsToClean);
    for (const c of oldCourses ?? []) {
      await admin.from("projects").delete().eq("id", c.project_id);
    }
  }

  // 1. Ensure auth users + platform admin
  const userIds = {};
  for (const acc of ACCOUNTS) {
    userIds[acc.email] = await ensureUser(acc.email);
  }
  await admin.from("platform_admins").upsert({ email: "admin@th-deg.de" }, { onConflict: "email" });

  const deleteAfter = futureIsoDate(180);

  // 2. Create unified physical lab workspace `robotics-lab-cham`
  const { data: lab, error: labErr } = await admin
    .from("projects")
    .insert({
      project_slug: "robotics-lab-cham",
      course_name: "Robotics Lab — Campus Cham",
      course_code: "ROBLAB",
      term_label: "WS 26/27",
      status: "open",
      is_default: false,
      description: "Shared robotics teaching lab hosting MRO-M-1 and AUTSYS on one physical robot inventory.",
      institution_name: "Deggendorf Institute of Technology",
      lecturer_name: "Robotics Lab Team",
      coordinator_email: "admin@th-deg.de",
      timezone: "Europe/Berlin",
      retention_mode: "semester",
      delete_after: deleteAfter,
      access_mode: "domains",
      allowed_domains: ["stud.th-deg.de", "th-deg.de"],
      seats_per_turn: 5,
      turn_minutes: 60,
      default_gap_minutes: 0,
      max_upcoming_bookings: 4,
      max_bookings_per_hardware: 2,
      waitlist_enabled: true,
      borrowing_enabled: true,
      session_types: ["Official session", "Optional session", "Open practice"],
    })
    .select("id")
    .single();
  if (labErr || !lab) throw new Error(`Failed creating robotics-lab-cham: ${labErr?.message}`);

  // 3. Create 2 internal courses inside `robotics-lab-cham`
  const { data: mroCourse, error: mroErr } = await admin
    .from("courses")
    .insert({
      project_id: lab.id,
      slug: "mro-m-1-f26",
      name: "Advanced Methods in Control Engineering",
      code: "MRO-M-1",
      term_label: "WS 26/27",
      lecturer_name: "Prof. Dr. Control",
      coordinator_email: "admin@th-deg.de",
      description: "Inverted pendulum & Tumbller balance control experiments (shared benches of 5).",
      status: "open",
      access_mode: "domains",
      allowed_domains: ["stud.th-deg.de", "th-deg.de"],
      max_upcoming_bookings: 3,
      max_bookings_per_hardware: 2,
      delete_after: deleteAfter,
      sort: 0,
      created_by: "admin@th-deg.de",
    })
    .select("id")
    .single();
  if (mroErr || !mroCourse) throw new Error(`Failed creating MRO-M-1 course: ${mroErr?.message}`);

  const { data: autsysCourse, error: autErr } = await admin
    .from("courses")
    .insert({
      project_id: lab.id,
      slug: "autsys-ws26-27",
      name: "Autonomous Systems",
      code: "AUTSYS",
      term_label: "WS 26/27",
      lecturer_name: "Prof. Autonomous",
      coordinator_email: "prof.autsys@th-deg.de",
      description: "Autonomous navigation on Tumbller (1 robot/student) and Zeus Omni platforms.",
      status: "open",
      access_mode: "invite_only",
      private_schedule: false,
      max_upcoming_bookings: 3,
      max_bookings_per_hardware: 2,
      delete_after: deleteAfter,
      sort: 1,
      created_by: "admin@th-deg.de",
    })
    .select("id")
    .single();
  if (autErr || !autsysCourse) throw new Error(`Failed creating AUTSYS course: ${autErr?.message}`);

  // 4. Staff: Lab Admin (`course_id = null`) + GDPR-isolated Course Staff (`course_id = autsysCourse.id`)
  await admin.from("project_staff").insert([
    {
      project_id: lab.id,
      course_id: null,
      email: "admin@th-deg.de",
      added_by: "admin@th-deg.de",
      title: "Robotic Lab Engineer",
      room: "C120",
      show_on_contact: true,
    },
    {
      project_id: lab.id,
      course_id: autsysCourse.id,
      email: "prof.autsys@th-deg.de",
      added_by: "admin@th-deg.de",
      title: "AUTSYS Lecturer",
      room: "C118",
      show_on_contact: true,
    },
  ]);

  // 5. Invite AUTSYS students
  await admin.from("project_allowlist").insert([
    { project_id: lab.id, course_id: autsysCourse.id, email: "student.autsys@stud.th-deg.de" },
    { project_id: lab.id, course_id: autsysCourse.id, email: "student2.autsys@stud.th-deg.de" },
    { project_id: lab.id, course_id: autsysCourse.id, email: "student3.autsys@stud.th-deg.de" },
  ]);

  // 6. Single physical hardware inventory (shared + course-exclusive + Option 1A mode override!)
  const { data: pendulumGrp } = await admin
    .from("lab_groups")
    .insert({
      project_id: lab.id,
      name: "Pendulum cart · Labs 1–2",
      note: "Bring MATLAB/Simulink project on USB.",
      sort: 0,
      booking_mode: "seats",
      seats_per_turn: 5,
      max_team_size: 5,
      course_ids: [mroCourse.id],
    })
    .select("id")
    .single();

  const { data: tumbllerGrp } = await admin
    .from("lab_groups")
    .insert({
      project_id: lab.id,
      name: "Tumbller robot",
      note: "Shared physical fleet (6 robots). MRO books benches of 5; AUTSYS books 1 robot per student.",
      sort: 1,
      booking_mode: "seats",
      seats_per_turn: 5,
      max_team_size: 5,
      allow_unit_choice: true,
      course_ids: null, // Shared across ALL courses!
    })
    .select("id")
    .single();

  const { data: zeusGrp } = await admin
    .from("lab_groups")
    .insert({
      project_id: lab.id,
      name: "Zeus Omni",
      note: "ROS 2 omnidirectional rover (AUTSYS only).",
      sort: 2,
      booking_mode: "solo",
      seats_per_turn: 1,
      max_team_size: 2,
      course_ids: [autsysCourse.id],
    })
    .select("id")
    .single();

  // Option 1A override: AUTSYS books Tumbller as `solo` (1 person/unit), while MRO keeps default `seats` (5/bench)!
  await admin.from("lab_group_course_settings").insert({
    project_id: lab.id,
    lab_group_id: tumbllerGrp.id,
    course_id: autsysCourse.id,
    booking_mode: "solo",
    seats_per_turn: 1,
    max_team_size: 2,
  });

  // Physical kits
  await admin.from("kits").insert([
    ...Array.from({ length: 3 }, (_, i) => ({
      project_id: lab.id,
      lab_group_id: pendulumGrp.id,
      label: `Cart ${i + 1}`,
      asset_tag: `PC-0${i + 1}`,
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      project_id: lab.id,
      lab_group_id: tumbllerGrp.id,
      label: `Tumbller ${i + 1}`,
      asset_tag: `TB-0${i + 1}`,
      note: i < 2 ? "Upgraded IMU + LiPo pack" : "Standard sensor pack",
    })),
    ...Array.from({ length: 2 }, (_, i) => ({
      project_id: lab.id,
      lab_group_id: zeusGrp.id,
      label: `Zeus ${i + 1}`,
      asset_tag: `ZS-0${i + 1}`,
    })),
  ]);

  const { data: tumbllerKits } = await admin
    .from("kits")
    .select("id, label")
    .eq("lab_group_id", tumbllerGrp.id)
    .order("label");

  // 7. Create sessions demonstrating all modes:
  const daySharedDynamic = futureIsoDate(3);
  const daySharedQuota = futureIsoDate(5);
  const dayOverlapOfficial = futureIsoDate(7);
  const dayAutsysOnly = futureIsoDate(10);

  // Session 1: Dynamic Shared Optional (both courses share 6 Tumbllers freely)
  const { data: sSharedDyn } = await admin
    .from("sessions")
    .insert({
      project_id: lab.id,
      title: "Shared open lab (dynamic pool)",
      kind: "Optional session",
      room: "C120",
      contact: "Robotic Lab Engineer · admin@th-deg.de (C120)",
      note: "Open to MRO-M-1 and AUTSYS. All 6 Tumbllers are dynamically shared first come, first served.",
      starts_at: berlinTs(daySharedDynamic, "09:45"),
      ends_at: berlinTs(daySharedDynamic, "12:00"),
      turn_minutes: 60,
      gap_minutes: 0,
      course_ids: null,
    })
    .select("id")
    .single();

  // Session 2: Split Quota + 24h Auto-Release Shared Optional (3 MRO / 3 AUTSYS)
  const { data: sSharedQuota } = await admin
    .from("sessions")
    .insert({
      project_id: lab.id,
      title: "Shared practice (3/3 split · 24h auto-release)",
      kind: "Optional session",
      room: "C120",
      contact: "Robotic Lab Engineer · admin@th-deg.de (C120)",
      note: "Up to 3 Tumbllers reserved per course; unused quota opens to both courses 24 hours before start.",
      starts_at: berlinTs(daySharedQuota, "14:00"),
      ends_at: berlinTs(daySharedQuota, "16:00"),
      turn_minutes: 60,
      gap_minutes: 0,
      course_ids: null,
    })
    .select("id")
    .single();

  await admin.from("session_hardware_quotas").insert([
    {
      project_id: lab.id,
      session_id: sSharedQuota.id,
      lab_group_id: tumbllerGrp.id,
      course_id: mroCourse.id,
      max_units: 3,
      release_before_hours: 24,
    },
    {
      project_id: lab.id,
      session_id: sSharedQuota.id,
      lab_group_id: tumbllerGrp.id,
      course_id: autsysCourse.id,
      max_units: 3,
      release_before_hours: 24,
    },
  ]);

  // Session 3A & 3B: Overlapping Official sessions on same day & window (each capped at 3 Tumbllers!)
  const { data: sMroOfficial } = await admin
    .from("sessions")
    .insert({
      project_id: lab.id,
      title: "MRO-M-1 Official Lab",
      kind: "Official session",
      room: "C120 (North)",
      starts_at: berlinTs(dayOverlapOfficial, "09:45"),
      ends_at: berlinTs(dayOverlapOfficial, "11:45"),
      turn_minutes: 60,
      gap_minutes: 0,
      course_ids: [mroCourse.id],
    })
    .select("id")
    .single();

  const { data: sAutsysOfficial } = await admin
    .from("sessions")
    .insert({
      project_id: lab.id,
      title: "AUTSYS Official Lab",
      kind: "Official session",
      room: "C120 (South)",
      starts_at: berlinTs(dayOverlapOfficial, "09:45"),
      ends_at: berlinTs(dayOverlapOfficial, "11:45"),
      turn_minutes: 60,
      gap_minutes: 0,
      course_ids: [autsysCourse.id],
    })
    .select("id")
    .single();

  await admin.from("session_hardware_quotas").insert([
    {
      project_id: lab.id,
      session_id: sMroOfficial.id,
      lab_group_id: tumbllerGrp.id,
      course_id: null,
      max_units: 3,
      release_before_hours: null,
    },
    {
      project_id: lab.id,
      session_id: sAutsysOfficial.id,
      lab_group_id: tumbllerGrp.id,
      course_id: null,
      max_units: 3,
      release_before_hours: null,
    },
  ]);

  // Session 4: Standalone AUTSYS official session
  await admin.from("sessions").insert({
    project_id: lab.id,
    title: "AUTSYS Navigation Assessment",
    kind: "Official session",
    room: "C120",
    starts_at: berlinTs(dayAutsysOnly, "14:00"),
    ends_at: berlinTs(dayAutsysOnly, "17:00"),
    turn_minutes: 90,
    gap_minutes: 0,
    course_ids: [autsysCourse.id],
    included_group_ids: [tumbllerGrp.id, zeusGrp.id],
  });

  // 8. Seed realistic bookings across both courses (using service-role direct inserts matching RPC invariants)
  async function bookTurn(sessionId, kitId, slotStartIso, userId, courseId, letter, kind, seats, openToJoin) {
    const { data: turn } = await admin
      .from("turns")
      .select("id")
      .eq("session_id", sessionId)
      .eq("kit_id", kitId)
      .eq("starts_at", slotStartIso)
      .single();
    if (!turn) return;
    await admin.from("turns").update({ letter }).eq("id", turn.id);
    await admin.from("bookings").insert({
      turn_id: turn.id,
      project_id: lab.id,
      course_id: courseId,
      user_id: userId,
      kind,
      seats,
      open_to_join: openToJoin,
      status: "active",
    });
    await admin
      .from("project_members")
      .insert({ project_id: lab.id, course_id: courseId, user_id: userId })
      .then(() => {});
  }

  const slot1 = berlinTs(daySharedDynamic, "09:45");
  await bookTurn(sSharedDyn.id, tumbllerKits[0].id, slot1, userIds["student.mro@stud.th-deg.de"], mroCourse.id, "A", "team", 2, true);
  await bookTurn(sSharedDyn.id, tumbllerKits[1].id, slot1, userIds["student.autsys@stud.th-deg.de"], autsysCourse.id, "B", "solo", 1, false);
  await bookTurn(sSharedDyn.id, tumbllerKits[2].id, slot1, userIds["student2.autsys@stud.th-deg.de"], autsysCourse.id, "C", "solo", 1, false);

  const slot2 = berlinTs(daySharedQuota, "14:00");
  await bookTurn(sSharedQuota.id, tumbllerKits[0].id, slot2, userIds["student2.mro@stud.th-deg.de"], mroCourse.id, "A", "team", 3, true);
  await bookTurn(sSharedQuota.id, tumbllerKits[1].id, slot2, userIds["student.autsys@stud.th-deg.de"], autsysCourse.id, "B", "solo", 1, false);

  const slot3 = berlinTs(dayOverlapOfficial, "09:45");
  await bookTurn(sMroOfficial.id, tumbllerKits[0].id, slot3, userIds["student2.mro@stud.th-deg.de"], mroCourse.id, "A", "team", 2, true);
  await bookTurn(sAutsysOfficial.id, tumbllerKits[1].id, slot3, userIds["student3.autsys@stud.th-deg.de"], autsysCourse.id, "B", "solo", 1, false);

  // 9. Second standalone single-course lab `extra-sensor-lab` for testing Merge Lab Wizard & CLI!
  const { data: extraLab, error: extraErr } = await admin
    .from("projects")
    .insert({
      project_slug: "extra-sensor-lab",
      course_name: "Embedded Sensors & Perception",
      course_code: "SENS-101",
      term_label: "WS 26/27",
      status: "open",
      is_default: false,
      description: "Standalone single-course lab ready to test merging into Robotics Lab in Admin → Advanced.",
      institution_name: "Deggendorf Institute of Technology",
      coordinator_email: "admin@th-deg.de",
      timezone: "Europe/Berlin",
      retention_mode: "semester",
      delete_after: deleteAfter,
      access_mode: "open",
      seats_per_turn: 2,
      turn_minutes: 60,
      default_gap_minutes: 0,
    })
    .select("id")
    .single();
  if (extraErr || !extraLab) throw new Error(`Failed creating extra-sensor-lab: ${extraErr?.message}`);

  await admin.from("project_staff").insert({
    project_id: extraLab.id,
    course_id: null,
    email: "admin@th-deg.de",
    added_by: "admin@th-deg.de",
    title: "Lab Coordinator",
  });

  const { data: extraTumbller } = await admin
    .from("lab_groups")
    .insert({
      project_id: extraLab.id,
      name: "Tumbller robot",
      sort: 0,
      booking_mode: "solo",
      seats_per_turn: 1,
      max_team_size: 2,
    })
    .select("id")
    .single();

  const { data: extraLidar } = await admin
    .from("lab_groups")
    .insert({
      project_id: extraLab.id,
      name: "LiDAR Calibration Rig",
      sort: 1,
      booking_mode: "seats",
      seats_per_turn: 2,
      max_team_size: 2,
    })
    .select("id")
    .single();

  await admin.from("kits").insert([
    { project_id: extraLab.id, lab_group_id: extraTumbller.id, label: "Tumbller 1" },
    { project_id: extraLab.id, lab_group_id: extraTumbller.id, label: "Tumbller 2" },
    { project_id: extraLab.id, lab_group_id: extraLidar.id, label: "LiDAR 1" },
  ]);

  const extraDay = futureIsoDate(8);
  const { data: extraSess } = await admin
    .from("sessions")
    .insert({
      project_id: extraLab.id,
      title: "Sensor Calibration Lab",
      kind: "Official session",
      room: "C122",
      starts_at: berlinTs(extraDay, "10:00"),
      ends_at: berlinTs(extraDay, "12:00"),
      turn_minutes: 60,
      gap_minutes: 0,
    })
    .select("id")
    .single();

  const { data: extraTurn } = await admin
    .from("turns")
    .select("id")
    .eq("session_id", extraSess.id)
    .eq("starts_at", berlinTs(extraDay, "10:00"))
    .limit(1)
    .single();

  if (extraTurn) {
    await admin.from("turns").update({ letter: "A" }).eq("id", extraTurn.id);
    await admin.from("bookings").insert({
      turn_id: extraTurn.id,
      project_id: extraLab.id,
      user_id: userIds["student.mro@stud.th-deg.de"],
      kind: "solo",
      seats: 1,
      open_to_join: false,
      status: "active",
    });
  }

  console.log("Seeded LabTurns local multi-course test environment successfully!");
  console.log("  Workspace: /robotics-lab-cham (MRO-M-1: /mro-m-1-f26, AUTSYS: /autsys-ws26-27)");
  console.log("  Mergeable lab: /extra-sensor-lab (SENS-101)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
