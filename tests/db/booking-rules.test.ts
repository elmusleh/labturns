/**
 * Booking rules against a real local Supabase (run `npm run db:start` and
 * `npm run db:reset` first). Skipped automatically when it is not running.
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
/** The seeded project (MRO-M-1); the cross-project tests below create a second one. */
const P = "00000000-0000-4000-8000-000000000001";

run("booking rules (database)", () => {
  let service: Client;
  const users: { id: string; email: string; client: Client }[] = [];
  let labs: Record<string, string> = {};
  let turnsKitA: string[] = [];
  let turnsKitB: string[] = [];
  let turnsRobot: string[] = [];

  async function makeUser(name: string) {
    const email = `test-${name}-${tag}@stud.th-deg.de`;
    const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    const client = createClient<Database>(keys!.url, keys!.publishable, { auth: { persistSession: false } });
    const { error: e2 } = await client.auth.signInWithPassword({ email, password });
    if (e2) throw e2;
    const u = { id: data.user.id, email, client };
    users.push(u);
    return u;
  }

  async function turnsFor(kit: string) {
    const { data } = await service
      .from("turns")
      .select("id, starts_at, kits!inner(label)")
      .eq("project_id", P)
      .eq("kits.label", kit)
      .gt("starts_at", new Date().toISOString())
      .order("starts_at");
    return (data ?? []).map((t) => t.id);
  }

  const taken = async (turnId: string) => {
    const { data } = await service.from("bookings").select("seats").eq("turn_id", turnId).eq("status", "active");
    return (data ?? []).reduce((n, b) => n + b.seats, 0);
  };

  beforeAll(async () => {
    service = createClient<Database>(keys!.url, keys!.secret, { auth: { persistSession: false } });
    const { data } = await service.from("labs").select("id, code").eq("project_id", P);
    labs = Object.fromEntries((data ?? []).map((l) => [l.code, l.id]));
    turnsKitA = await turnsFor("Cart 1");
    turnsKitB = await turnsFor("Cart 2");
    turnsRobot = await turnsFor("Tumbller 1");
    expect(turnsKitA.length).toBeGreaterThan(5);
  });

  afterAll(async () => {
    for (const u of users) await service.auth.admin.deleteUser(u.id);
    await service.from("project_staff").delete().like("email", `%-${tag}@stud.th-deg.de`);
    await service.from("platform_admins").delete().like("email", `%-${tag}@stud.th-deg.de`);
  });

  it("allows sign-up from any valid email, while restricted labs still block non-matching domains", async () => {
    const email = `x-${tag}@gmail.com`;
    const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true });
    expect(error).toBeNull();
    const client = createClient<Database>(keys!.url, keys!.publishable, { auth: { persistSession: false } });
    await client.auth.signInWithPassword({ email, password });
    users.push({ id: data.user!.id, email, client });
    const booked = await client.rpc("book_turn", { p_turn_id: turnsKitA[0], p_lab_id: labs.L1, p_kind: "solo" });
    expect(booked.error?.message).toBe("domain_not_allowed");
  });

  it("books a team, lets a solo join, and blocks overbooking", async () => {
    const [a, b, c] = [await makeUser("a"), await makeUser("b"), await makeUser("c")];
    const turn = turnsKitA[0];
    const r1 = await a.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L1, p_kind: "team", p_seats: 3, p_open: true });
    expect(r1.error).toBeNull();
    const r2 = await b.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L2, p_kind: "solo" });
    expect(r2.error).toBeNull();
    expect(await taken(turn)).toBe(4);
    const r3 = await c.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L1, p_kind: "team", p_seats: 2, p_open: true });
    expect(r3.error?.message).toBe("not_enough_seats");
  });

  it("allows several bookings on the same hardware, blocks overlaps, and applies the optional cap", async () => {
    const d = await makeUser("d");
    const { data: before } = await service
      .from("projects")
      .select("max_upcoming_bookings, max_bookings_per_hardware")
      .eq("id", P)
      .single();
    await service.from("projects").update({ max_upcoming_bookings: null, max_bookings_per_hardware: null }).eq("id", P);
    try {
      expect((await d.client.rpc("book_turn", { p_turn_id: turnsKitA[1], p_lab_id: labs.L1, p_kind: "solo" })).error).toBeNull();
      expect((await d.client.rpc("book_turn", { p_turn_id: turnsKitA[3], p_lab_id: labs.L2, p_kind: "solo" })).error).toBeNull();
      // A robot at the same time as the first cart turn → overlap.
      const sameTime = await service.from("turns").select("starts_at").eq("id", turnsKitA[1]).single();
      const { data: robotSame } = await service.from("turns").select("id, kits!inner(label)").eq("project_id", P).eq("kits.label", "Tumbller 1").eq("starts_at", sameTime.data!.starts_at).single();
      const overlap = await d.client.rpc("book_turn", { p_turn_id: robotSame!.id, p_lab_id: null as unknown as string, p_kind: "solo" });
      expect(overlap.error?.message).toBe("overlapping_booking");
      // Coordinator sets a cap of 2 upcoming bookings.
      await service.from("projects").update({ max_upcoming_bookings: 2 }).eq("id", P);
      const third = await d.client.rpc("book_turn", { p_turn_id: turnsKitA[5], p_lab_id: null as unknown as string, p_kind: "solo" });
      expect(third.error?.message).toBe("booking_limit");
    } finally {
      await service
        .from("projects")
        .update({
          max_upcoming_bookings: before?.max_upcoming_bookings ?? null,
          max_bookings_per_hardware: before?.max_bookings_per_hardware ?? null,
        })
        .eq("id", P);
    }
  });

  it("refuses a lab that does not use this kit", async () => {
    const e = await makeUser("e");
    const r = await e.client.rpc("book_turn", { p_turn_id: turnsKitA[3], p_lab_id: labs.L3, p_kind: "solo" });
    expect(r.error?.message).toBe("lab_mismatch");
  });

  it("keeps groups open until full; the owner cancelling keeps joiners", async () => {
    const [owner, joiner, late, last] = [await makeUser("own"), await makeUser("join"), await makeUser("late"), await makeUser("last")];
    const turn = turnsKitB[0];
    // p_open = false is ignored: student groups always stay open.
    const o = await owner.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L1, p_kind: "team", p_seats: 3, p_open: false });
    expect(o.error).toBeNull();
    expect((await joiner.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L1, p_kind: "solo" })).error).toBeNull();
    expect((await late.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L1, p_kind: "solo" })).error).toBeNull();
    // 5 of 5: full.
    expect((await last.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L1, p_kind: "solo" })).error?.message).toBe("not_enough_seats");
    expect((await owner.client.rpc("cancel_booking", { p_booking_id: o.data! })).error).toBeNull();
    expect(await taken(turn)).toBe(2);
    expect((await last.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L1, p_kind: "solo" })).error).toBeNull();
  });

  it("resizes a booking either way within the group's free seats", async () => {
    const t = await makeUser("resize");
    const r = await t.client.rpc("book_turn", { p_turn_id: turnsKitB[1], p_lab_id: labs.L2, p_kind: "solo" });
    expect((await t.client.rpc("update_booking", { p_booking_id: r.data!, p_seats: 4, p_open: true })).error).toBeNull();
    const { data: grown } = await service.from("bookings").select("kind, seats, open_to_join").eq("id", r.data!).single();
    expect(grown).toEqual({ kind: "team", seats: 4, open_to_join: true });
    expect((await t.client.rpc("update_booking", { p_booking_id: r.data!, p_seats: 6, p_open: true })).error?.message).toBe("invalid_seats");
    expect((await t.client.rpc("update_booking", { p_booking_id: r.data!, p_seats: 1, p_open: true })).error).toBeNull();
    expect((await service.from("bookings").select("kind").eq("id", r.data!).single()).data?.kind).toBe("solo");
  });

  it("sizes each group by its own hardware type, not the lab", async () => {
    const t = await makeUser("hwseats");
    const { data: robotGroup } = await service
      .from("lab_groups")
      .select("id, seats_per_turn")
      .eq("project_id", P)
      .like("name", "Tumbller%")
      .single();
    const before = robotGroup!.seats_per_turn;
    await service.from("lab_groups").update({ seats_per_turn: 2 }).eq("id", robotGroup!.id);
    try {
      const turn = turnsRobot[2];
      const tooBig = await t.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L3, p_kind: "team", p_seats: 3, p_open: true });
      expect(tooBig.error?.message).toBe("invalid_seats");
      const fits = await t.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L3, p_kind: "team", p_seats: 2, p_open: true });
      expect(fits.error).toBeNull();
      expect((await t.client.rpc("update_booking", { p_booking_id: fits.data!, p_seats: 3, p_open: true })).error?.message).toBe("invalid_seats");
      // Students see the hardware's own group size.
      const anon = createClient<Database>(keys!.url, keys!.publishable, { auth: { persistSession: false } });
      const { data: rows } = await anon.rpc("public_schedule", { p_project_id: P, p_to: new Date(Date.now() + 180 * 864e5).toISOString() });
      expect(rows!.find((r) => r.turn_id === turn)?.seats_total).toBe(2);
      expect(rows!.find((r) => r.lab_group_id !== robotGroup!.id)?.seats_total).not.toBe(2);
      await t.client.rpc("cancel_booking", { p_booking_id: fits.data! });
    } finally {
      await service.from("lab_groups").update({ seats_per_turn: before }).eq("id", robotGroup!.id);
    }
  });

  it("never overbooks under concurrent clicks", async () => {
    const racers = await Promise.all(Array.from({ length: 7 }, (_, i) => makeUser(`race${i}`)));
    const turn = turnsRobot[0];
    const results = await Promise.all(
      racers.map((u) => u.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: labs.L3, p_kind: "solo" })),
    );
    expect(results.filter((r) => !r.error).length).toBe(5);
    expect(await taken(turn)).toBe(5);
  });

  it("hides other students' bookings and forbids direct writes", async () => {
    const [x, y] = [await makeUser("x"), await makeUser("y")];
    await x.client.rpc("book_turn", { p_turn_id: turnsRobot[1], p_lab_id: labs.L3, p_kind: "solo" });
    const { data: seen } = await y.client.from("bookings").select("id");
    expect(seen).toEqual([]);
    const insert = await y.client.from("bookings").insert({ project_id: P, turn_id: turnsRobot[1], lab_id: labs.L3, user_id: y.id, kind: "team", seats: 5 });
    expect(insert.error).not.toBeNull();
    const { data: admins } = await y.client.from("platform_admins").select("email");
    expect(admins).toEqual([]);
    const { data: staff } = await y.client.from("project_staff").select("email");
    expect(staff).toEqual([]);
  });

  it("exposes only seat counts to anonymous visitors", async () => {
    const anon = createClient<Database>(keys!.url, keys!.publishable, { auth: { persistSession: false } });
    const { data, error } = await anon.rpc("public_schedule", { p_project_id: P });
    expect(error).toBeNull();
    expect(Object.keys(data?.[0] ?? {})).not.toContain("user_id");
    const direct = await anon.from("bookings").select("id");
    expect(direct.data ?? []).toEqual([]);
    const avail = await anon.rpc("availability", { p_lab_id: labs.L1 });
    expect(avail.error).not.toBeNull();
  });

  it("lets admins switch a kit off, cancelling and reporting its bookings", async () => {
    const [adm, student] = [await makeUser("adm"), await makeUser("stu")];
    await service.from("project_staff").insert({ project_id: P, email: adm.email });
    const b = await student.client.rpc("book_turn", { p_turn_id: turnsRobot[2], p_lab_id: labs.L3, p_kind: "solo" });
    expect(b.error).toBeNull();
    const denied = await student.client.rpc("set_kit_available", { p_kit_id: "00000000-0000-0000-0000-000000000000", p_available: false });
    expect(denied.error).not.toBeNull();
    const { data: kit } = await service.from("kits").select("id").eq("project_id", P).eq("label", "Tumbller 1").single();
    const off = await adm.client.rpc("set_kit_available", { p_kit_id: kit!.id, p_available: false });
    expect(off.error).toBeNull();
    expect(off.data?.map((r) => r.booking_id)).toContain(b.data);
    await adm.client.rpc("set_kit_available", { p_kit_id: kit!.id, p_available: true });
    const report = await adm.client.rpc("capacity_report", { p_project_id: P });
    expect(report.error).toBeNull();
    expect(report.data?.length).toBeGreaterThan(0);
  });

  async function slotOf(turnId: string) {
    const { data } = await service.from("turns").select("session_id, starts_at, kits!inner(lab_group_id)").eq("id", turnId).single();
    return { session: data!.session_id, at: data!.starts_at, group: data!.kits.lab_group_id };
  }
  const kitOfBooking = async (bookingId: string) => {
    const { data } = await service.from("bookings").select("turns!inner(kits!inner(label))").eq("id", bookingId).single();
    return data!.turns.kits.label;
  };

  it("books a hardware type at a time: teams get an empty unit, single seats join people", async () => {
    const [e, f, g] = [await makeUser("slot-e"), await makeUser("slot-f"), await makeUser("slot-g")];
    const s = await slotOf(turnsKitA[turnsKitA.length - 1]);
    const slot = { p_session_id: s.session, p_group_id: s.group, p_starts_at: s.at };
    const r1 = await e.client.rpc("book_slot", { ...slot, p_lab_id: labs.L1, p_kind: "team", p_seats: 2, p_open: true });
    expect(r1.error).toBeNull();
    const r2 = await f.client.rpc("book_slot", { ...slot, p_lab_id: labs.L2, p_kind: "solo" });
    expect(r2.error).toBeNull();
    expect(await kitOfBooking(r2.data!)).toBe(await kitOfBooking(r1.data!));
    const r3 = await g.client.rpc("book_slot", { ...slot, p_lab_id: labs.L1, p_kind: "team", p_seats: 4, p_open: false });
    expect(r3.error).toBeNull();
    expect(await kitOfBooking(r3.data!)).not.toBe(await kitOfBooking(r1.data!));
    const wrongLab = await g.client.rpc("book_slot", { ...slot, p_lab_id: labs.L3, p_kind: "solo" });
    expect(wrongLab.error).not.toBeNull();
  });

  it("enforces the room limit across hardware types at the same time", async () => {
    const [h, i] = [await makeUser("room-h"), await makeUser("room-i")];
    const cart = await slotOf(turnsKitA[turnsKitA.length - 4]);
    const { data: robot } = await service
      .from("turns").select("id, kits!inner(lab_group_id)").eq("session_id", cart.session).eq("starts_at", cart.at)
      .neq("kits.lab_group_id", cart.group).limit(1).single();
    const { data: before } = await service.from("sessions").select("max_people").eq("id", cart.session).single();
    await service.from("sessions").update({ max_people: 3 }).eq("id", cart.session);
    try {
      const a = await h.client.rpc("book_slot", { p_session_id: cart.session, p_group_id: cart.group, p_starts_at: cart.at, p_lab_id: labs.L1, p_kind: "team", p_seats: 3, p_open: true });
      expect(a.error).toBeNull();
      const b = await i.client.rpc("book_turn", { p_turn_id: robot!.id, p_lab_id: labs.L3, p_kind: "solo" });
      expect(b.error?.message).toBe("room_full");
      const anon = createClient<Database>(keys!.url, keys!.publishable, { auth: { persistSession: false } });
      const pub = await anon.rpc("public_schedule", { p_project_id: P, p_from: cart.at, p_to: new Date(Date.parse(cart.at) + 60_000).toISOString() });
      expect(pub.data?.[0]?.session_max_people).toBe(3);
    } finally {
      await service.from("sessions").update({ max_people: before?.max_people ?? null }).eq("id", cart.session);
    }
  });

  it("lays out turns to the real session end (Wednesday 2 × 90 min with a break, last turn takes the rest)", async () => {
    const { data: sessions } = await service.from("sessions").select("id, kind, starts_at, ends_at, turn_minutes").eq("project_id", P);
    for (const se of sessions ?? []) {
      const { data: turns } = await service.from("turns").select("starts_at, ends_at, kit_id").eq("session_id", se.id);
      const kit = turns?.[0]?.kit_id;
      const own = (turns ?? []).filter((t) => t.kit_id === kit).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
      expect(Date.parse(own.at(-1)!.ends_at)).toBe(Date.parse(se.ends_at));
      if (se.kind === "official") {
        expect(se.turn_minutes).toBe(90);
        expect(own).toHaveLength(2);
        // 09:45–11:15, 15-minute break, 11:30–13:00
        expect(Date.parse(own[1].starts_at) - Date.parse(own[0].ends_at)).toBe(15 * 60_000);
      }
    }
  });

  it("books neutral group letters: the first booking picks the hardware, the empty group frees its letter", async () => {
    const [x, y, z, w] = [await makeUser("grp-x"), await makeUser("grp-y"), await makeUser("grp-z"), await makeUser("grp-w")];
    const { data: groups } = await service.from("lab_groups").select("id, name").eq("project_id", P);
    const cart = groups!.find((g) => g.name.startsWith("Pendulum"))!.id;
    const robot = groups!.find((g) => g.name.startsWith("Tumbller"))!.id;
    const { data: t } = await service.from("turns").select("session_id, starts_at").eq("id", turnsKitA[turnsKitA.length - 2]).single();
    const slot = { p_session_id: t!.session_id, p_starts_at: t!.starts_at };
    const letterOf = async (bookingId: string) =>
      (await service.from("bookings").select("turns!inner(letter, kits!inner(label))").eq("id", bookingId).single()).data!.turns;

    const a = await x.client.rpc("book_group", { ...slot, p_letter: "C", p_group_id: robot, p_kind: "team", p_seats: 2, p_open: true });
    expect(a.error).toBeNull();
    expect(await letterOf(a.data!)).toMatchObject({ letter: "C", kits: { label: expect.stringMatching(/^Tumbller/) } });

    const wrongHw = await y.client.rpc("book_group", { ...slot, p_letter: "C", p_group_id: cart, p_kind: "solo" });
    expect(wrongHw.error?.message).toBe("group_other_hardware");
    const join = await y.client.rpc("book_group", { ...slot, p_letter: "C", p_group_id: robot, p_kind: "solo" });
    expect(join.error).toBeNull();
    expect((await letterOf(join.data!)).letter).toBe("C");

    const tooFar = await z.client.rpc("book_group", { ...slot, p_letter: "Z", p_group_id: cart, p_kind: "solo" });
    expect(tooFar.error?.message).toBe("group_not_found");

    // 3 carts: groups A, B, D take them; a fourth cart group is refused.
    for (const [u, letter] of [[z, "A"], [w, "B"]] as const) {
      expect((await u.client.rpc("book_group", { ...slot, p_letter: letter, p_group_id: cart, p_kind: "solo" })).error).toBeNull();
    }
    const v = await makeUser("grp-v");
    expect((await v.client.rpc("book_group", { ...slot, p_letter: "D", p_group_id: cart, p_kind: "solo" })).error).toBeNull();
    const u2 = await makeUser("grp-u");
    const fourth = await u2.client.rpc("book_group", { ...slot, p_letter: "E", p_group_id: cart, p_kind: "solo" });
    expect(fourth.error?.message).toBe("hardware_unavailable");

    // Group C empties → letter C is free again.
    expect((await x.client.rpc("cancel_booking", { p_booking_id: a.data! })).error).toBeNull();
    expect((await y.client.rpc("cancel_booking", { p_booking_id: join.data! })).error).toBeNull();
    const { data: still } = await service.from("turns").select("id").eq("session_id", slot.p_session_id).eq("starts_at", slot.p_starts_at).eq("letter", "C");
    expect(still).toHaveLength(0);
  });

  it("moves a booking in one step and keeps it when the move fails", async () => {
    const [m, other] = [await makeUser("mover"), await makeUser("blocker")];
    const { data: groups } = await service.from("lab_groups").select("id, name").eq("project_id", P);
    const cart = groups!.find((g) => g.name.startsWith("Pendulum"))!.id;
    const robot = groups!.find((g) => g.name.startsWith("Tumbller"))!.id;
    // Second slot of a session uses continuous letters H–N (after 7 units A–G in slot 1).
    const { data: t } = await service.from("turns").select("session_id, starts_at").eq("id", turnsKitA[turnsKitA.length - 3]).single();
    const slot = { p_session_id: t!.session_id, p_starts_at: t!.starts_at };
    // Slot 1's letter "A" is rejected in slot 2.
    const wrongSlot = await m.client.rpc("book_group", { ...slot, p_letter: "A", p_group_id: cart, p_kind: "solo" });
    expect(wrongSlot.error?.message).toBe("group_not_found");

    const b = await m.client.rpc("book_group", { ...slot, p_letter: "H", p_group_id: cart, p_kind: "team", p_seats: 3, p_open: true });
    expect(b.error).toBeNull();
    // Same time, other group and hardware: allowed because the old booking is freed first.
    const moved = await m.client.rpc("move_booking", { p_booking_id: b.data!, ...slot, p_letter: "I", p_group_id: robot });
    expect(moved.error).toBeNull();
    const { data: rows } = await service.from("bookings").select("id, status, seats").in("id", [b.data!, moved.data!]);
    expect(rows!.find((r) => r.id === b.data)!.status).toBe("cancelled");
    expect(rows!.find((r) => r.id === moved.data)).toMatchObject({ status: "active", seats: 3 });
    // A failed move (group J is a cart group) keeps the booking.
    expect((await other.client.rpc("book_group", { ...slot, p_letter: "J", p_group_id: cart, p_kind: "solo" })).error).toBeNull();
    const bad = await m.client.rpc("move_booking", { p_booking_id: moved.data!, ...slot, p_letter: "J", p_group_id: robot });
    expect(bad.error?.message).toBe("group_other_hardware");
    expect((await service.from("bookings").select("status").eq("id", moved.data!).single()).data?.status).toBe("active");
  });

  it("allows booking and updating an ongoing turn right up until ends_at, then rejects with turn_ended", async () => {
    const u = await makeUser("live");
    const nowMs = Date.now();
    const { data: liveSess } = await service.from("sessions").insert({
      project_id: P,
      starts_at: new Date(nowMs - 50 * 60_000).toISOString(),
      ends_at: new Date(nowMs + 10 * 60_000).toISOString(),
      kind: "optional",
      turn_minutes: 60,
      gap_minutes: 0,
    }).select("id").single();
    const { data: pastSess } = await service.from("sessions").insert({
      project_id: P,
      starts_at: new Date(nowMs - 120 * 60_000).toISOString(),
      ends_at: new Date(nowMs - 30 * 60_000).toISOString(),
      kind: "optional",
      turn_minutes: 90,
      gap_minutes: 0,
    }).select("id").single();
    try {
      const { data: liveTurn } = await service.from("turns").select("id").eq("session_id", liveSess!.id).limit(1).single();
      const { data: pastTurn } = await service.from("turns").select("id").eq("session_id", pastSess!.id).limit(1).single();

      const ok = await u.client.rpc("book_turn", { p_turn_id: liveTurn!.id, p_lab_id: null as unknown as string, p_kind: "solo" });
      expect(ok.error).toBeNull();
      const resized = await u.client.rpc("update_booking", { p_booking_id: ok.data!, p_seats: 2, p_open: true });
      expect(resized.error).toBeNull();

      const ended = await u.client.rpc("book_turn", { p_turn_id: pastTurn!.id, p_lab_id: null as unknown as string, p_kind: "solo" });
      expect(ended.error?.message).toBe("turn_ended");
    } finally {
      if (liveSess) await service.from("sessions").delete().eq("id", liveSess.id);
      if (pastSess) await service.from("sessions").delete().eq("id", pastSess.id);
    }
  });

  it("lets teammates atomically claim 1 seat from a multi-seat booking into their own independent booking", async () => {
    const [alice, bob, carol] = [await makeUser("clm-a"), await makeUser("clm-b"), await makeUser("clm-c")];
    const turn = turnsKitB[turnsKitB.length - 5];
    const before = await taken(turn);
    const team = await alice.client.rpc("book_turn", { p_turn_id: turn, p_lab_id: null as unknown as string, p_kind: "team", p_seats: 2, p_open: true });
    expect(team.error).toBeNull();

    // Owner cannot claim their own seat.
    const selfClaim = await alice.client.rpc("claim_seat", { p_booking_id: team.data! });
    expect(selfClaim.error?.message).toBe("cannot_claim_own");

    // Bob claims 1 of Alice's 2 seats → Alice drops to 1, Bob owns 1, total stays unchanged.
    const claimed = await bob.client.rpc("claim_seat", { p_booking_id: team.data! });
    expect(claimed.error).toBeNull();
    expect(await taken(turn)).toBe(before + 2);
    const { data: srcAfter } = await service.from("bookings").select("seats, kind").eq("id", team.data!).single();
    expect(srcAfter).toMatchObject({ seats: 1, kind: "solo" });

    // No extra seat left for Carol (Alice keeps her own seat).
    const noLeft = await carol.client.rpc("claim_seat", { p_booking_id: team.data! });
    expect(noLeft.error?.message).toBe("no_claimable_seat");

    // Alice cannot cancel Bob's claimed seat.
    const sabotage = await alice.client.rpc("cancel_booking", { p_booking_id: claimed.data! });
    expect(sabotage.error?.message).toBe("booking_not_found");
  });

  it("lets an admin move a booking between groups of the same hardware at the same time and frees an empty bench", async () => {
    const [solo, team, staff] = [await makeUser("mv-solo"), await makeUser("mv-team"), await makeUser("mv-admin")];
    const { data: groups } = await service.from("lab_groups").select("id, name").eq("project_id", P);
    const cartId = groups!.find((g) => g.name.startsWith("Pendulum"))!.id;
    // Use an unused slot (index length - 6) and sort deterministically by turn id.
    const { data: refTurn } = await service.from("turns").select("session_id, starts_at").eq("id", turnsKitA[turnsKitA.length - 6]).single();
    const { data: slotTurns } = await service
      .from("turns")
      .select("id, kit:kits!inner(lab_group_id, available)")
      .eq("session_id", refTurn!.session_id)
      .eq("starts_at", refTurn!.starts_at)
      .order("id");
    const cartTurns = (slotTurns ?? []).filter((x) => (x.kit as unknown as { lab_group_id: string; available: boolean }).lab_group_id === cartId && (x.kit as unknown as { available: boolean }).available);
    expect(cartTurns.length).toBeGreaterThanOrEqual(2);
    const [turn1, turn2] = [cartTurns[0].id, cartTurns[1].id];
    const before1 = await taken(turn1);
    const before2 = await taken(turn2);

    // Solo books 1 seat on bench 1; team books 4 seats on bench 2.
    const b1 = await solo.client.rpc("book_turn", { p_turn_id: turn1, p_lab_id: null as unknown as string, p_kind: "solo" });
    const b2 = await team.client.rpc("book_turn", { p_turn_id: turn2, p_lab_id: null as unknown as string, p_kind: "team", p_seats: 4, p_open: true });
    expect(b1.error).toBeNull();
    expect(b2.error).toBeNull();

    // Non-admin cannot move bookings.
    const denied = await solo.client.rpc("admin_move_booking", { p_booking_id: b1.data!, p_target_turn_id: turn2 });
    expect(denied.error?.message).toBe("admin_only");

    // Promote staff to admin, move solo from bench 1 → bench 2 (making bench 2 = 5/5 and freeing bench 1).
    await service.from("project_staff").insert({ project_id: P, email: staff.email });
    try {
      const moved = await staff.client.rpc("admin_move_booking", { p_booking_id: b1.data!, p_target_turn_id: turn2 });
      expect(moved.error).toBeNull();
      expect(moved.data?.[0]?.old_letter).toBeTruthy();
      expect(moved.data?.[0]?.new_letter).toBeTruthy();
      expect(moved.data?.[0]?.old_letter).not.toBe(moved.data?.[0]?.new_letter);

      // Old bench is now completely empty and its letter is cleared.
      if (before1 === 0) {
        const { data: oldAfter } = await service.from("turns").select("letter").eq("id", turn1).single();
        expect(oldAfter?.letter).toBeNull();
      }
      expect(await taken(turn1)).toBe(before1);
      expect(await taken(turn2)).toBe(before2 + 5);
    } finally {
      await service.from("project_staff").delete().eq("project_id", P).eq("email", staff.email);
    }
  });

  it("enforces optional booking_window_days so students cannot book sessions too far ahead", async () => {
    const u = await makeUser("win-u");
    const farTurn = turnsKitA[turnsKitA.length - 1];
    const { data: prev } = await service.from("projects").select("booking_window_days").eq("id", P).single();
    try {
      await service.from("projects").update({ booking_window_days: 1 }).eq("id", P);
      const blocked = await u.client.rpc("book_turn", { p_turn_id: farTurn, p_lab_id: null as unknown as string, p_kind: "solo" });
      expect(blocked.error?.message).toBe("booking_too_early");
    } finally {
      await service.from("projects").update({ booking_window_days: prev?.booking_window_days ?? null }).eq("id", P);
    }
  });

  it("does not purge personal data before the deletion date", async () => {
    const { data } = await service.rpc("purge_personal_data", {});
    expect(data).toBe("not_due");
  });

  it("rate-limits by key", async () => {
    const key = `test:${tag}`;
    const hits = [];
    for (let i = 0; i < 4; i++) hits.push((await service.rpc("rate_limit_hit", { p_key: key, p_limit: 3, p_window_seconds: 60 })).data);
    expect(hits).toEqual([true, true, true, false]);
    await service.from("rate_limits").delete().eq("key", key);
  });

  it("filters generated turns by included_group_ids and rejects foreign group IDs", async () => {
    const { data: groups } = await service.from("lab_groups").select("id").eq("project_id", P).order("sort");
    expect((groups ?? []).length).toBeGreaterThanOrEqual(2);
    const keepGroupId = groups![0].id;
    const { data: sess, error: insErr } = await service
      .from("sessions")
      .insert({
        project_id: P,
        starts_at: "2027-02-10T09:00:00Z",
        ends_at: "2027-02-10T10:00:00Z",
        kind: "official",
        turn_minutes: 60,
        gap_minutes: 0,
        included_group_ids: [keepGroupId],
      })
      .select("id")
      .single();
    expect(insErr).toBeNull();
    try {
      const { data: genTurns } = await service
        .from("turns")
        .select("id, kits!inner(lab_group_id)")
        .eq("session_id", sess!.id);
      expect((genTurns ?? []).length).toBeGreaterThan(0);
      for (const t of genTurns ?? []) {
        const kit = t.kits as unknown as { lab_group_id: string };
        expect(kit.lab_group_id).toBe(keepGroupId);
      }

      // Cross-project or nonexistent group UUID must be rejected by validate_included_group_ids().
      const bad = await service
        .from("sessions")
        .update({ included_group_ids: ["00000000-0000-0000-0000-000000000001"] })
        .eq("id", sess!.id);
      expect(bad.error?.code).toBe("23503");
    } finally {
      await service.from("sessions").delete().eq("id", sess!.id);
    }
  });

  it("regenerates unbooked turns when session time/turns change and preserves booked turns", async () => {
    const u = await makeUser("sess-edit");
    const { data: groups } = await service.from("lab_groups").select("id").eq("project_id", P).order("sort");
    const groupId = groups![0].id;
    const { data: sess, error: insErr } = await service
      .from("sessions")
      .insert({
        project_id: P,
        starts_at: "2027-02-12T09:00:00Z",
        ends_at: "2027-02-12T11:00:00Z",
        kind: "official",
        turn_minutes: 60,
        gap_minutes: 0,
        included_group_ids: [groupId],
      })
      .select("id")
      .single();
    expect(insErr).toBeNull();
    try {
      // Unbooked session: changing to 10:00–12:00 with 60m turns + 0 gap replaces all empty turns cleanly.
      const { error: updErr } = await service
        .from("sessions")
        .update({ starts_at: "2027-02-12T10:00:00Z", ends_at: "2027-02-12T12:00:00Z", turn_minutes: 60, gap_minutes: 0 })
        .eq("id", sess!.id);
      expect(updErr).toBeNull();
      const { data: regenTurns } = await service
        .from("turns")
        .select("id, starts_at")
        .eq("session_id", sess!.id)
        .order("starts_at");
      expect((regenTurns ?? []).length).toBeGreaterThan(0);
      expect(regenTurns!.every((t) => new Date(t.starts_at).toISOString() >= "2027-02-12T10:00:00.000Z")).toBe(true);

      // Book one turn, then trigger regeneration — booked turn and booking must stay intact.
      const bookedTurnId = regenTurns![0].id;
      const booked = await u.client.rpc("book_turn", { p_turn_id: bookedTurnId, p_lab_id: null as unknown as string, p_kind: "solo" });
      expect(booked.error).toBeNull();
      const { error: hwErr } = await service
        .from("sessions")
        .update({ included_group_ids: null })
        .eq("id", sess!.id);
      expect(hwErr).toBeNull();
      const { data: stillActive } = await service
        .from("bookings")
        .select("status, turn_id")
        .eq("id", booked.data!)
        .single();
      expect(stillActive).toEqual({ status: "active", turn_id: bookedTurnId });
    } finally {
      await service.from("sessions").delete().eq("id", sess!.id);
    }
  });
});
