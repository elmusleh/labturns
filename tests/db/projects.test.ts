/**
 * Multiple projects against a real local Supabase: isolation between projects,
 * project rules (status, email domains, limits), creating/copying projects and
 * per-project data deletion. Skipped automatically when the stack isn't running.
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
const password = `pw-${tag}-Long!123`;
const A = "00000000-0000-4000-8000-000000000001";

run("multiple projects (database)", () => {
  let service: Client;
  let B = "";
  let kitB = "";
  let groupB = "";
  let sessionB = "";
  let turnB = "";
  let turnAatSameTime = "";
  let turnAEndsAt = "";
  const users: { id: string; email: string; client: Client }[] = [];
  const created: string[] = [];

  async function makeUser(name: string) {
    const email = `prj-${name}-${tag}@stud.th-deg.de`;
    const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    const client = createClient<Database>(keys!.url, keys!.publishable, { auth: { persistSession: false } });
    const { error: e2 } = await client.auth.signInWithPassword({ email, password });
    if (e2) throw e2;
    const u = { id: data.user.id, email, client };
    users.push(u);
    return u;
  }

  beforeAll(async () => {
    service = createClient<Database>(keys!.url, keys!.secret, { auth: { persistSession: false } });
    // Project B runs at the same time as one of A's sessions (to test cross-project overlap).
    const { data: aTurn } = await service
      .from("turns").select("id, session:sessions!inner(starts_at, ends_at)")
      .eq("project_id", A).gt("starts_at", new Date().toISOString()).order("starts_at").limit(1).single();
    turnAatSameTime = aTurn!.id;
    const se = aTurn!.session as unknown as { starts_at: string; ends_at: string };
    turnAEndsAt = se.ends_at;

    const { data: p, error } = await service.from("projects").insert({
      project_slug: `test-b-${tag}`, course_name: "Test project B", course_code: "TST-B", term_label: "Test",
      status: "open", allowed_domains: ["stud.th-deg.de"], delete_after: "2099-01-01",
    }).select("id").single();
    if (error) throw error;
    B = p!.id;
    created.push(B);
    const { data: g } = await service.from("lab_groups").insert({ project_id: B, name: "Test rig", sort: 1 }).select("id").single();
    groupB = g!.id;
    const { data: k } = await service.from("kits").insert({ project_id: B, lab_group_id: groupB, label: "Rig 1" }).select("id").single();
    kitB = k!.id;
    const { data: s } = await service.from("sessions").insert({ project_id: B, starts_at: se.starts_at, ends_at: se.ends_at, kind: "official", turn_minutes: 60, gap_minutes: 0 }).select("id").single();
    sessionB = s!.id;
    const { data: t } = await service.from("turns").select("id").eq("session_id", sessionB).order("starts_at").limit(1).single();
    turnB = t!.id;
  });

  afterAll(async () => {
    for (const u of users) await service.auth.admin.deleteUser(u.id);
    for (const id of created) {
      const { error } = await service.from("projects").delete().eq("id", id);
      if (error) throw new Error(`could not delete test project: ${error.message}`);
    }
    await service.from("project_staff").delete().like("email", `%-${tag}@stud.th-deg.de`);
    await service.from("platform_admins").delete().like("email", `%-${tag}@stud.th-deg.de`);
  });

  it("builds turns only from the project's own hardware", async () => {
    const { data: bTurns } = await service.from("turns").select("kit_id, project_id").eq("session_id", sessionB);
    expect(bTurns!.length).toBeGreaterThan(0);
    expect(new Set(bTurns!.map((t) => t.kit_id))).toEqual(new Set([kitB]));
    const { count } = await service.from("turns").select("id", { count: "exact", head: true }).eq("kit_id", kitB).neq("project_id", B);
    expect(count).toBe(0);
  });

  it("refuses rows that point into another project", async () => {
    const { data: aSession } = await service.from("sessions").select("id").eq("project_id", A).limit(1).single();
    const cross = await service.from("turns").insert({
      project_id: B,
      session_id: aSession!.id, kit_id: kitB, starts_at: "2099-01-01T08:00:00Z", ends_at: "2099-01-01T09:00:00Z",
    });
    expect(cross.error).not.toBeNull();
    const wrongProject = await service.from("kits").insert({ project_id: A, lab_group_id: groupB, label: "Sneaky" });
    expect(wrongProject.error).not.toBeNull();
  });

  it("keeps staff of one project out of another", async () => {
    const [staffA, staffB] = [await makeUser("staff-a"), await makeUser("staff-b")];
    await service.from("project_staff").insert([{ project_id: A, email: staffA.email }, { project_id: B, email: staffB.email }]);
    const student = await makeUser("stu");
    const booked = await student.client.rpc("book_turn", { p_turn_id: turnB, p_lab_id: null as unknown as string, p_kind: "solo" });
    expect(booked.error).toBeNull();

    // A's staff: no admin rights in B.
    expect((await staffA.client.rpc("is_project_admin", { p_project_id: B })).data).toBe(false);
    expect((await staffA.client.rpc("is_project_admin", { p_project_id: A })).data).toBe(true);
    expect((await staffA.client.rpc("set_kit_available", { p_kit_id: kitB, p_available: false })).error).not.toBeNull();
    expect((await staffA.client.rpc("capacity_report", { p_project_id: B })).error).not.toBeNull();
    expect((await staffA.client.rpc("regenerate_turns", { p_project_id: B })).error).not.toBeNull();
    expect((await staffA.client.rpc("cancel_booking", { p_booking_id: booked.data! })).error?.message).toBe("booking_not_found");
    const { data: seen } = await staffA.client.from("bookings").select("id").eq("project_id", B);
    expect(seen).toEqual([]);
    const insertGroup = await staffA.client.from("lab_groups").insert({ project_id: B, name: "Not mine" });
    expect(insertGroup.error).not.toBeNull();
    const { data: renamed } = await staffA.client.from("projects").update({ course_name: "Hacked" }).eq("id", B).select("id");
    expect(renamed ?? []).toEqual([]);
    const addSelf = await staffA.client.from("project_staff").insert({ project_id: B, email: staffA.email });
    expect(addSelf.error).not.toBeNull();

    // B's staff: full rights in B only.
    const { data: bookingsB } = await staffB.client.from("bookings").select("id").eq("project_id", B);
    expect(bookingsB!.map((b) => b.id)).toContain(booked.data);
    expect((await staffB.client.rpc("capacity_report", { p_project_id: B })).error).toBeNull();
    expect((await staffB.client.rpc("capacity_report", { p_project_id: A })).error).not.toBeNull();
    expect((await staffB.client.rpc("cancel_booking", { p_booking_id: booked.data! })).error).toBeNull();
  });

  it("lets admins set staff titles, but only each person can publish themselves on Contact", async () => {
    const [boss, helper, outsider] = [await makeUser("boss"), await makeUser("helper"), await makeUser("outsider")];
    await service.from("project_staff").insert([{ project_id: B, email: boss.email }, { project_id: B, email: helper.email }]);
    const anon = createClient<Database>(keys!.url, keys!.publishable, { auth: { persistSession: false } });

    // An admin sets someone else's title and room.
    const titled = await boss.client.from("project_staff").update({ title: "Lab assistant", room: "B 1.23" }).eq("project_id", B).eq("email", helper.email).select("title");
    expect(titled.error).toBeNull();
    expect(titled.data).toEqual([{ title: "Lab assistant" }]);
    // …but cannot publish them.
    const published = await boss.client.from("project_staff").update({ show_on_contact: true }).eq("project_id", B).eq("email", helper.email);
    expect(published.error?.message).toBe("only_self_can_publish");
    expect((await anon.rpc("public_staff_contacts", { p_project_id: B })).data ?? []).toEqual([]);
    // Someone outside the lab changes nothing.
    const { data: hijack } = await outsider.client.from("project_staff").update({ title: "Boss" }).eq("project_id", B).eq("email", helper.email).select("email");
    expect(hijack ?? []).toEqual([]);
    // The person opts in; visitors then see email, title and room only.
    expect((await helper.client.from("project_staff").update({ show_on_contact: true }).eq("project_id", B).eq("email", helper.email)).error).toBeNull();
    const { data: listed } = await anon.rpc("public_staff_contacts", { p_project_id: B });
    expect(listed).toEqual([{ email: helper.email, title: "Lab assistant", room: "B 1.23" }]);
    // A row's identity is fixed.
    const moved = await boss.client.from("project_staff").update({ email: outsider.email }).eq("project_id", B).eq("email", helper.email);
    expect(moved.error?.message).toBe("staff_identity_fixed");
  });

  it("stops a person from being in two projects' labs at the same time, and counts limits per project", async () => {
    const u = await makeUser("both");
    expect((await u.client.rpc("book_turn", { p_turn_id: turnAatSameTime, p_lab_id: null as unknown as string, p_kind: "solo" })).error).toBeNull();
    const clash = await u.client.rpc("book_turn", { p_turn_id: turnB, p_lab_id: null as unknown as string, p_kind: "solo" });
    expect(clash.error?.message).toBe("overlapping_booking");

    // A limit of 1 in B ignores the booking in A.
    const v = await makeUser("limit");
    const { data: laterA } = await service
      .from("turns")
      .select("id")
      .eq("project_id", A)
      .gt("starts_at", turnAEndsAt)
      .order("starts_at")
      .limit(1)
      .single();
    expect((await v.client.rpc("book_turn", { p_turn_id: laterA!.id, p_lab_id: null as unknown as string, p_kind: "solo" })).error).toBeNull();
    await service.from("projects").update({ max_upcoming_bookings: 1 }).eq("id", B);
    try {
      expect((await v.client.rpc("book_turn", { p_turn_id: turnB, p_lab_id: null as unknown as string, p_kind: "solo" })).error).toBeNull();
    } finally {
      await service.from("projects").update({ max_upcoming_bookings: null }).eq("id", B);
    }
  });

  it("only books while the project is open and for its own email domains", async () => {
    const u = await makeUser("rules");
    await service.from("projects").update({ status: "closed" }).eq("id", B);
    try {
      expect((await u.client.rpc("book_turn", { p_turn_id: turnB, p_lab_id: null as unknown as string, p_kind: "solo" })).error?.message).toBe("project_closed");
    } finally {
      await service.from("projects").update({ status: "open" }).eq("id", B);
    }
    await service.from("projects").update({ allowed_domains: ["example.edu"] }).eq("id", B);
    try {
      expect((await u.client.rpc("book_turn", { p_turn_id: turnB, p_lab_id: null as unknown as string, p_kind: "solo" })).error?.message).toBe("domain_not_allowed");
      const wlDenied = await u.client.from("waitlist").insert({ project_id: B, user_id: u.id, lab_group_id: groupB, session_id: sessionB });
      expect(wlDenied.error).not.toBeNull();
    } finally {
      await service.from("projects").update({ allowed_domains: [] }).eq("id", B);
    }
    // Empty allowed_domains opens the lab to any signed-in email (booking + waitlist).
    try {
      const openBook = await u.client.rpc("book_turn", { p_turn_id: turnB, p_lab_id: null as unknown as string, p_kind: "solo" });
      expect(openBook.error).toBeNull();
      await u.client.rpc("cancel_booking", { p_booking_id: openBook.data! });
      const wlOpen = await u.client.from("waitlist").insert({ project_id: B, user_id: u.id, lab_group_id: groupB, session_id: sessionB }).select("id").single();
      expect(wlOpen.error).toBeNull();
      if (wlOpen.data) await u.client.from("waitlist").delete().eq("id", wlOpen.data.id);
    } finally {
      await service.from("projects").update({ allowed_domains: ["stud.th-deg.de"] }).eq("id", B);
    }
  });

  it("never moves a booking into another project", async () => {
    const u = await makeUser("mover");
    const { data: laterA } = await service
      .from("turns")
      .select("id")
      .eq("project_id", A)
      .gt("starts_at", turnAEndsAt)
      .order("starts_at", { ascending: false })
      .limit(1)
      .single();
    const b = await u.client.rpc("book_turn", { p_turn_id: laterA!.id, p_lab_id: null as unknown as string, p_kind: "solo" });
    expect(b.error).toBeNull();
    const { data: t } = await service.from("turns").select("starts_at").eq("id", turnB).single();
    const moved = await u.client.rpc("move_booking", { p_booking_id: b.data!, p_session_id: sessionB, p_starts_at: t!.starts_at, p_letter: "A", p_group_id: groupB });
    expect(moved.error?.message).toBe("group_not_found");
    expect((await service.from("bookings").select("status").eq("id", b.data!).single()).data?.status).toBe("active");
  });

  it("shows each project's own schedule, and hides drafts from students", async () => {
    const anon = createClient<Database>(keys!.url, keys!.publishable, { auth: { persistSession: false } });
    const { data } = await anon.rpc("public_schedule", { p_project_id: B, p_from: "2020-01-01T00:00:00Z", p_to: "2020-07-01T00:00:00Z" });
    expect(data ?? []).toEqual([]);
    const { data: bRows } = await anon.rpc("public_schedule", { p_project_id: B, p_from: new Date(Date.now() - 86_400_000).toISOString(), p_to: new Date(Date.now() + 190 * 86_400_000).toISOString() });
    expect(new Set((bRows ?? []).map((r) => r.lab_group))).toEqual(new Set(["Test rig"]));

    const student = await makeUser("viewer");
    await service.from("projects").update({ status: "draft" }).eq("id", B);
    try {
      const { data: visible } = await student.client.from("projects").select("id").eq("id", B);
      expect(visible).toEqual([]);
    } finally {
      await service.from("projects").update({ status: "open" }).eq("id", B);
    }
  });

  it("lets signed-in users create a blank project, and only admins copy an existing one", async () => {
    const [owner, student] = [await makeUser("owner"), await makeUser("nobody")];
    const deniedCopy = await student.client.rpc("create_project", { p_slug: `test-x-${tag}`, p_course_name: "Nope", p_copy_from: A });
    expect(deniedCopy.error).not.toBeNull();

    const selfMade = await student.client.rpc("create_project", { p_slug: `test-s-${tag}`, p_course_name: "Self Lab" });
    expect(selfMade.error).toBeNull();
    created.push(selfMade.data!);
    const { data: selfRow } = await service.from("projects").select("allowed_domains, delete_project_after").eq("id", selfMade.data!).single();
    expect(selfRow?.allowed_domains).toEqual([]);
    expect(selfRow?.delete_project_after).not.toBeNull();

    await service.from("platform_admins").insert({ email: owner.email });
    // Platform admin has zero standing access to another coordinator's lab by default.
    const deniedPlatformCopy = await owner.client.rpc("create_project", {
      p_slug: `test-c-${tag}`, p_course_name: "Copy of A", p_course_code: "CPY", p_term_label: "Next", p_copy_from: A,
    });
    expect(deniedPlatformCopy.error).not.toBeNull();
    const { data: rolesOff } = await owner.client.rpc("my_roles", { p_project_id: A });
    expect(rolesOff?.[0]).toEqual({ is_admin: false, is_platform_admin: true });

    // Once the lab explicitly grants temporary support access, platform admin access works until revoked.
    await service.from("projects").update({ support_access_until: new Date(Date.now() + 7 * 86_400_000).toISOString() }).eq("id", A);
    const { data: rolesOn } = await owner.client.rpc("my_roles", { p_project_id: A });
    expect(rolesOn?.[0]).toEqual({ is_admin: true, is_platform_admin: true });
    const copy = await owner.client.rpc("create_project", {
      p_slug: `test-c-${tag}`, p_course_name: "Copy of A", p_course_code: "CPY", p_term_label: "Next", p_copy_from: A,
    });
    await service.from("projects").update({ support_access_until: null }).eq("id", A);
    const { data: rolesRevoked } = await owner.client.rpc("my_roles", { p_project_id: A });
    expect(rolesRevoked?.[0]).toEqual({ is_admin: false, is_platform_admin: true });
    expect(copy.error).toBeNull();
    created.push(copy.data!);
    const { data: p } = await service.from("projects").select("status, seats_per_turn, allowed_domains, is_default").eq("id", copy.data!).single();
    const { data: a } = await service.from("projects").select("seats_per_turn, allowed_domains").eq("id", A).single();
    expect(p).toMatchObject({ status: "draft", is_default: false, seats_per_turn: a!.seats_per_turn, allowed_domains: a!.allowed_domains });
    const count = async (table: "lab_groups" | "kits" | "labs" | "sessions" | "bookings", id: string) =>
      (await service.from(table).select("id", { count: "exact", head: true }).eq("project_id", id)).count;
    expect(await count("lab_groups", copy.data!)).toBe(await count("lab_groups", A));
    expect(await count("kits", copy.data!)).toBe(await count("kits", A));
    expect(await count("labs", copy.data!)).toBe(await count("labs", A));
    expect(await count("sessions", copy.data!)).toBe(0);
    expect(await count("bookings", copy.data!)).toBe(0);
    const { data: staff } = await service.from("project_staff").select("email").eq("project_id", copy.data!);
    expect(staff!.map((s) => s.email)).toEqual([owner.email]);

    const blank = await owner.client.rpc("create_project", { p_slug: `test-d-${tag}`, p_course_name: "Blank" });
    expect(blank.error).toBeNull();
    created.push(blank.data!);
    const taken = await owner.client.rpc("create_project", { p_slug: `test-d-${tag}`, p_course_name: "Dup" });
    expect(taken.error?.message).toBe("project_code_taken");
    const reserved = await owner.client.rpc("create_project", { p_slug: "admin", p_course_name: "Reserved" });
    expect(reserved.error).not.toBeNull();
  });

  it("keeps a former URL code reserved for its project", async () => {
    const { data: before } = await service.from("projects").select("project_slug").eq("id", B).single();
    await service.from("projects").update({ project_slug: `test-b2-${tag}`, previous_project_slugs: [before!.project_slug] }).eq("id", B);
    const grab = await service.from("projects").insert({ project_slug: before!.project_slug, course_name: "Grab", delete_after: "2099-01-01" });
    expect(grab.error).not.toBeNull();
  });

  it("deletes a whole project with everything in it, and nothing else", async () => {
    const { data: p } = await service.from("projects").insert({ project_slug: `test-del-${tag}`, course_name: "Del", status: "open", delete_after: "2099-01-01" }).select("id").single();
    const { data: g } = await service.from("lab_groups").insert({ project_id: p!.id, name: "G" }).select("id").single();
    await service.from("kits").insert({ project_id: p!.id, lab_group_id: g!.id, label: "K1" });
    await service.from("labs").insert({ project_id: p!.id, lab_group_id: g!.id, code: "L1", title: "Lab" });
    await service.from("sessions").insert({ project_id: p!.id, starts_at: "2099-01-01T08:00:00Z", ends_at: "2099-01-01T10:00:00Z", kind: "optional" });
    const aKits = (await service.from("kits").select("id", { count: "exact", head: true }).eq("project_id", A)).count;
    const del = await service.from("projects").delete().eq("id", p!.id);
    expect(del.error).toBeNull();
    for (const t of ["lab_groups", "kits", "labs", "sessions", "turns"] as const) {
      expect((await service.from(t).select("id", { count: "exact", head: true }).eq("project_id", p!.id)).count).toBe(0);
    }
    expect((await service.from("kits").select("id", { count: "exact", head: true }).eq("project_id", A)).count).toBe(aKits);
  });

  it("keeps the last admin of a project", async () => {
    const lone = await makeUser("lone");
    const { data: p } = await service.from("projects").insert({ project_slug: `test-e-${tag}`, course_name: "E", delete_after: "2099-01-01" }).select("id").single();
    created.push(p!.id);
    await service.from("project_staff").insert({ project_id: p!.id, email: lone.email });
    const removed = await service.from("project_staff").delete().eq("project_id", p!.id).eq("email", lone.email);
    expect(removed.error?.message).toContain("last_admin");
  });

  it("remembers a student's projects privately (Your projects)", async () => {
    const [me, other, staffB] = [await makeUser("mem-me"), await makeUser("mem-other"), await makeUser("mem-staff")];
    await service.from("project_staff").insert({ project_id: B, email: staffB.email });
    expect((await me.client.from("project_members").insert({ project_id: B, user_id: me.id })).error).toBeNull();
    // Not for someone else.
    expect((await me.client.from("project_members").insert({ project_id: B, user_id: other.id })).error).not.toBeNull();
    // Others don't see it; B's staff do; A's staff (none here) wouldn't.
    expect((await other.client.from("project_members").select("project_id")).data).toEqual([]);
    expect((await staffB.client.from("project_members").select("user_id").eq("project_id", B)).data?.map((r) => r.user_id)).toContain(me.id);
    // A draft is invisible to students, so it can't be added either.
    await service.from("projects").update({ status: "draft" }).eq("id", B);
    try {
      expect((await other.client.from("project_members").insert({ project_id: B, user_id: other.id })).error).not.toBeNull();
    } finally {
      await service.from("projects").update({ status: "open" }).eq("id", B);
    }
    // Removing is the student's own choice.
    expect((await other.client.from("project_members").delete().eq("project_id", B).eq("user_id", me.id).select()).data ?? []).toEqual([]);
    expect((await me.client.from("project_members").delete().eq("project_id", B).eq("user_id", me.id).select()).data).toHaveLength(1);
    await me.client.from("project_members").insert({ project_id: B, user_id: me.id });
  });

  it("deletes personal data per project on its own date", async () => {
    const u = await makeUser("purge");
    const { data: laterB } = await service.from("turns").select("id").eq("session_id", sessionB).order("starts_at", { ascending: false }).limit(1).single();
    const b = await u.client.rpc("book_turn", { p_turn_id: laterB!.id, p_lab_id: null as unknown as string, p_kind: "solo" });
    expect(b.error).toBeNull();
    const aBefore = (await service.from("bookings").select("id", { count: "exact", head: true }).eq("project_id", A)).count;

    expect((await service.rpc("purge_personal_data", { p_project_id: B })).data).toBe("not_due");
    const res = await service.rpc("purge_personal_data", { p_force: true, p_project_id: B });
    expect(res.data).toMatch(/^purged 1 project/);
    expect((await service.from("bookings").select("id", { count: "exact", head: true }).eq("project_id", B)).count).toBe(0);
    expect((await service.from("project_members").select("user_id", { count: "exact", head: true }).eq("project_id", B)).count).toBe(0);
    expect((await service.from("bookings").select("id", { count: "exact", head: true }).eq("project_id", A)).count).toBe(aBefore);
    expect((await service.from("projects").select("status, purged_at").eq("id", B).single()).data).toMatchObject({ status: "archived" });
  });

  it("blocks editing session schedule times once a booking exists (atomic Postgres guard)", async () => {
    const student = await makeUser("guard-stu");
    const { data: sess } = await service
      .from("sessions")
      .insert({
        project_id: A,
        starts_at: "2097-04-10T08:00:00Z",
        ends_at: "2097-04-10T10:00:00Z",
        kind: "optional",
        turn_minutes: 60,
        gap_minutes: 0,
      })
      .select("id")
      .single();
    try {
      // Unbooked session can change time cleanly.
      const okEdit = await service
        .from("sessions")
        .update({ starts_at: "2097-04-10T09:00:00Z", ends_at: "2097-04-10T11:00:00Z" })
        .eq("id", sess!.id);
      expect(okEdit.error).toBeNull();

      const { data: turn } = await service.from("turns").select("id").eq("session_id", sess!.id).limit(1).single();
      const booked = await student.client.rpc("book_turn", { p_turn_id: turn!.id, p_lab_id: null as unknown as string, p_kind: "solo" });
      expect(booked.error).toBeNull();

      // Once booked, changing starts_at/ends_at/turn_minutes is rejected atomically in Postgres.
      const blocked = await service
        .from("sessions")
        .update({ starts_at: "2097-04-10T10:00:00Z", ends_at: "2097-04-10T12:00:00Z" })
        .eq("id", sess!.id);
      expect(blocked.error?.message).toContain("session_has_bookings");

      // Non-schedule metadata updates (e.g. room) still succeed cleanly.
      const metaOk = await service.from("sessions").update({ room: "Room C120" }).eq("id", sess!.id);
      expect(metaOk.error).toBeNull();
    } finally {
      if (sess) await service.from("sessions").delete().eq("id", sess.id);
    }
  });

  it("shares an optional session across two labs with partner access rules, and enforces cross-lab hardware pool limits", async () => {
    const sharedAdmin = await makeUser("sh-adm");
    const studentHost = await makeUser("sh-host");
    const studentPartner = await makeUser("sh-part");
    const studentPool = await makeUser("sh-pool");

    // Create two fresh labs: Host (invite-only for studentHost) and Partner (invite-only for studentPartner).
    const { data: hostLab } = await service
      .from("projects")
      .insert({
        project_slug: `host-${tag}`,
        course_name: "Host Course",
        course_code: "HOST",
        status: "open",
        access_mode: "invite_only",
        allowed_domains: [],
        delete_after: "2099-01-01",
      })
      .select("id")
      .single();
    const { data: partnerLab } = await service
      .from("projects")
      .insert({
        project_slug: `partner-${tag}`,
        course_name: "Partner Course",
        course_code: "PART",
        status: "open",
        access_mode: "invite_only",
        allowed_domains: [],
        delete_after: "2099-01-01",
      })
      .select("id")
      .single();
    created.push(hostLab!.id, partnerLab!.id);

    await service.from("project_staff").insert([
      { project_id: hostLab!.id, email: sharedAdmin.email },
      { project_id: partnerLab!.id, email: sharedAdmin.email },
    ]);
    await service.from("project_allowlist").insert([
      { project_id: hostLab!.id, email: studentHost.email },
      { project_id: partnerLab!.id, email: studentPartner.email },
      { project_id: partnerLab!.id, email: studentPool.email },
    ]);

    // 1 physical robot represented in both labs (1 unit each, linked into a 1-unit shared pool).
    const { data: gHost } = await service
      .from("lab_groups")
      .insert({ project_id: hostLab!.id, name: "Tumbller", seats_per_turn: 1, booking_mode: "solo" })
      .select("id")
      .single();
    const { data: gPartner } = await service
      .from("lab_groups")
      .insert({ project_id: partnerLab!.id, name: "Tumbller", seats_per_turn: 1, booking_mode: "solo" })
      .select("id")
      .single();
    await service.from("kits").insert([
      { project_id: hostLab!.id, lab_group_id: gHost!.id, label: "Tumbller 1" },
      { project_id: partnerLab!.id, lab_group_id: gPartner!.id, label: "Tumbller 1" },
    ]);

    // Host creates an Official session (NOT shared) and an Optional session (SHARED with Partner).
    const { data: hostOfficial } = await service
      .from("sessions")
      .insert({
        project_id: hostLab!.id,
        starts_at: "2097-05-10T10:00:00Z",
        ends_at: "2097-05-10T12:00:00Z",
        kind: "official",
        turn_minutes: 120,
      })
      .select("id")
      .single();
    const { data: hostOptional } = await service
      .from("sessions")
      .insert({
        project_id: hostLab!.id,
        starts_at: "2097-05-11T10:00:00Z",
        ends_at: "2097-05-11T12:00:00Z",
        kind: "optional",
        turn_minutes: 120,
      })
      .select("id")
      .single();
    // Partner creates its own Official session overlapping Host's Official session!
    const { data: partnerOverlap } = await service
      .from("sessions")
      .insert({
        project_id: partnerLab!.id,
        starts_at: "2097-05-10T10:30:00Z",
        ends_at: "2097-05-10T12:30:00Z",
        kind: "official",
        turn_minutes: 120,
      })
      .select("id")
      .single();

    // Admin shares ONLY hostOptional with Partner.
    const shareRes = await sharedAdmin.client.from("session_shares").insert({
      session_id: hostOptional!.id,
      host_project_id: hostLab!.id,
      partner_project_id: partnerLab!.id,
    });
    expect(shareRes.error).toBeNull();

    // Partner's public_schedule shows Partner's own session + Host's shared optional session, NOT Host's official session!
    const { data: partnerSched } = await studentPartner.client.rpc("public_schedule", {
      p_project_id: partnerLab!.id,
      p_from: "2097-05-09T00:00:00Z",
      p_to: "2097-05-15T00:00:00Z",
    });
    const partnerSessIds = new Set((partnerSched ?? []).map((r) => r.session_id));
    expect(partnerSessIds.has(hostOptional!.id)).toBe(true);
    expect(partnerSessIds.has(partnerOverlap!.id)).toBe(true);
    expect(partnerSessIds.has(hostOfficial!.id)).toBe(false);
    const sharedRow = (partnerSched ?? []).find((r) => r.session_id === hostOptional!.id);
    expect(sharedRow?.host_project_label).toBe("HOST");

    // Partner student is NOT invited to Host directly, so booking Host's optional directly fails with invite_required,
    // while booking via Partner (p_via_project_id = partnerLab.id) succeeds and sets booked_via_project_id!
    const { data: optTurn } = await service.from("turns").select("id").eq("session_id", hostOptional!.id).single();
    const directDenied = await studentPartner.client.rpc("book_turn", {
      p_turn_id: optTurn!.id,
      p_lab_id: null as unknown as string,
      p_kind: "solo",
    });
    expect(directDenied.error?.message).toBe("invite_required");

    const viaPartnerOk = await studentPartner.client.rpc("book_turn", {
      p_turn_id: optTurn!.id,
      p_lab_id: null as unknown as string,
      p_kind: "solo",
      p_seats: 1,
      p_open: true,
      p_via_project_id: partnerLab!.id,
    });
    expect(viaPartnerOk.error).toBeNull();
    const { data: bookedRow } = await service.from("bookings").select("project_id, booked_via_project_id").eq("id", viaPartnerOk.data!).single();
    expect(bookedRow).toEqual({ project_id: hostLab!.id, booked_via_project_id: partnerLab!.id });

    // Link Host & Partner Tumbller groups into a 1-unit shared physical hardware pool.
    const poolRes = await sharedAdmin.client.rpc("link_hardware_groups", {
      p_group_a: gHost!.id,
      p_group_b: gPartner!.id,
      p_total_units: 1,
      p_pool_name: "Tumbller Pool",
    });
    expect(poolRes.error).toBeNull();

    // Host student books the 1 physical Tumbller during 2097-05-10 10:00–12:00.
    const { data: hostOffTurn } = await service.from("turns").select("id").eq("session_id", hostOfficial!.id).single();
    expect(
      (await studentHost.client.rpc("book_turn", { p_turn_id: hostOffTurn!.id, p_lab_id: null as unknown as string, p_kind: "solo" })).error,
    ).toBeNull();

    // Partner student trying to book Partner's overlapping 10:30–12:30 session is BLOCKED by the shared physical pool!
    const { data: partnerOvTurn } = await service.from("turns").select("id").eq("session_id", partnerOverlap!.id).single();
    const poolBlocked = await studentPool.client.rpc("book_turn", {
      p_turn_id: partnerOvTurn!.id,
      p_lab_id: null as unknown as string,
      p_kind: "solo",
    });
    expect(poolBlocked.error?.message).toBe("shared_hardware_unavailable");

    // Partner's public_schedule also reports pool_free_units = 0 during that overlapping slot.
    const { data: schedAfterPool } = await studentPartner.client.rpc("public_schedule", {
      p_project_id: partnerLab!.id,
      p_from: "2097-05-10T00:00:00Z",
      p_to: "2097-05-11T00:00:00Z",
    });
    expect(schedAfterPool?.[0]?.pool_free_units).toBe(0);
  });
});
