import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { AdminActiveFilters, AdminFilterButton, AdminViewButton, type FilterSection } from "@/components/AdminListControls";
import { AdminCancelBookingModal } from "@/components/AdminCancelBookingModal";
import { AdminMoveBooking, type MoveOption } from "@/components/AdminMoveBooking";
import { AdminScopeTabs } from "@/components/AdminScopeTabs";
import { BookingSettingsModal } from "@/components/BookingSettingsModal";
import { ExportBookingsModal } from "@/components/ExportBookingsModal";
import { Flash } from "@/components/Flash";
import { Icon } from "@/components/Icon";
import { PageHeader } from "@/components/PageHeader";
import { PageSizeSelect } from "@/components/PageSizeSelect";
import { Pagination } from "@/components/Pagination";
import { ReserveSeatsModal, type ReserveSessionOption } from "@/components/ReserveSeatsModal";
import { Seats } from "@/components/Seats";
import { requireAdmin } from "@/lib/auth";
import {
  ADMIN_PREFS_COOKIE,
  adminView,
  parseMultiParam,
  DEFAULT_ADMIN_PAGE_SIZE,
  paginateSlice,
  parseAdminPrefs,
  parsePageSize,
  shouldShowPageSize,
} from "@/lib/admin-prefs";
import { projectShortName } from "@/lib/brand";
import { projectRecurringSupply, summariseCapacity, type CapacityRow, type SeriesForProjection } from "@/lib/capacity";
import { deriveDisplayName } from "@/lib/display-name";
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";
import { getPublicSchedule, listProjectCourses } from "@/lib/public";
import { sessionKindLabel, splitGroupName, timeKey } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { addDays, berlinDay, berlinMidnight, formatDay, formatRange, formatShortDay } from "@/lib/time";
import { summarizeUtilizationFromTurns } from "@/lib/utilization";
import { adminCancelBooking, adminMoveBooking, adminReserve, saveBookingRules } from "../actions";

export const metadata: Metadata = { title: "Bookings" };

type TurnWithBookings = {
  id: string;
  session_id: string;
  starts_at: string;
  ends_at: string;
  letter: string | null;
  kit: { id: string; label: string; lab_group_id: string; available: boolean; lab_group: { name: string; seats_per_turn: number } | null } | null;
  bookings: { id: string; course_id: string | null; kind: string; seats: number; open_to_join: boolean; status: string; user_id: string | null; admin_note: string | null; booking_members?: { id: string; email: string }[]; team?: { name: string } | null }[];
};

const ALL_UPCOMING = "all-upcoming";
const ALL_SESSIONS = "all";

export default async function AdminBookingsPage({ searchParams }: PageProps<"/[project]/admin/bookings">) {
  const [sp, cookieStore, me, ctx, supabase] = await Promise.all([
    searchParams,
    cookies(),
    requireAdmin(),
    requireRouteContext(),
    createClient(),
  ]);
  const settings = ctx.project;
  const base = projectHref(ctx.slug);
  const courses = await listProjectCourses(settings.id);
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const rawCourseParam = typeof sp.course === "string" ? sp.course.trim().toLowerCase() : "";
  const activeCourseFilter =
    courses.find((c) => c.slug === rawCourseParam) ??
    (!me.isLabAdmin && ctx.course ? ctx.course : null);
  const allowedCoursesForStaff =
    me.isLabAdmin || !me.staffCourseIds
      ? courses
      : courses.filter((c) => me.staffCourseIds!.includes(c.id));

  const prefs = parseAdminPrefs(cookieStore.get(ADMIN_PREFS_COOKIE)?.value);
  const perPage = parsePageSize(sp.perPage, prefs.bookingsPerPage ?? DEFAULT_ADMIN_PAGE_SIZE);

  const [{ data: sessionsData }, { data: groups }, { data: capReport }, { data: activeSeries }, { data: holidaysData }] = await Promise.all([
    supabase
      .from("sessions")
      .select("id, starts_at, ends_at, kind, cancelled, max_people, course_ids")
      .eq("project_id", settings.id)
      .order("starts_at"),
    supabase.from("lab_groups").select("id, name, seats_per_turn, booking_mode, max_team_size, kits(id, available)").eq("project_id", settings.id).order("sort"),
    me.isLabAdmin ? supabase.rpc("capacity_report", { p_project_id: settings.id }) : Promise.resolve({ data: [] }),
    me.isLabAdmin
      ? supabase
          .from("session_series")
          .select("start_time, end_time, turn_minutes, gap_minutes, included_group_ids, freq, interval_n, weekdays, monthly_mode, start_date, ends_type, ends_on, ends_count, active, generated_count, last_generated_date")
          .eq("project_id", settings.id)
          .eq("active", true)
      : Promise.resolve({ data: [] }),
    supabase.from("project_holidays").select("start_date, end_date").eq("project_id", settings.id),
  ]);

  const today = berlinDay(new Date(), settings.timezone);
  const { data: projectExtra } = await supabase
    .from("projects")
    .select("last_regular_day")
    .eq("id", settings.id)
    .maybeSingle();
  const forecastHorizon = projectExtra?.last_regular_day ?? addDays(today, 90);
  const projectedSupply = projectRecurringSupply({
    series: (activeSeries ?? []) as SeriesForProjection[],
    hardware: (groups ?? []).map((g) => ({
      id: g.id,
      seats_per_turn: g.seats_per_turn,
      available_kits: ((g.kits as { available: boolean }[] | null) ?? []).filter((k) => k.available).length,
    })),
    defaultTurnMinutes: settings.turn_minutes,
    today,
    maxDate: forecastHorizon,
    holidays: (holidaysData ?? []).map((h) => ({ start: h.start_date, end: h.end_date })),
  });
  const capacitySummary = summariseCapacity((capReport ?? []) as CapacityRow[], projectedSupply);
  const shortCount = capacitySummary.filter((g) => g.status === "short").length;
  const tightCount = capacitySummary.filter((g) => g.status === "tight").length;

  const tz = settings.timezone;
  const sessions = (sessionsData ?? []).filter((s) => {
    if (!me.isLabAdmin && me.staffCourseIds && s.course_ids && s.course_ids.length > 0) {
      if (!s.course_ids.some((cid) => me.staffCourseIds!.includes(cid))) return false;
    }
    if (activeCourseFilter && s.course_ids && s.course_ids.length > 0) {
      if (!s.course_ids.includes(activeCourseFilter.id)) return false;
    }
    return true;
  });
  const now = new Date();
  const nowIso = now.toISOString();
  const upcomingSessions = sessions.filter((s) => new Date(s.ends_at) > now);
  const pastSessions = sessions.filter((s) => new Date(s.ends_at) <= now);
  const sessionById = new Map(sessions.map((s) => [s.id, s]));

  // Scope: Upcoming / All / Past (like Sessions), optionally narrowed to one session from Filter.
  // Older links still work: ?session=all-upcoming, ?session=all, ?session=<id>.
  type When = "upcoming" | "all" | "past";
  const rawSession = typeof sp.session === "string" ? sp.session : "";
  const singleSession = rawSession && rawSession !== ALL_UPCOMING && rawSession !== ALL_SESSIONS ? sessionById.get(rawSession) : undefined;
  const legacyWhen: When | null = rawSession === ALL_SESSIONS ? "all" : rawSession === ALL_UPCOMING ? "upcoming" : null;
  const whenParam = sp.when === "all" || sp.when === "past" || sp.when === "upcoming" ? (sp.when as When) : null;
  const when: When =
    whenParam ??
    legacyWhen ??
    (singleSession ? (new Date(singleSession.ends_at) <= now ? "past" : "upcoming") : upcomingSessions.length > 0 ? "upcoming" : "all");
  const scopeSessions = when === "all" ? sessions : when === "past" ? pastSessions : upcomingSessions;
  const isMultiSession = !singleSession;

  const targetSessionIds = singleSession ? [singleSession.id] : scopeSessions.map((s) => s.id);

  // Student email search (older ?q= links search the same way).
  const rawEmail = typeof sp.email === "string" ? sp.email : typeof sp.q === "string" ? sp.q : "";
  const query = rawEmail.trim().toLowerCase();
  const groupFilter = parseMultiParam(sp.group);
  const view = adminView(prefs, "bookingsView");
  const hwFilter = parseMultiParam(sp.hw);
  const kindFilter = parseMultiParam(sp.kind, ["solo", "team", "reserved"]);
  const bookableUpcomingSessionIds = upcomingSessions.filter((s) => !s.cancelled).map((s) => s.id);

  const [{ data: turnsData }, { data: reserveTurnRows }, { data: activeBookingScopeRows }, otherCourseSchedRows, { data: groupOverridesData }] = await Promise.all([
    targetSessionIds.length > 0
      ? supabase
          .from("turns")
          .select(
            "id, session_id, starts_at, ends_at, letter, kit:kits(id, label, lab_group_id, available, lab_group:lab_groups(name, seats_per_turn)), bookings(id, course_id, kind, seats, open_to_join, status, user_id, admin_note, team:project_teams(name), booking_members(id, email))",
          )
          .eq("project_id", settings.id)
          .in("session_id", targetSessionIds)
          .order("starts_at")
      : Promise.resolve({ data: [] }),
    !isMultiSession && bookableUpcomingSessionIds.length > 0
      ? supabase
          .from("turns")
          .select("session_id, starts_at, ends_at")
          .eq("project_id", settings.id)
          .in("session_id", bookableUpcomingSessionIds)
          .gt("ends_at", nowIso)
          .order("starts_at")
      : Promise.resolve({ data: null }),
    supabase
      .from("bookings")
      .select("course_id, turns!inner(session_id)")
      .eq("project_id", settings.id)
      .eq("status", "active"),
    !me.isLabAdmin && allowedCoursesForStaff[0]
      ? getPublicSchedule(
          berlinMidnight(addDays(today, -14), tz),
          berlinMidnight(addDays(today, 170), tz),
          settings.id,
          { fresh: true, courseId: allowedCoursesForStaff[0].id },
        )
      : Promise.resolve([]),
    courses.length > 0
      ? supabase
          .from("lab_group_course_settings")
          .select("lab_group_id, course_id, seats_per_turn")
          .eq("project_id", settings.id)
      : Promise.resolve({ data: [] }),
  ]);

  // For GDPR-isolated Course Staff, count anonymized other-course benches per slot from public_schedule (zero PII!).
  const otherCourseBenchesBySlot = new Map<string, number>();
  for (const r of otherCourseSchedRows) {
    if (r.is_other_course) {
      const key = timeKey(r.session_id, r.starts_at);
      otherCourseBenchesBySlot.set(key, (otherCourseBenchesBySlot.get(key) ?? 0) + 1);
    }
  }

  const upcomingSessionIdSet = new Set(upcomingSessions.map((s) => s.id));
  const pastSessionIdSet = new Set(pastSessions.map((s) => s.id));
  let upcomingBookingsCount = 0;
  let pastBookingsCount = 0;
  for (const row of (activeBookingScopeRows ?? []) as unknown as { course_id: string | null; turns: { session_id: string } }[]) {
    if (activeCourseFilter && row.course_id !== activeCourseFilter.id) continue;
    const sid = row.turns?.session_id;
    if (sid && upcomingSessionIdSet.has(sid)) upcomingBookingsCount += 1;
    else if (sid && pastSessionIdSet.has(sid)) pastBookingsCount += 1;
  }
  const allBookingsCount = upcomingBookingsCount + pastBookingsCount;

  const turns = (turnsData ?? []) as unknown as TurnWithBookings[];
  const activeHardware = (groups ?? []).filter((g) => ((g.kits as { available: boolean }[] | null) ?? []).some((k) => k.available));

  // When searching, resolve all booked user emails so email filtering matches across all pages.
  // Otherwise, defer email lookup until after pagination so we only fetch emails for the visible page.
  let emailOf = new Map<string, string>();
  if (query) {
    const allUserIds = [...new Set(turns.flatMap((t) => t.bookings.filter((b) => b.status === "active" && b.user_id).map((b) => b.user_id!)))];
    if (allUserIds.length > 0) {
      const { data: emails } = await createAdminClient().rpc("emails_for_users", { p_ids: allUserIds });
      emailOf = new Map((emails ?? []).map((e) => [e.user_id, e.email]));
    }
  }
  // Group size belongs to each hardware type, honoring Option 1A per-course overrides!
  const overrideSeatsMap = new Map<string, number>();
  for (const ov of groupOverridesData ?? []) {
    overrideSeatsMap.set(`${ov.lab_group_id}|${ov.course_id}`, ov.seats_per_turn);
  }
  const capOf = (t: TurnWithBookings, cid?: string | null) => {
    const resolvedCourseId = cid !== undefined ? cid : (t.bookings.find((b) => b.status === "active")?.course_id ?? null);
    if (resolvedCourseId && t.kit?.lab_group_id) {
      const ov = overrideSeatsMap.get(`${t.kit.lab_group_id}|${resolvedCourseId}`);
      if (ov !== undefined) return ov;
    }
    return t.kit?.lab_group?.seats_per_turn ?? settings.seats_per_turn ?? 5;
  };

  const utilization = summarizeUtilizationFromTurns(
    turns.map((t) => ({
      sessionId: t.session_id,
      startsAt: t.starts_at,
      endsAt: t.ends_at,
      hardware: splitGroupName(t.kit?.lab_group?.name ?? "Hardware").name,
      kitAvailable: Boolean(t.kit?.available),
      seatsTaken: t.bookings.filter((b) => b.status === "active").reduce((n, b) => n + b.seats, 0),
      sessionMaxPeople: sessionById.get(t.session_id)?.max_people ?? null,
      capacity: capOf(t),
    })),
    settings.seats_per_turn ?? 5,
    tz,
  );

  // Group turns by (session_id, starts_at) so multi-session view shows every day & time cleanly.
  const bySlot = new Map<string, { sessionId: string; at: string; end: string; turns: TurnWithBookings[] }>();
  for (const t of turns) {
    const key = `${t.session_id}|${t.starts_at}`;
    const slot = bySlot.get(key) ?? { sessionId: t.session_id, at: t.starts_at, end: t.ends_at, turns: [] };
    slot.turns.push(t);
    bySlot.set(key, slot);
  }
  const timeSlots = [...bySlot.values()].sort((a, b) => a.at.localeCompare(b.at));

  // Build upcoming bookable session/time options for the top-right Reserve seats modal.
  const slotsBySession = new Map<string, Map<string, { at: string; end: string }>>();
  const sourceReserveRows =
    reserveTurnRows ??
    turns
      .filter((t) => new Date(t.ends_at) > now)
      .map((t) => ({ session_id: t.session_id, starts_at: t.starts_at, ends_at: t.ends_at }));
  for (const r of sourceReserveRows) {
    const map = slotsBySession.get(r.session_id) ?? new Map<string, { at: string; end: string }>();
    if (!map.has(r.starts_at)) map.set(r.starts_at, { at: r.starts_at, end: r.ends_at });
    slotsBySession.set(r.session_id, map);
  }
  const reserveSessions: ReserveSessionOption[] = upcomingSessions
    .filter((s) => !s.cancelled && (slotsBySession.get(s.id)?.size ?? 0) > 0)
    .map((s) => ({
      id: s.id,
      label: [
        `${formatShortDay(s.starts_at, tz)} ${formatRange(s.starts_at, s.ends_at, tz)}`,
        sessionKindLabel(s.kind),
      ].filter(Boolean).join(" · "),
      courseIds: s.course_ids,
      slots: [...(slotsBySession.get(s.id)?.values() ?? [])]
        .sort((a, b) => a.at.localeCompare(b.at))
        .map((sl) => ({ at: sl.at, label: formatRange(sl.at, sl.end, tz) })),
    }));
  const reserveHardware = activeHardware.map((g) => ({ id: g.id, name: splitGroupName(g.name).name, seats: g.seats_per_turn }));

  type Slot = (typeof timeSlots)[number];
  const sessionOptionLabel = (x: { starts_at: string; ends_at: string; kind: string; cancelled: boolean }) =>
    `${formatShortDay(x.starts_at, tz)} ${formatRange(x.starts_at, x.ends_at, tz)}${sessionKindLabel(x.kind) ? ` · ${sessionKindLabel(x.kind)}` : ""}${x.cancelled ? " (cancelled)" : ""}`;
  // Filter choices come from the bookings in the selected session(s).
  const bookedHardware = new Map<string, string>();
  const bookedKinds = new Set<string>();
  for (const t of turns) {
    const active = t.bookings.filter((b) => b.status === "active");
    if (active.length === 0) continue;
    if (t.kit?.lab_group_id) bookedHardware.set(t.kit.lab_group_id, splitGroupName(t.kit.lab_group?.name ?? "Hardware").name);
    for (const b of active) bookedKinds.add(b.kind);
  }
  const bookedLetters = [...new Set(turns.filter((t) => t.letter && t.bookings.some((b) => b.status === "active")).map((t) => t.letter!))].sort(
    (a, b) => a.length - b.length || a.localeCompare(b),
  );
  const KIND_LABEL: Record<string, string> = { solo: "Solo", team: "Team", reserved: "Reserved by staff" };
  const filterSections: FilterSection[] = [
    {
      key: "hw",
      label: "Hardware",
      options: [...bookedHardware].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label })),
    },
    { key: "group", label: "Group", options: bookedLetters.map((l) => ({ value: l, label: `Group ${l}` })) },
    {
      key: "kind",
      label: "Booking type",
      options: ["solo", "team", "reserved"].filter((k) => bookedKinds.has(k)).map((k) => ({ value: k, label: KIND_LABEL[k] })),
    },
  ];
  filterSections.unshift({
    key: "session",
    label: "Session",
    options: scopeSessions.map((x) => ({ value: x.id, label: sessionOptionLabel(x) })),
  });
  const activeFilters = { session: singleSession ? [singleSession.id] : [], hw: hwFilter, group: groupFilter, kind: kindFilter };
  const searchFilter = {
    key: "email",
    label: "Student name or email",
    placeholder: "Name or email, e.g. Max or j.doe",
    value: rawEmail.trim(),
  };
  const filterQs = Object.entries(activeFilters)
    .filter(([k, v]) => k !== "session" && v.length)
    .map(([k, v]) => `&${k}=${encodeURIComponent(v.join(","))}`)
    .join("");

  /** Same-hardware groups in this time slot that have room for this booking (fullest first, then one empty bench). */
  const moveOptionsFor = (slot: Slot, sessionCancelled: boolean, t: TurnWithBookings, b: TurnWithBookings["bookings"][number]): MoveOption[] => {
    const canMove = new Date(slot.end) > now && !sessionCancelled && Boolean(t.kit?.lab_group_id);
    const moveOptions: MoveOption[] = [];
    if (canMove) {
      const sameHwTurns = slot.turns
        .filter((other) => other.id !== t.id && other.kit?.available && other.kit.lab_group_id === t.kit?.lab_group_id)
        .filter((other) => {
          // Option 2A: keep each booked bench single-course!
          if (!b.course_id) return true;
          return !other.bookings.some((ob) => ob.status === "active" && ob.course_id && ob.course_id !== b.course_id);
        })
        .map((other) => {
          const otherTaken = other.bookings
            .filter((ob) => ob.status === "active")
            .reduce((n, ob) => n + ob.seats, 0);
          const otherCap = capOf(other, b.course_id);
          return { other, otherTaken, otherCap, otherFree: Math.max(otherCap - otherTaken, 0) };
        })
        .filter((x) => x.otherFree >= b.seats);
      const startedTargets = sameHwTurns
        .filter((x) => x.otherTaken > 0)
        .sort((a, b2) => b2.otherTaken - a.otherTaken || (a.other.letter ?? "ZZ").localeCompare(b2.other.letter ?? "ZZ"));
      for (const x of startedTargets) {
        moveOptions.push({
          turnId: x.other.id,
          label: `Group ${x.other.letter ?? "?"} (${x.otherTaken}/${x.otherCap} booked · ${x.otherFree} free)`,
        });
      }
      const emptyTarget = sameHwTurns.find((x) => x.otherTaken === 0);
      if (emptyTarget) {
        moveOptions.push({
          turnId: emptyTarget.other.id,
          label: `Empty bench (0/${emptyTarget.otherCap} booked · starts a new group)`,
        });
      }
    }
    return moveOptions;
  };

  /** Move and Cancel buttons for one booking, shared by the grouped and table views. */
  const actionsFor = (
    b: TurnWithBookings["bookings"][number],
    t: TurnWithBookings,
    hw: string,
    summary: string,
    recipientEmails: string[],
    moveOptions: MoveOption[],
  ) => (
        <div className="flex shrink-0 items-center gap-1.5">
          {moveOptions.length > 0 && (
            <AdminMoveBooking
              action={adminMoveBooking}
              bookingId={b.id}
              returnTo={ret}
              summary={summary}
              currentGroup={t.letter ?? "?"}
              hardware={hw}
              hasEmail={recipientEmails.length > 0}
              recipientEmails={recipientEmails}
              options={moveOptions}
            />
          )}
          <AdminCancelBookingModal
            action={adminCancelBooking}
            bookingId={b.id}
            returnTo={ret}
            summary={summary}
            recipientEmails={recipientEmails}
          />
        </div>
  );

  const renderedSlots = timeSlots
    .map((slot) => {
      const slotSession = sessionById.get(slot.sessionId);
      const inService = slot.turns.filter((t) => t.kit?.available);
      const totalCap = inService.reduce((n, t) => n + capOf(t), 0);
      const bookedTurns = slot.turns
        .filter((t) => hwFilter.length === 0 || hwFilter.includes(t.kit?.lab_group_id ?? ""))
        .map((t) => ({
          t,
          active: t.bookings.filter(
            (b) =>
              b.status === "active" &&
              (!activeCourseFilter || b.course_id === activeCourseFilter.id) &&
              (kindFilter.length === 0 || kindFilter.includes(b.kind)),
          ),
        }))
        .filter((x) => x.active.length > 0)
        .filter((x) => groupFilter.length === 0 || groupFilter.includes(x.t.letter ?? ""))
        .filter((x) => {
          if (!query) return true;
          // Matches a student's email, derived name, teammate email/name, or the note on a staff reservation.
          const matchesAddr = (addr: string) =>
            addr.toLowerCase().includes(query) || deriveDisplayName(addr).toLowerCase().includes(query);
          const emailsMatch = x.active.some(
            (b) =>
              (b.user_id ? matchesAddr(emailOf.get(b.user_id) ?? "") : false) ||
              (b.booking_members ?? []).some((m) => matchesAddr(m.email)),
          );
          const notesMatch = x.active.some((b) => (b.admin_note ?? "").toLowerCase().includes(query));
          return emailsMatch || notesMatch;
        })
        .sort((a, b) => (a.t.letter ?? "ZZ").localeCompare(b.t.letter ?? "ZZ"));

      const totalTaken = bookedTurns.reduce((n, x) => n + x.active.reduce((m, b) => m + b.seats, 0), 0);
      return { slot, slotSession, totalCap, bookedTurns, totalTaken };
    })
    .filter((x) => x.bookedTurns.length > 0);

  const visibleSessionIds = new Set(renderedSlots.map((x) => x.slot.sessionId));
  const visibleBookings = renderedSlots.reduce((n, x) => n + x.bookedTurns.reduce((m, t) => m + t.active.length, 0), 0);
  const visibleStudents = renderedSlots.reduce((n, x) => n + x.totalTaken, 0);

  const paged = paginateSlice(renderedSlots, sp.page, perPage);
  const showPerPage = shouldShowPageSize(renderedSlots.length, perPage);

  if (!query) {
    const pageUserIds = [
      ...new Set(
        paged.items.flatMap((slot) =>
          slot.bookedTurns.flatMap((bt) => bt.active.filter((b) => b.user_id).map((b) => b.user_id!)),
        ),
      ),
    ];
    if (pageUserIds.length > 0) {
      const { data: emails } = await createAdminClient().rpc("emails_for_users", { p_ids: pageUserIds });
      emailOf = new Map((emails ?? []).map((e) => [e.user_id, e.email]));
    }
  }

  const bookingsHref = (p: number) => {
    const qs = new URLSearchParams();
    if (activeCourseFilter && me.isLabAdmin) qs.set("course", activeCourseFilter.slug);
    qs.set("when", when);
    if (singleSession) qs.set("session", singleSession.id);
    if (query) qs.set("email", query);
    for (const [key, values] of Object.entries(activeFilters)) if (key !== "session" && values.length) qs.set(key, values.join(","));
    if (perPage !== DEFAULT_ADMIN_PAGE_SIZE || sp.perPage) qs.set("perPage", String(perPage));
    if (p > 1) qs.set("page", String(p));
    return `${base}/admin/bookings?${qs.toString()}#all-bookings`;
  };

  const scopeTotalBookings =
    when === "all" ? allBookingsCount : when === "past" ? pastBookingsCount : upcomingBookingsCount;
  const ret = `${base}/admin/bookings?when=${when}${activeCourseFilter && me.isLabAdmin ? `&course=${encodeURIComponent(activeCourseFilter.slug)}` : ""}${singleSession ? `&session=${singleSession.id}` : ""}${query ? `&email=${encodeURIComponent(query)}` : ""}${filterQs}${perPage !== DEFAULT_ADMIN_PAGE_SIZE || sp.perPage ? `&perPage=${perPage}` : ""}${paged.page > 1 ? `&page=${paged.page}` : ""}`;

  const exportSessions = sessions
    .filter((s) => !s.cancelled)
    .map((s) => ({
      id: s.id,
      label: [
        `${formatShortDay(s.starts_at, tz)} ${formatRange(s.starts_at, s.ends_at, tz)}`,
        sessionKindLabel(s.kind),
      ]
        .filter(Boolean)
        .join(" · "),
      upcoming: new Date(s.ends_at) > now,
    }));

  const rulesSummary = [
    settings.max_upcoming_bookings ? `Max ${settings.max_upcoming_bookings} upcoming` : "Unlimited upcoming",
    settings.max_bookings_per_hardware ? `Max ${settings.max_bookings_per_hardware} per hardware` : null,
    settings.booking_window_days ? `${settings.booking_window_days}d window` : null,
    settings.waitlist_enabled ? "Waitlist on" : "Waitlist off",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Bookings"
        description={
          <>
            <p>Review active reservations, move students between benches, reserve walk-in seats, or export offline lab-day sheets.</p>
            <p className="mt-2 text-xs">
              <span className="font-semibold text-fg">Active rules:</span> {rulesSummary}
            </p>
          </>
        }
        actions={
          <>
            <ExportBookingsModal
              base={base}
              sessions={exportSessions}
              hardware={(groups ?? []).map((g) => ({ id: g.id, name: splitGroupName(g.name).name }))}
              hasTeamUnitHardware={(groups ?? []).some((g) => g.booking_mode === "team_unit")}
              defaultSessionId={singleSession && !singleSession.cancelled ? singleSession.id : undefined}
            />
            {me.isLabAdmin && (
              <BookingSettingsModal
                values={{
                  maxUpcomingBookings: settings.max_upcoming_bookings,
                  maxBookingsPerHardware: settings.max_bookings_per_hardware,
                  bookingWindowDays: settings.booking_window_days,
                  expectedStudents: settings.expected_students,
                  waitlistEnabled: settings.waitlist_enabled,
                  capacityAlertsEnabled: settings.capacity_alerts_enabled,
                  notifyTeammates: settings.notify_teammates,
                }}
                saveAction={saveBookingRules}
              />
            )}
            <ReserveSeatsModal
              action={adminReserve}
              returnTo={ret}
              sessions={reserveSessions}
              defaultSessionId={singleSession && !singleSession.cancelled ? singleSession.id : undefined}
              hardware={reserveHardware}
              courses={allowedCoursesForStaff.map((c) => ({ id: c.id, code: c.code, name: c.name, slug: c.slug }))}
              defaultCourseId={activeCourseFilter?.id ?? ctx.courseId}
            />
          </>
        }
      />

      <Flash ok={sp.ok} error={sp.error} />

      {courses.length > 0 && me.isLabAdmin && (
        <div className="no-print flex flex-wrap items-center gap-2" role="navigation" aria-label="Filter bookings by course">
          <Link
            href={`${base}/admin/bookings?when=${when}`}
            className={!activeCourseFilter ? "btn btn-sm" : "btn-secondary btn-sm"}
          >
            All courses
          </Link>
          {courses.map((c) => (
            <Link
              key={c.id}
              href={`${base}/admin/bookings?when=${when}&course=${c.slug}`}
              className={activeCourseFilter?.id === c.id ? "btn btn-sm" : "btn-secondary btn-sm"}
            >
              {c.code || c.name}
            </Link>
          ))}
        </div>
      )}

      {!me.isLabAdmin && courses.length > 1 && (
        <div role="note" className="no-print rounded-xl border border-line bg-surface-muted/45 px-4 py-2.5 text-xs text-muted">
          <b className="text-fg">GDPR-scoped course view:</b> Showing only student bookings for{" "}
          <b className="text-fg">{allowedCoursesForStaff.map((c) => c.code || c.name).join(", ")}</b>. Benches booked by other courses on shared sessions are shown as anonymous counts only.
        </div>
      )}


      {capacitySummary.length > 0 && (
        <details className="group card no-print">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-sm font-semibold select-none [&::-webkit-details-marker]:hidden">
            <span className="flex flex-wrap items-center gap-2">
              <svg width={16} height={16} viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
              <span>Capacity forecast</span>
              {settings.expected_students ? (
                shortCount > 0 ? (
                  <span className="rounded-full bg-bad-bg px-2.5 py-0.5 text-xs font-semibold text-bad">
                    {shortCount} hardware {shortCount === 1 ? "type" : "types"} short
                  </span>
                ) : tightCount > 0 ? (
                  <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-semibold text-warn">
                    {tightCount} tight
                  </span>
                ) : (
                  <span className="rounded-full bg-good-bg px-2.5 py-0.5 text-xs font-semibold text-good">
                    Enough capacity
                  </span>
                )
              ) : (
                <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-muted">
                  Class size not set
                </span>
              )}
            </span>
            <span className="muted text-xs font-normal tabular-nums">
              {settings.expected_students
                ? `Based on ${settings.expected_students} expected students`
                : "Based on observed participants in this lab"}
            </span>
          </summary>
          <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <p className="muted">
                {settings.expected_students ? (
                  <>
                    Expected class size: <b className="text-fg">{settings.expected_students} students</b>
                    {projectExtra?.last_regular_day ? ` · sessions through ${projectExtra.last_regular_day}` : " · next 90 days"}
                    {settings.capacity_alerts_enabled ? " · shortage emails on" : " · shortage emails off"}.
                  </>
                ) : (
                  <>Open <b className="text-fg">Booking settings</b> above to set your expected student count and optional shortage alerts.</>
                )}
              </p>
              {settings.expected_students && (
                <span className="muted shrink-0">Adjust in Booking settings above</span>
              )}
            </div>
            <ul className="flex flex-col divide-y divide-line text-sm">
              {capacitySummary.map((g) => {
                const unitLabel = g.bookingMode === "team_unit" ? "team turns" : "seats";
                const badge =
                  g.status === "no_hardware"
                    ? { cls: "bg-surface-muted text-muted", text: "No units" }
                    : g.status === "short"
                      ? { cls: "bg-bad-bg text-bad", text: `Short by ${g.shortfall}` }
                      : g.status === "tight"
                        ? { cls: "bg-warn-bg text-warn", text: "Tight" }
                        : { cls: "bg-good-bg text-good", text: "OK" };
                return (
                  <li key={g.groupId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-semibold">{g.group}</span>
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${badge.cls}`}>{badge.text}</span>
                    </div>
                    <p className="muted text-xs tabular-nums">
                      <b className="text-fg">{g.covered}</b> / {g.needed} booked ·{" "}
                      <b className="text-fg">{g.supply}</b> open {unitLabel} left
                      {g.projectedSupply > 0 ? ` (incl. ${g.projectedSupply} scheduled recurring)` : ""}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        </details>
      )}

      {utilization.totalSlots > 0 && (
        <details className="group card no-print">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-sm font-semibold select-none [&::-webkit-details-marker]:hidden">
            <span className="flex flex-wrap items-center gap-2">
              <svg width={16} height={16} viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
              <span>Utilization summary</span>
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
                {utilization.fillRatePct}% filled · {utilization.seatsBooked}/{utilization.seatsCapacity} seats
              </span>
            </span>
            <span className="muted text-xs font-normal">Anonymous aggregates · 0% personal data</span>
          </summary>
          <div className="mt-4 flex flex-col gap-5 border-t border-line pt-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-line bg-surface-muted/40 px-3 py-2.5">
                <p className="muted text-xs">Overall fill rate</p>
                <p className="mt-0.5 text-2xl font-extrabold tabular-nums">{utilization.fillRatePct}%</p>
              </div>
              <div className="rounded-lg border border-line bg-surface-muted/40 px-3 py-2.5">
                <p className="muted text-xs">Seats booked</p>
                <p className="mt-0.5 text-2xl font-extrabold tabular-nums">
                  {utilization.seatsBooked} <span className="muted text-sm font-normal">/ {utilization.seatsCapacity}</span>
                </p>
              </div>
              <div className="rounded-lg border border-line bg-surface-muted/40 px-3 py-2.5">
                <p className="muted text-xs">Sessions</p>
                <p className="mt-0.5 text-2xl font-extrabold tabular-nums">{utilization.totalSessions}</p>
              </div>
              <div className="rounded-lg border border-line bg-surface-muted/40 px-3 py-2.5">
                <p className="muted text-xs">Full time slots</p>
                <p className="mt-0.5 text-2xl font-extrabold tabular-nums">
                  {utilization.fullSlots} <span className="muted text-sm font-normal">/ {utilization.totalSlots}</span>
                </p>
              </div>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              {utilization.byHardware.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">By hardware</h3>
                  <ul className="flex flex-col gap-2 text-sm">
                    {utilization.byHardware.map((h) => (
                      <li key={h.hardware} className="flex flex-col gap-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-medium">{h.hardware}</span>
                          <span className="muted text-xs tabular-nums">
                            {h.seatsBooked}/{h.seatsCapacity} seats ({h.fillRatePct}%) · {h.turnsBooked}/{h.turnsOffered} turns
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                          <div className="h-full rounded-full bg-accent" style={{ width: `${h.fillRatePct}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {utilization.byTimeWindow.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Peak time windows</h3>
                  <ul className="flex flex-col gap-2 text-sm">
                    {utilization.byTimeWindow.slice(0, 6).map((tw) => (
                      <li key={tw.timeWindow} className="flex flex-col gap-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-medium tabular-nums">{tw.timeWindow}</span>
                          <span className="muted text-xs tabular-nums">
                            {tw.seatsBooked}/{tw.seatsCapacity} seats ({tw.fillRatePct}%) · {tw.slotCount} {tw.slotCount === 1 ? "slot" : "slots"}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                          <div className="h-full rounded-full bg-accent" style={{ width: `${tw.fillRatePct}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <p className="muted text-xs">
              Included as a separate <b>Utilization (anonymous)</b> tab when you download Excel (.xlsx) — safe to share for capacity planning or funding reports.
            </p>
          </div>
        </details>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="all-bookings">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="all-bookings" className="scroll-mt-36 text-xl font-semibold sm:scroll-mt-28">All bookings</h2>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
              {visibleBookings}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="muted text-xs tabular-nums">
              {visibleStudents} {visibleStudents === 1 ? "student" : "students"}
              {isMultiSession && visibleSessionIds.size > 0
                ? ` across ${visibleSessionIds.size} ${visibleSessionIds.size === 1 ? "session" : "sessions"}`
                : singleSession
                  ? ` · ${formatDay(singleSession.starts_at, tz)}${
                      sessionKindLabel(singleSession.kind) || singleSession.cancelled
                        ? ` (${[sessionKindLabel(singleSession.kind), singleSession.cancelled ? "cancelled" : ""].filter(Boolean).join(", ")})`
                        : ""
                    }`
                  : ""}
            </p>
          </div>
        </div>
        {/* Same toolbar row as Sessions: which sessions on the left, Filter and View on the right. */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2.5">
          <AdminScopeTabs
            param="when"
            value={when}
            label="Show bookings for"
            clear={["session"]}
            anchor="all-bookings"
            tabs={[
              { value: "upcoming", label: "Upcoming", count: upcomingBookingsCount },
              { value: "all", label: "All", count: allBookingsCount },
              { value: "past", label: "Past", count: pastBookingsCount },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <AdminFilterButton title="Filter bookings" sections={filterSections} active={activeFilters} anchor="all-bookings" search={searchFilter} />
            <AdminViewButton
              title="Bookings view"
              prefKey="bookingsView"
              value={view}
              options={[
                { value: "slots", label: "By time slot", hint: "Bookings grouped under each time, with every group's seats." },
                { value: "table", label: "Table", hint: "One row per booking: time, group, hardware and who booked." },
              ]}
            />
          </div>
        </div>
        <AdminActiveFilters
          sections={filterSections}
          active={activeFilters}
          shown={visibleBookings}
          total={scopeTotalBookings}
          noun={["booking", "bookings"]}
          anchor="all-bookings"
          search={searchFilter}
        />

        {paged.items.length > 0 ? (
          <>
            {view === "table" ? (
            <div className="flex flex-col gap-1.5">
              <p className="muted text-xs sm:hidden">Swipe left to view all columns</p>
              <div className="card overflow-x-auto !p-0">
              <table className="w-full min-w-[40rem] text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs font-semibold text-muted">
                    <th scope="col" className="px-4 py-2.5">When</th>
                    <th scope="col" className="px-4 py-2.5">Group</th>
                    <th scope="col" className="px-4 py-2.5">Booked by</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Seats</th>
                    <th scope="col" className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {paged.items.flatMap(({ slot, slotSession, bookedTurns }) =>
                    bookedTurns.flatMap(({ t, active }) =>
                      active.map((b) => {
                        const hw = splitGroupName(t.kit?.lab_group?.name ?? "Hardware").name;
                        const studentEmail = b.user_id ? emailOf.get(b.user_id) ?? "" : "";
                        const studentName = deriveDisplayName(studentEmail);
                        const teammateList = b.booking_members ?? [];
                        const recipientEmails = [...new Set([studentEmail, ...teammateList.map((m) => m.email)].filter(Boolean))];
                        const teamTotal = teammateList.length > 0 ? 1 + teammateList.length : b.seats;
                        const summary = `${teammateList.length > 0 ? `Team (${teamTotal})` : `${b.seats} ${b.seats === 1 ? "student" : "students"}`}${studentEmail ? ` · ${studentName ? `${studentName} (${studentEmail})` : studentEmail}` : b.kind === "reserved" ? " · reserved by staff" : ""}`;
                        const moveOptions = moveOptionsFor(slot, slotSession?.cancelled ?? false, t, b);
                        return (
                          <tr key={b.id} className="align-middle">
                            <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">
                              <span className="font-semibold">{formatShortDay(slot.at, tz)}</span>
                              <span className="muted"> · {formatRange(slot.at, slot.end, tz)}</span>
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold">Group {t.letter ?? "?"}</span>
                                <span className="muted">· {hw}</span>
                                {b.course_id && courseById.get(b.course_id) && (
                                  <span className="rounded-full border border-accent/35 bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent">
                                    {courseById.get(b.course_id)!.code || courseById.get(b.course_id)!.name}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="max-w-[18rem] px-4 py-2.5">
                              {studentEmail ? (
                                <div className="flex flex-col gap-0.5">
                                  {b.team?.name && <span className="text-[11px] font-bold uppercase tracking-wide muted">{b.team.name}</span>}
                                  {studentName && <span className="truncate font-semibold text-fg">{studentName}</span>}
                                  <a className="link truncate text-xs" href={`mailto:${studentEmail}`}>{studentEmail}</a>
                                  {teammateList.length > 0 && (
                                    <span className="muted text-xs">
                                      + {teammateList.map((m) => deriveDisplayName(m.email) || m.email).join(", ")}
                                    </span>
                                  )}
                                </div>
                              ) : b.kind === "reserved" ? (
                                <span className="muted">Reserved by staff{b.admin_note ? ` (${b.admin_note})` : ""}</span>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              {teammateList.length > 0 ? `Team (${teamTotal})` : b.seats}
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex justify-end">{actionsFor(b, t, hw, summary, recipientEmails, moveOptions)}</div>
                            </td>
                          </tr>
                        );
                      }),
                    ),
                  )}
                </tbody>
              </table>
              </div>
            </div>
            ) : (
            <div className="flex flex-col gap-5">
              {paged.items.map(({ slot, slotSession, totalCap, bookedTurns, totalTaken }) => (
                <section key={`${slot.sessionId}|${slot.at}`} className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-semibold tabular-nums">
                        {isMultiSession ? `${formatShortDay(slot.at, tz)} · ` : ""}
                        {formatRange(slot.at, slot.end, tz)}
                      </h3>
                      {!me.isLabAdmin && (otherCourseBenchesBySlot.get(timeKey(slot.sessionId, slot.at)) ?? 0) > 0 && (
                        <span className="rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-muted">
                          {otherCourseBenchesBySlot.get(timeKey(slot.sessionId, slot.at))}{" "}
                          {otherCourseBenchesBySlot.get(timeKey(slot.sessionId, slot.at)) === 1 ? "bench" : "benches"} in use by other courses
                        </span>
                      )}
                    </div>
                    <span className="muted text-sm tabular-nums">
                      {totalTaken} of {totalCap} seats booked · {Math.max(totalCap - totalTaken, 0)} free
                    </span>
                  </div>

                  <ul className="flex flex-col gap-2">
                    {bookedTurns.map(({ t, active }) => {
                      const taken = active.reduce((n, b) => n + b.seats, 0);
                      const hw = splitGroupName(t.kit?.lab_group?.name ?? "Hardware").name;
                      const benchCourseId = active.find((b) => b.course_id)?.course_id ?? null;
                      const benchCourse = benchCourseId ? courseById.get(benchCourseId) : null;
                      return (
                        <li key={t.id} className="card flex flex-col gap-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-accent px-2 py-0.5 font-display text-sm font-extrabold text-accent-fg">
                                Group {t.letter ?? "?"}
                              </span>
                              <b>{hw}</b>
                              {benchCourse && (
                                <span className="rounded-full border border-accent/35 bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent">
                                  {benchCourse.code || benchCourse.name}
                                </span>
                              )}
                              {!t.kit?.available && <span className="text-xs font-semibold text-bad">unit out of service</span>}
                            </div>
                            <Seats total={capOf(t, benchCourseId)} taken={taken} closed={false} />
                          </div>
                          <ul className="flex flex-col gap-1.5 text-sm">
                            {active.map((b) => {
                              const moveOptions = moveOptionsFor(slot, slotSession?.cancelled ?? false, t, b);
                              const studentEmail = b.user_id ? emailOf.get(b.user_id) ?? "" : "";
                              const studentName = deriveDisplayName(studentEmail);
                              const teammateList = b.booking_members ?? [];
                              const recipientEmails = [...new Set([studentEmail, ...teammateList.map((m) => m.email)].filter(Boolean))];
                              const teamTotal = teammateList.length > 0 ? 1 + teammateList.length : b.seats;
                              const summary = `${teammateList.length > 0 ? `Team (${teamTotal})` : `${b.seats} ${b.seats === 1 ? "student" : "students"}`}${studentEmail ? ` · ${studentName ? `${studentName} (${studentEmail})` : studentEmail}` : b.kind === "reserved" ? " · reserved by staff" : ""}`;
                              const mailHref = studentEmail
                                ? `mailto:${studentEmail}?subject=${encodeURIComponent(`${projectShortName(settings)} lab · Group ${t.letter ?? "?"} (${formatShortDay(slot.at, tz)}, ${formatRange(slot.at, slot.end, tz)})`)}`
                                : null;

                              return (
                                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2">
                                  <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-x-2">
                                    <span className="shrink-0 text-xs font-semibold sm:text-sm">
                                      {teammateList.length > 0
                                        ? `Team (${teamTotal})`
                                        : `${b.seats} ${b.seats === 1 ? "student" : "students"}`}
                                      {b.kind === "reserved" ? ` · reserved by staff${b.admin_note ? ` (${b.admin_note})` : ""}` : ""}
                                    </span>
                                    {b.team?.name && <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold">{b.team.name}</span>}
                                    {mailHref && (
                                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                                        {studentName && <b className="text-xs sm:text-sm">{studentName}</b>}
                                        <a className="link truncate text-xs" href={mailHref} title={`Email ${studentEmail}`}>
                                          {studentEmail}
                                        </a>
                                        {teammateList.length > 0 && (
                                          <span className="muted text-xs">
                                            (+ {teammateList.map((m) => {
                                              const n = deriveDisplayName(m.email);
                                              return n ? `${n} <${m.email}>` : m.email;
                                            }).join(", ")})
                                          </span>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  {actionsFor(b, t, hw, summary, recipientEmails, moveOptions)}
                                </li>
                              );
                            })}
                          </ul>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
            )}

            <Pagination
              page={paged.page}
              totalPages={paged.totalPages}
              totalItems={paged.totalItems}
              pageSize={paged.pageSize}
              hrefFor={bookingsHref}
              label="Bookings pagination"
              perPageControl={showPerPage ? <PageSizeSelect value={perPage} prefKey="bookingsPerPage" id="bookings-per-page" /> : undefined}
            />
          </>
        ) : turns.length > 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent">
              <Icon name="bookings" className="h-5 w-5" />
            </span>
            <div className="max-w-md">
              <p className="font-semibold">
                {query || groupFilter.length || hwFilter.length || kindFilter.length ? "No bookings match these filters" : "No active bookings yet"}
              </p>
              <p className="muted mt-1 text-sm">
                {query || groupFilter.length || hwFilter.length || kindFilter.length
                  ? "Remove a filter above, or switch between Upcoming, All and Past."
                  : "Student bookings appear here automatically, or click Reserve seats above to add one manually."}
              </p>
            </div>
          </div>
        ) : (
          <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent">
              <Icon name="bookings" className="h-5 w-5" />
            </span>
            <div className="max-w-md">
              <p className="font-semibold">No turns found</p>
              <p className="muted mt-1 text-sm">
                <Link className="link" href={`${base}/admin/hardware`}>Add hardware</Link> or{" "}
                <Link className="link" href={`${base}/admin/sessions`}>sessions</Link> first.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
