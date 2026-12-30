/**
 * Unified Physical Lab (`projects`) -> Internal Courses (`courses`) end-to-end DB & RLS tests:
 *  - Top-level slug uniqueness across projects, courses, and previous_slugs
 *  - Option 1A per-course hardware booking mode / bench size overrides (`lab_group_course_settings`)
 *  - Option 2A single-course benches (`group_other_course`)
 *  - Option 3C `public_schedule` flags (`is_other_course`, `physically_busy`, `quota_remaining`, `quota_release_at`, `is_shared_session`)
 *  - Overlapping separate sessions sharing physical kits (physical non-overlap + cross-session bench letters)
 *  - Option 4A per-course hardware quotas & timed auto-release (`release_before_hours`)
 *  - Student enrolled in both courses (separate per-course caps + global overlap guard)
 *  - Course Staff GDPR isolation (RLS blocks reading/mutating other courses)
 *  - `purge_course_data` (archives Course A PII while keeping physical hardware & Course B intact)
 *  - `convert_project_to_multi_course`, `preview_merge_projects`, and `merge_projects_into_courses` (zero cancelled bookings, both URLs kept)
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import type { Database } from "@/lib/database.types";

type Client = SupabaseClient<Database>;

function localKeys(): { url: string; publishable: string; secret: string } | null {
  try {
    const out = execSync("npx supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString();
    const s = JSON.parse(out.slice(out.indexOf("{")));
    return { url: s.API_URL, publishable: s.PUBLISHABLE_KEY, secret: s.SECRET_KEY };
  } catch {
    return null;
  }
}

const keys = localKeys();
const run = keys ? describe : describe.skip;
const tag = Math.random().toString(36).slice(2, 8);
const password = `pw-${tag}-Lab!987`;

function futureWindow(offsetHours: number, durationHours = 2): { startsAt: string; endsAt: string } {
  const base = new Date(Date.now() + offsetHours * 3600_000);
  base.setUTCMinutes(0, 0, 0);
  const end = new Date(base.getTime() + durationHours * 3600_000);
  return { startsAt: base.toISOString(), endsAt: end.toISOString() };
}

run("lab courses, quotas, GDPR staff isolation & merge (database)", () => {
  let service: Client;
  const users: { id: string; email: string; client: Client }[] = [];
  const createdProjects: string[] = [];

  let labId = "";
  let courseMroId = "";
  let courseAutId = "";
  let grpTumbllerId = "";
  let grpZeusId = "";
  let sessSharedId = "";
  let sessSharedStart = "";
  let sessQuotaHardId = "";
  let sessQuotaHardStart = "";
  let sessQuotaReleaseId = "";
  let sessQuotaReleaseStart = "";
  let sessOverlapAId = "";
  let sessOverlapBId = "";
  let sessOverlapStart = "";

  let labAdmin: { id: string; email: string; client: Client };
  let autStaff: { id: string; email: string; client: Client };
  let mroStu1: { id: string; email: string; client: Client };
  let mroStu2: { id: string; email: string; client: Client };
  let autStu1: { id: string; email: string; client: Client };
  let autStu2: { id: string; email: string; client: Client };
  let autStu3: { id: string; email: string; client: Client };
  let dualStu: { id: string; email: string; client: Client };

  async function makeUser(name: string) {
    const email = `lc-${name}-${tag}@stud.th-deg.de`;
    const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) throw error ?? new Error("createUser failed");
    const client = createClient<Database>(keys!.url, keys!.publishable, { auth: { persistSession: false } });
    const { error: signErr } = await client.auth.signInWithPassword({ email, password });
    if (signErr) throw signErr;
    const u = { id: data.user.id, email, client };
    users.push(u);
    return u;
  }

  beforeAll(async () => {
    service = createClient<Database>(keys!.url, keys!.secret, { auth: { persistSession: false } });

    [labAdmin, autStaff, mroStu1, mroStu2, autStu1, autStu2, autStu3, dualStu] = await Promise.all([
      makeUser("labadmin"),
      makeUser("autstaff"),
      makeUser("mro1"),
      makeUser("mro2"),
      makeUser("aut1"),
      makeUser("aut2"),
      makeUser("aut3"),
      makeUser("dual"),
    ]);

    // 1. Create physical lab workspace
    const { data: lab, error: labErr } = await service
      .from("projects")
      .insert({
        project_slug: `ws-lab-${tag}`,
        course_name: "Test Robotics Lab",
        course_code: "ROBLAB",
        term_label: "WS26",
        status: "open",
        access_mode: "domains",
        allowed_domains: ["stud.th-deg.de"],
        seats_per_turn: 5,
        turn_minutes: 60,
        delete_after: "2099-01-01",
      })
      .select("id")
      .single();
    if (labErr || !lab) throw labErr ?? new Error("lab insert failed");
    labId = lab.id;
    createdProjects.push(labId);

    // 2. Create 2 courses: MRO (domain, cap 1 upcoming) & AUTSYS (invite-only, cap 1 upcoming)
    const { data: cMro, error: eMro } = await service
      .from("courses")
      .insert({
        project_id: labId,
        slug: `mro-${tag}`,
        name: "Control Engineering",
        code: "MRO",
        status: "open",
        access_mode: "domains",
        allowed_domains: ["stud.th-deg.de"],
        max_upcoming_bookings: 10,
        max_bookings_per_hardware: 10,
      })
      .select("id")
      .single();
    if (eMro || !cMro) throw eMro;
    courseMroId = cMro.id;

    const { data: cAut, error: eAut } = await service
      .from("courses")
      .insert({
        project_id: labId,
        slug: `aut-${tag}`,
        name: "Autonomous Systems",
        code: "AUT",
        status: "open",
        access_mode: "invite_only",
        max_upcoming_bookings: 10,
        max_bookings_per_hardware: 10,
      })
      .select("id")
      .single();
    if (eAut || !cAut) throw eAut;
    courseAutId = cAut.id;

    // 3. Staff & invite list
    await service.from("project_staff").insert([
      { project_id: labId, course_id: null, email: labAdmin.email },
      { project_id: labId, course_id: courseAutId, email: autStaff.email },
    ]);
    await service.from("project_allowlist").insert([
      { project_id: labId, course_id: courseAutId, email: autStu1.email },
      { project_id: labId, course_id: courseAutId, email: autStu2.email },
      { project_id: labId, course_id: courseAutId, email: autStu3.email },
      { project_id: labId, course_id: courseAutId, email: dualStu.email },
    ]);

    // 4. Hardware: Tumbller (4 units, shared, default seats=5, AUTSYS override=solo!) + Zeus (2 units, AUTSYS only)
    const { data: gT } = await service
      .from("lab_groups")
      .insert({ project_id: labId, name: "Tumbller", sort: 0, booking_mode: "seats", seats_per_turn: 5, course_ids: null })
      .select("id")
      .single();
    grpTumbllerId = gT!.id;

    const { data: gZ } = await service
      .from("lab_groups")
      .insert({ project_id: labId, name: "Zeus", sort: 1, booking_mode: "solo", seats_per_turn: 1, course_ids: [courseAutId] })
      .select("id")
      .single();
    grpZeusId = gZ!.id;

    await service.from("lab_group_course_settings").insert({
      project_id: labId,
      lab_group_id: grpTumbllerId,
      course_id: courseAutId,
      booking_mode: "solo",
      seats_per_turn: 1,
      max_team_size: 2,
    });

    await service.from("kits").insert([
      { project_id: labId, lab_group_id: grpTumbllerId, label: "Tumbller 1" },
      { project_id: labId, lab_group_id: grpTumbllerId, label: "Tumbller 2" },
      { project_id: labId, lab_group_id: grpTumbllerId, label: "Tumbller 3" },
      { project_id: labId, lab_group_id: grpTumbllerId, label: "Tumbller 4" },
      { project_id: labId, lab_group_id: grpZeusId, label: "Zeus 1" },
      { project_id: labId, lab_group_id: grpZeusId, label: "Zeus 2" },
    ]);

    // 5. Sessions
    const wShared = futureWindow(48, 1);
    sessSharedStart = wShared.startsAt;
    const { data: s1 } = await service
      .from("sessions")
      .insert({ project_id: labId, starts_at: wShared.startsAt, ends_at: wShared.endsAt, kind: "optional", turn_minutes: 60, gap_minutes: 0, course_ids: null })
      .select("id")
      .single();
    sessSharedId = s1!.id;

    // Hard quota split (2 MRO / 2 AUT, starts in 96h with 24h release -> still locked!)
    const wHard = futureWindow(96, 1);
    sessQuotaHardStart = wHard.startsAt;
    const { data: s2 } = await service
      .from("sessions")
      .insert({ project_id: labId, starts_at: wHard.startsAt, ends_at: wHard.endsAt, kind: "optional", turn_minutes: 60, gap_minutes: 0, course_ids: null })
      .select("id")
      .single();
    sessQuotaHardId = s2!.id;
    await service.from("session_hardware_quotas").insert([
      { project_id: labId, session_id: sessQuotaHardId, lab_group_id: grpTumbllerId, course_id: courseMroId, max_units: 2, release_before_hours: 24 },
      { project_id: labId, session_id: sessQuotaHardId, lab_group_id: grpTumbllerId, course_id: courseAutId, max_units: 2, release_before_hours: 24 },
    ]);

    // Auto-released quota session (starts in 4h with 24h release -> already released!)
    const wRel = futureWindow(4, 1);
    sessQuotaReleaseStart = wRel.startsAt;
    const { data: s3 } = await service
      .from("sessions")
      .insert({ project_id: labId, starts_at: wRel.startsAt, ends_at: wRel.endsAt, kind: "optional", turn_minutes: 60, gap_minutes: 0, course_ids: null })
      .select("id")
      .single();
    sessQuotaReleaseId = s3!.id;
    await service.from("session_hardware_quotas").insert([
      { project_id: labId, session_id: sessQuotaReleaseId, lab_group_id: grpTumbllerId, course_id: courseMroId, max_units: 1, release_before_hours: 24 },
      { project_id: labId, session_id: sessQuotaReleaseId, lab_group_id: grpTumbllerId, course_id: courseAutId, max_units: 1, release_before_hours: 24 },
    ]);

    // Overlapping separate sessions on same physical Tumbller fleet (each 120h out)
    const wOv = futureWindow(120, 1);
    sessOverlapStart = wOv.startsAt;
    const { data: sA } = await service
      .from("sessions")
      .insert({ project_id: labId, starts_at: wOv.startsAt, ends_at: wOv.endsAt, kind: "official", turn_minutes: 60, gap_minutes: 0, course_ids: [courseMroId] })
      .select("id")
      .single();
    const { data: sB } = await service
      .from("sessions")
      .insert({ project_id: labId, starts_at: wOv.startsAt, ends_at: wOv.endsAt, kind: "official", turn_minutes: 60, gap_minutes: 0, course_ids: [courseAutId] })
      .select("id")
      .single();
    sessOverlapAId = sA!.id;
    sessOverlapBId = sB!.id;
  });

  afterAll(async () => {
    for (const u of users) await service.auth.admin.deleteUser(u.id);
    for (const id of createdProjects) await service.from("projects").delete().eq("id", id);
  });

  it("enforces top-level slug uniqueness across projects and courses", async () => {
    // Colliding course slug with existing project slug fails
    const { error: e1 } = await service.from("courses").insert({
      project_id: labId,
      slug: `ws-lab-${tag}`,
      name: "Duplicate",
      code: "DUP",
    });
    expect(e1?.message).toContain("project_code_taken");

    // Colliding project slug with existing course slug fails
    const { error: e2 } = await service.from("projects").insert({
      project_slug: `mro-${tag}`,
      course_name: "Dup Project",
      course_code: "DP",
      term_label: "T",
      delete_after: "2099-01-01",
    });
    expect(e2?.message).toContain("project_code_taken");

    // Self-update of a course's own row succeeds
    const { error: e3 } = await service.from("courses").update({ name: "Control Engineering Updated" }).eq("id", courseMroId);
    expect(e3).toBeNull();
  });

  it("applies Option 1A overrides & Option 2A single-course benches & Option 3C schedule flags", async () => {
    // MRO student books 2 seats on Tumbller Group A (shared bench of 5)
    const { error: mroBookErr } = await mroStu1.client.rpc("book_group", {
      p_session_id: sessSharedId,
      p_starts_at: sessSharedStart,
      p_letter: "A",
      p_group_id: grpTumbllerId,
      p_kind: "team",
      p_seats: 2,
      p_open: true,
      p_course_id: courseMroId,
    });
    expect(mroBookErr).toBeNull();

    // Option 1A: AUTSYS student trying to book 2 seats on Tumbller (solo override!) must fail with invalid_seats
    const { error: soloViolation } = await autStu1.client.rpc("book_group", {
      p_session_id: sessSharedId,
      p_starts_at: sessSharedStart,
      p_letter: "B",
      p_group_id: grpTumbllerId,
      p_kind: "team",
      p_seats: 2,
      p_open: false,
      p_course_id: courseAutId,
    });
    expect(soloViolation?.message).toContain("invalid_seats");

    // Option 2A: AUTSYS student trying to join MRO's open Group A bench fails with group_other_course!
    const { error: crossBenchErr } = await autStu1.client.rpc("book_group", {
      p_session_id: sessSharedId,
      p_starts_at: sessSharedStart,
      p_letter: "A",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    expect(crossBenchErr?.message).toContain("group_other_course");

    // AUTSYS student books Group B as solo (1 seat) on Tumbller -> succeeds!
    const { error: autBookErr } = await autStu1.client.rpc("book_group", {
      p_session_id: sessSharedId,
      p_starts_at: sessSharedStart,
      p_letter: "B",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    expect(autBookErr).toBeNull();

    // Option 3C: public_schedule for AUTSYS sees Group A as `is_other_course = true`, Tumbller as `booking_mode = 'solo'`, `seats_total = 1`, `is_shared_session = true`!
    const { data: autSched, error: schedErr } = await autStu1.client.rpc("public_schedule", {
      p_project_id: labId,
      p_from: new Date(Date.parse(sessSharedStart) - 3600_000).toISOString(),
      p_to: new Date(Date.parse(sessSharedStart) + 7200_000).toISOString(),
      p_course_id: courseAutId,
    });
    expect(schedErr).toBeNull();
    const tumbRows = (autSched ?? []).filter((r) => r.session_id === sessSharedId && r.lab_group_id === grpTumbllerId);
    const groupA = tumbRows.find((r) => r.letter === "A");
    const groupB = tumbRows.find((r) => r.letter === "B");
    expect(groupA?.is_other_course).toBe(true);
    expect(groupA?.is_shared_session).toBe(true);
    expect(groupB?.is_other_course).toBe(false);
    expect(groupB?.booking_mode).toBe("solo");
    expect(groupB?.seats_total).toBe(1);

    // MRO schedule should NOT show AUTSYS-exclusive Zeus hardware!
    const { data: mroSched } = await mroStu1.client.rpc("public_schedule", {
      p_project_id: labId,
      p_from: new Date(Date.parse(sessSharedStart) - 3600_000).toISOString(),
      p_to: new Date(Date.parse(sessSharedStart) + 7200_000).toISOString(),
      p_course_id: courseMroId,
    });
    expect((mroSched ?? []).some((r) => r.lab_group_id === grpZeusId)).toBe(false);

    // Uninvited student trying to book AUTSYS fails with invite_required!
    const { error: uninvErr } = await mroStu2.client.rpc("book_group", {
      p_session_id: sessSharedId,
      p_starts_at: sessSharedStart,
      p_letter: "C",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    expect(uninvErr?.message).toContain("invite_required");
  });

  it("enforces Option 4A hard per-course quotas and timed auto-release", async () => {
    // Hard quota session (2 AUTSYS max, 96h away, release 24h before): 2 AUTSYS bookings succeed, 3rd hits hardware_quota_full!
    const { error: q1 } = await autStu1.client.rpc("book_group", {
      p_session_id: sessQuotaHardId,
      p_starts_at: sessQuotaHardStart,
      p_letter: "A",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    const { error: q2 } = await autStu2.client.rpc("book_group", {
      p_session_id: sessQuotaHardId,
      p_starts_at: sessQuotaHardStart,
      p_letter: "B",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    expect(q1).toBeNull();
    expect(q2).toBeNull();

    const { error: q3 } = await autStu3.client.rpc("book_group", {
      p_session_id: sessQuotaHardId,
      p_starts_at: sessQuotaHardStart,
      p_letter: "C",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    expect(q3?.message).toContain("hardware_quota_full");

    // Meanwhile MRO can still book its reserved 2 units!
    const { error: qMro } = await mroStu1.client.rpc("book_group", {
      p_session_id: sessQuotaHardId,
      p_starts_at: sessQuotaHardStart,
      p_letter: "C",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: true,
      p_course_id: courseMroId,
    });
    expect(qMro).toBeNull();

    // Auto-released quota session (1 AUTSYS max, starts in 4h, release 24h before -> already released!): 2 AUTSYS bookings BOTH succeed!
    const { error: r1 } = await autStu1.client.rpc("book_group", {
      p_session_id: sessQuotaReleaseId,
      p_starts_at: sessQuotaReleaseStart,
      p_letter: "A",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    const { error: r2 } = await autStu2.client.rpc("book_group", {
      p_session_id: sessQuotaReleaseId,
      p_starts_at: sessQuotaReleaseStart,
      p_letter: "B",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    expect(r1).toBeNull();
    expect(r2).toBeNull();
  });

  it("prevents double-booking physical kits across overlapping separate sessions and enforces cross-session overlap for dual-course students", async () => {
    // MRO student books 1 unit in Session A (overlapping window)
    const { error: o1 } = await mroStu1.client.rpc("book_group", {
      p_session_id: sessOverlapAId,
      p_starts_at: sessOverlapStart,
      p_letter: "A",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: true,
      p_course_id: courseMroId,
    });
    expect(o1).toBeNull();

    // AUTSYS public_schedule on Session B sees 1 physical kit marked `physically_busy = true`!
    const { data: ovSched } = await autStu1.client.rpc("public_schedule", {
      p_project_id: labId,
      p_from: new Date(Date.parse(sessOverlapStart) - 3600_000).toISOString(),
      p_to: new Date(Date.parse(sessOverlapStart) + 7200_000).toISOString(),
      p_course_id: courseAutId,
    });
    const sessBRows = (ovSched ?? []).filter((r) => r.session_id === sessOverlapBId && r.lab_group_id === grpTumbllerId);
    expect(sessBRows.filter((r) => r.physically_busy).length).toBe(1);

    // Dual-enrolled student books in Session A (MRO), then tries to ALSO book overlapping Session B (AUTSYS) -> blocked by overlapping_booking!
    const { error: d1 } = await dualStu.client.rpc("book_group", {
      p_session_id: sessOverlapAId,
      p_starts_at: sessOverlapStart,
      p_letter: "B",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: true,
      p_course_id: courseMroId,
    });
    expect(d1).toBeNull();

    const { error: d2 } = await dualStu.client.rpc("book_group", {
      p_session_id: sessOverlapBId,
      p_starts_at: sessOverlapStart,
      p_letter: "C",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    expect(d2?.message).toContain("overlapping_booking");

    // Cross-session room-unique letter test: Session A already took A and B; AUTSYS requesting letter "A" in overlapping Session B cleanly receives a distinct letter ("C") instead of failing!
    const { data: ovBookingId, error: ovLetterErr } = await autStu1.client.rpc("book_group", {
      p_session_id: sessOverlapBId,
      p_starts_at: sessOverlapStart,
      p_letter: "A",
      p_group_id: grpTumbllerId,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
      p_course_id: courseAutId,
    });
    expect(ovLetterErr).toBeNull();
    const { data: ovBookingRow } = await service
      .from("bookings")
      .select("turns(letter)")
      .eq("id", ovBookingId!)
      .single();
    const assignedLetter = (ovBookingRow?.turns as { letter: string | null } | null)?.letter;
    expect(assignedLetter).toBeTruthy();
    expect(assignedLetter).not.toBe("A");
    expect(assignedLetter).not.toBe("B");
  });

  it("enforces strict GDPR RLS isolation for Course Staff", async () => {
    // Lab Admin sees bookings from BOTH courses
    const { data: adminRows } = await labAdmin.client
      .from("bookings")
      .select("id, course_id")
      .eq("project_id", labId)
      .eq("status", "active");
    expect((adminRows ?? []).some((r) => r.course_id === courseMroId)).toBe(true);
    expect((adminRows ?? []).some((r) => r.course_id === courseAutId)).toBe(true);

    // AUTSYS Course Staff ONLY sees AUTSYS bookings (ZERO MRO rows!)
    const { data: staffRows } = await autStaff.client
      .from("bookings")
      .select("id, course_id")
      .eq("project_id", labId)
      .eq("status", "active");
    expect((staffRows ?? []).length).toBeGreaterThan(0);
    expect((staffRows ?? []).every((r) => r.course_id === courseAutId)).toBe(true);

    // AUTSYS Course Staff CANNOT modify lab hardware (Lab Admin only)
    const { error: hwErr } = await autStaff.client
      .from("lab_groups")
      .insert({ project_id: labId, name: "Unauthorized Hardware", sort: 99 });
    expect(hwErr).not.toBeNull();
  });

  it("purges Course A personal data via purge_course_data while preserving hardware and Course B", async () => {
    const { error: purgeErr } = await labAdmin.client.rpc("purge_course_data", { p_course_id: courseMroId });
    expect(purgeErr).toBeNull();

    const { count: mroBookingsLeft } = await service
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("project_id", labId)
      .eq("course_id", courseMroId);
    expect(mroBookingsLeft).toBe(0);

    const { count: autBookingsLeft } = await service
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("project_id", labId)
      .eq("course_id", courseAutId)
      .eq("status", "active");
    expect(autBookingsLeft).toBeGreaterThan(0);

    // Physical Tumbller kits are completely untouched!
    const { count: kitsLeft } = await service
      .from("kits")
      .select("id", { count: "exact", head: true })
      .eq("lab_group_id", grpTumbllerId);
    expect(kitsLeft).toBe(4);
  });

  it("atomically converts & merges two standalone single-course labs preserving both URLs and all bookings", async () => {
    const p1Slug = `merge-t-${tag}`;
    const p2Slug = `merge-s-${tag}`;
    const wsSlug = `merge-ws-${tag}`;

    const [{ data: p1 }, { data: p2 }] = await Promise.all([
      service
        .from("projects")
        .insert({ project_slug: p1Slug, course_name: "Course One", course_code: "C1", term_label: "WS26", status: "open", access_mode: "open", seats_per_turn: 4, delete_after: "2099-01-01" })
        .select("id")
        .single(),
      service
        .from("projects")
        .insert({ project_slug: p2Slug, course_name: "Course Two", course_code: "C2", term_label: "WS26", status: "open", access_mode: "open", seats_per_turn: 1, delete_after: "2099-01-01" })
        .select("id")
        .single(),
    ]);
    createdProjects.push(p1!.id, p2!.id);

    await service.from("project_staff").insert([
      { project_id: p1!.id, email: labAdmin.email },
      { project_id: p2!.id, email: labAdmin.email },
    ]);

    const [{ data: g1 }, { data: g2 }] = await Promise.all([
      service.from("lab_groups").insert({ project_id: p1!.id, name: "Robot", booking_mode: "seats", seats_per_turn: 4, sort: 0 }).select("id").single(),
      service.from("lab_groups").insert({ project_id: p2!.id, name: "Robot", booking_mode: "solo", seats_per_turn: 1, sort: 0 }).select("id").single(),
    ]);
    await service.from("kits").insert([
      { project_id: p1!.id, lab_group_id: g1!.id, label: "Robot 1" },
      { project_id: p1!.id, lab_group_id: g1!.id, label: "Robot 2" },
      { project_id: p2!.id, lab_group_id: g2!.id, label: "Robot 1" },
    ]);

    const wM = futureWindow(160, 1);
    const { data: s2 } = await service
      .from("sessions")
      .insert({ project_id: p2!.id, starts_at: wM.startsAt, ends_at: wM.endsAt, kind: "official", turn_minutes: 60, gap_minutes: 0 })
      .select("id")
      .single();

    // Student books inside standalone p2 BEFORE merge
    const { error: preBookErr } = await mroStu2.client.rpc("book_group", {
      p_session_id: s2!.id,
      p_starts_at: wM.startsAt,
      p_letter: "A",
      p_group_id: g2!.id,
      p_kind: "solo",
      p_seats: 1,
      p_open: false,
    });
    expect(preBookErr).toBeNull();

    // 1. Dry-run preview
    const groupMap = { [g2!.id]: g1!.id };
    const { data: preview, error: prevErr } = await labAdmin.client.rpc("preview_merge_projects", {
      p_target_project_id: p1!.id,
      p_source_project_id: p2!.id,
      p_group_map: groupMap,
    });
    expect(prevErr).toBeNull();
    expect((preview as Record<string, unknown>).active_upcoming_bookings).toBe(1);
    expect((preview as Record<string, unknown>).target_needs_conversion).toBe(true);

    // 2. Execute atomic merge!
    const { data: merged, error: mergeErr } = await labAdmin.client.rpc("merge_projects_into_courses", {
      p_target_project_id: p1!.id,
      p_source_project_id: p2!.id,
      p_workspace_slug: wsSlug,
      p_group_map: groupMap,
    });
    expect(mergeErr).toBeNull();
    expect((merged as Record<string, unknown>).moved_bookings).toBe(1);

    // Both original course slugs exist cleanly under the unified workspace!
    const { data: coursesAfter } = await service
      .from("courses")
      .select("id, slug")
      .eq("project_id", p1!.id)
      .order("sort");
    expect((coursesAfter ?? []).map((c) => c.slug)).toEqual([p1Slug, p2Slug]);

    // Option 1A override auto-created for Course 2 because it used solo while target used seats=4!
    const c2Id = coursesAfter!.find((c) => c.slug === p2Slug)!.id;
    const { data: ov } = await service
      .from("lab_group_course_settings")
      .select("booking_mode, seats_per_turn")
      .eq("lab_group_id", g1!.id)
      .eq("course_id", c2Id)
      .single();
    expect(ov?.booking_mode).toBe("solo");
    expect(ov?.seats_per_turn).toBe(1);

    // Active booking preserved (0 cancellations!) and source shell deleted
    const { count: movedActive } = await service
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("project_id", p1!.id)
      .eq("course_id", c2Id)
      .eq("status", "active");
    expect(movedActive).toBe(1);

    const { data: sourceGone } = await service.from("projects").select("id").eq("id", p2!.id).maybeSingle();
    expect(sourceGone).toBeNull();
  });
});
