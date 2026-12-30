import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { AddSessionModal } from "@/components/AddSessionModal";
import { AdminActiveFilters, AdminFilterButton, AdminViewButton, type FilterSection } from "@/components/AdminListControls";
import { Confirm } from "@/components/Confirm";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import type { CourseOption, QuotaEntry } from "@/components/CourseScopeAndQuotasField";
import { EditSeriesModal } from "@/components/EditSeriesModal";
import { Flash } from "@/components/Flash";
import { HolidaysModal } from "@/components/HolidaysModal";
import { Icon } from "@/components/Icon";
import { PageHeader } from "@/components/PageHeader";
import { PageSizeSelect } from "@/components/PageSizeSelect";
import { EditSessionModal } from "@/components/EditSessionModal";
import { Pagination } from "@/components/Pagination";
import { SessionsControls } from "@/components/SessionsControls";
import { SessionSettingsModal } from "@/components/SessionSettingsModal";
import { StaffCancelActionModal } from "@/components/StaffCancelActionModal";
import { requireAdmin } from "@/lib/auth";
import { env } from "@/lib/env";
import {
  ADMIN_PREFS_COOKIE,
  DEFAULT_ADMIN_PAGE_SIZE,
  paginateSlice,
  parseAdminPrefs,
  parsePageSize,
  parseSessionFilter,
  adminView,
  parseMultiParam,
  shouldShowPageSize,
} from "@/lib/admin-prefs";
import { describeRecurrence, matchingHoliday } from "@/lib/recurrence";
import { summarizeHardwareSelection, type HardwareOption } from "@/lib/hardware-selection";
import { isSeriesCappedByRetention } from "@/lib/retention";
import { normaliseSessionTypes, sessionKindBadgeClass, sessionKindLabel, splitGroupName } from "@/lib/schedule";
import { DEFAULT_OPEN_SESSIONS_LIMIT, isSeriesExhausted, seriesToRule, type SeriesRow } from "@/lib/series";
import { createClient } from "@/lib/supabase/server";
import { addDays, berlinDay, formatRange, formatShortDay, formatTime } from "@/lib/time";
import {
  addHoliday,
  addSession,
  addSessionType,
  deleteHoliday,
  deleteSeries,
  deleteSession,
  removeSessionType,
  saveSessionDefaults,
  setSeriesActive,
  setSessionCancelled,
  updateSeriesFuture,
  updateSessionRoom,
} from "../actions";
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";
import { listProjectCourses } from "@/lib/public";

export const metadata: Metadata = { title: "Sessions" };

/** "09:45:00" → "09:45" */
const shortTime = (t: string) => t.slice(0, 5);

export default async function SessionsPage({ searchParams }: PageProps<"/[project]/admin/sessions">) {
  const [sp, cookieStore, me, ctx, supabase] = await Promise.all([
    searchParams,
    cookies(),
    requireAdmin(),
    requireRouteContext(),
    createClient(),
  ]);
  const { project } = ctx;
  const base = projectHref(ctx.slug);
  const courses = await listProjectCourses(project.id);
  const courseOptions: CourseOption[] = courses.map((c) => ({ id: c.id, code: c.code, name: c.name, slug: c.slug }));
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const rawCourseParam = typeof sp.course === "string" ? sp.course.trim().toLowerCase() : "";
  const activeCourseFilter = courses.find((c) => c.slug === rawCourseParam) ?? null;

  const prefs = parseAdminPrefs(cookieStore.get(ADMIN_PREFS_COOKIE)?.value);
  const filter = parseSessionFilter(sp.filter, prefs.sessionsFilter ?? "upcoming");
  const view = adminView(prefs, "sessionsView");
  const typeFilter = parseMultiParam(sp.type);
  const roomFilter = parseMultiParam(sp.room);
  const statusFilter = parseMultiParam(sp.status, ["active", "cancelled"]);
  const repeatFilter = parseMultiParam(sp.repeat, ["recurring", "single"]);
  const perPage = parsePageSize(sp.perPage, prefs.sessionsPerPage ?? DEFAULT_ADMIN_PAGE_SIZE);

  const seriesView = adminView(prefs, "seriesView");
  const seriesPerPage = parsePageSize(sp.rPerPage, prefs.seriesPerPage ?? 5);
  const rStatusFilter = parseMultiParam(sp.rStatus, ["active", "paused", "completed"]);
  const rTypeFilter = parseMultiParam(sp.rType);
  const rRoomFilter = parseMultiParam(sp.rRoom);

  const tz = project.timezone;
  const now = new Date();
  const nowIso = now.toISOString();
  const today = berlinDay(now, tz);

  // Push Upcoming / Past date filtering into Postgres when possible so rolling labs with hundreds of past sessions stay fast.
  let sessionsQuery = supabase
    .from("sessions")
    .select("id, starts_at, ends_at, kind, room, title, contact, note, max_people, turn_minutes, gap_minutes, cancelled, series_id, included_group_ids, course_ids")
    .eq("project_id", project.id)
    .order("starts_at", { ascending: filter !== "past" });
  if (filter === "upcoming") sessionsQuery = sessionsQuery.gt("ends_at", nowIso);
  else if (filter === "past") sessionsQuery = sessionsQuery.lte("ends_at", nowIso);

  const [
    { data: sessions },
    { count: otherScopeCount },
    { data: seriesRows },
    { data: upcomingSeriesSessions },
    { data: holidayRows },
    { data: groupRows },
    { data: kitRows },
    { data: staffRows },
    { data: sessionQuotaRows },
    { data: seriesQuotaRows },
  ] = await Promise.all([
    sessionsQuery,
    filter === "upcoming"
      ? supabase.from("sessions").select("id", { count: "exact", head: true }).eq("project_id", project.id).lte("ends_at", nowIso)
      : filter === "past"
        ? supabase.from("sessions").select("id", { count: "exact", head: true }).eq("project_id", project.id).gt("ends_at", nowIso)
        : Promise.resolve({ count: null }),
    supabase
      .from("session_series")
      .select("*")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false }),
    // Always fetch upcoming recurring sessions independently of the active tab so EditSeriesModal counts stay accurate on Past tab too.
    supabase
      .from("sessions")
      .select("id, series_id")
      .eq("project_id", project.id)
      .not("series_id", "is", null)
      .eq("cancelled", false)
      .gt("ends_at", nowIso),
    supabase
      .from("project_holidays")
      .select("id, label, start_date, end_date")
      .eq("project_id", project.id)
      .order("start_date"),
    supabase.from("lab_groups").select("id, name, sort, seats_per_turn, course_ids").eq("project_id", project.id).order("sort"),
    supabase.from("kits").select("id, lab_group_id, available").eq("project_id", project.id).eq("available", true),
    supabase.from("project_staff").select("email, title, room").eq("project_id", project.id).order("added_at"),
    courses.length > 0
      ? supabase.from("session_hardware_quotas").select("session_id, lab_group_id, course_id, max_units, release_before_hours").eq("project_id", project.id)
      : Promise.resolve({ data: [] }),
    courses.length > 0
      ? supabase.from("session_series_hardware_quotas").select("series_id, lab_group_id, course_id, max_units, release_before_hours").eq("project_id", project.id)
      : Promise.resolve({ data: [] }),
  ]);
  const holidays = holidayRows ?? [];
  const holidayRanges = holidays.map((h) => ({ start: h.start_date, end: h.end_date, label: h.label }));
  const contactSuggestions = (staffRows ?? []).map(
    (m) => `${m.title ? `${m.title} · ` : ""}${m.email}${m.room ? ` (${m.room})` : ""}`.slice(0, 160),
  );

  const unitsByGroup = new Map<string, number>();
  for (const k of kitRows ?? []) {
    unitsByGroup.set(k.lab_group_id, (unitsByGroup.get(k.lab_group_id) ?? 0) + 1);
  }
  const hardwareGroups: (HardwareOption & { courseIds?: string[] | null })[] = (groupRows ?? []).map((g) => {
    const { name, labs } = splitGroupName(g.name);
    return {
      id: g.id,
      name,
      labs,
      units: unitsByGroup.get(g.id) ?? 0,
      seats: g.seats_per_turn,
      courseIds: g.course_ids,
    };
  });
  const groupNameById = new Map(hardwareGroups.map((g) => [g.id, g.name]));
  const availableUnits = (kitRows ?? []).length;

  const quotasBySession = new Map<string, QuotaEntry[]>();
  for (const q of sessionQuotaRows ?? []) {
    const list = quotasBySession.get(q.session_id) ?? [];
    list.push({
      labGroupId: q.lab_group_id,
      courseId: q.course_id,
      maxUnits: q.max_units,
      releaseBeforeHours: q.release_before_hours,
    });
    quotasBySession.set(q.session_id, list);
  }
  const quotasBySeries = new Map<string, QuotaEntry[]>();
  for (const q of seriesQuotaRows ?? []) {
    const list = quotasBySeries.get(q.series_id) ?? [];
    list.push({
      labGroupId: q.lab_group_id,
      courseId: q.course_id,
      maxUnits: q.max_units,
      releaseBeforeHours: q.release_before_hours,
    });
    quotasBySeries.set(q.series_id, list);
  }

  const matchesCourseScope = (ids: string[] | null | undefined, targetCourseId: string | null) => {
    if (!targetCourseId) return true;
    return !ids || ids.length === 0 || ids.includes(targetCourseId);
  };
  const canCourseStaffSee = (ids: string[] | null | undefined) => {
    if (me.isLabAdmin || !me.staffCourseIds) return true;
    if (!ids || ids.length === 0) return true;
    return ids.some((id) => me.staffCourseIds!.includes(id));
  };
  const canEditSessionOrSeries = (ids: string[] | null | undefined) => {
    if (me.isLabAdmin) return true;
    if (!me.staffCourseIds || me.staffCourseIds.length === 0) return false;
    return Boolean(ids && ids.length > 0 && ids.every((id) => me.staffCourseIds!.includes(id)));
  };
  const formatCourseScopeBadge = (ids: string[] | null | undefined): { label: string; shared: boolean } | null => {
    if (courses.length === 0) return null;
    if (!ids || ids.length === 0 || ids.length >= courses.length) {
      return { label: "All courses", shared: courses.length > 1 };
    }
    const labels = ids.map((id) => courseById.get(id)?.code || courseById.get(id)?.name || "Course");
    return { label: labels.join(" · "), shared: ids.length > 1 };
  };
  const formatQuotaChips = (list: QuotaEntry[]): string[] => {
    if (list.length === 0) return [];
    const byGroup = new Map<string, QuotaEntry[]>();
    for (const q of list) {
      const arr = byGroup.get(q.labGroupId) ?? [];
      arr.push(q);
      byGroup.set(q.labGroupId, arr);
    }
    const out: string[] = [];
    for (const [gid, entries] of byGroup) {
      const gName = groupNameById.get(gid) ?? "Hardware";
      const rel = entries.find((e) => e.releaseBeforeHours !== null)?.releaseBeforeHours ?? null;
      const parts = entries.map((e) => {
        if (!e.courseId) return `cap ${e.maxUnits}`;
        const cLabel = courseById.get(e.courseId)?.code || courseById.get(e.courseId)?.name || "Course";
        return `${cLabel}: ${e.maxUnits}`;
      });
      out.push(`${gName} (${parts.join(", ")}${rel ? ` · opens ${rel}h before` : ""})`);
    }
    return out;
  };

  const allSessions = (sessions ?? []).filter(
    (s) => canCourseStaffSee(s.course_ids) && matchesCourseScope(s.course_ids, activeCourseFilter?.id ?? null),
  );
  const seriesList = ((seriesRows ?? []) as SeriesRow[]).filter(
    (sr) => canCourseStaffSee(sr.course_ids) && matchesCourseScope(sr.course_ids, activeCourseFilter?.id ?? null),
  );
  const savedTypes = normaliseSessionTypes(project.session_types ?? []);

  const upcomingBySeries = new Map<string, number>();
  const upcomingBookedBySeries = new Map<string, number>();
  const upcomingActiveBookingsBySeries = new Map<string, number>();
  const upcomingSeriesSessList = upcomingSeriesSessions ?? [];
  for (const us of upcomingSeriesSessList) {
    if (us.series_id) {
      upcomingBySeries.set(us.series_id, (upcomingBySeries.get(us.series_id) ?? 0) + 1);
    }
  }
  if (upcomingSeriesSessList.length > 0) {
    const usIds = upcomingSeriesSessList.map((u) => u.id);
    const seriesBySessId = new Map(upcomingSeriesSessList.map((u) => [u.id, u.series_id]));
    const { data: bookedInSeries } = await supabase
      .from("bookings")
      .select("id, turns!inner(session_id)")
      .eq("project_id", project.id)
      .eq("status", "active")
      .in("turns.session_id", usIds);
    const bookedSessIds = new Set<string>();
    for (const r of bookedInSeries ?? []) {
      const sid = (r.turns as unknown as { session_id?: string } | null)?.session_id;
      if (!sid) continue;
      bookedSessIds.add(sid);
      const seriesId = seriesBySessId.get(sid);
      if (seriesId) {
        upcomingActiveBookingsBySeries.set(seriesId, (upcomingActiveBookingsBySeries.get(seriesId) ?? 0) + 1);
      }
    }
    for (const sid of bookedSessIds) {
      const seriesId = seriesBySessId.get(sid);
      if (seriesId) {
        upcomingBookedBySeries.set(seriesId, (upcomingBookedBySeries.get(seriesId) ?? 0) + 1);
      }
    }
  }
  const upcomingByType = new Map<string, number>();
  const roomSet = new Set<string>();
  let upcomingTotal = filter === "past" ? (otherScopeCount ?? 0) : 0;
  let pastTotal = filter === "upcoming" ? (otherScopeCount ?? 0) : 0;

  for (const s of allSessions) {
    if (s.room?.trim()) roomSet.add(s.room.trim());
    const isPast = new Date(s.ends_at) <= now;
    if (isPast) {
      if (filter !== "upcoming") pastTotal += 1;
    } else {
      if (filter !== "past") upcomingTotal += 1;
      if (!s.cancelled) {
        const label = sessionKindLabel(s.kind).toLowerCase();
        if (label) {
          upcomingByType.set(label, (upcomingByType.get(label) ?? 0) + 1);
        }
      }
    }
  }

  const totalSessions = upcomingTotal + pastTotal;
  const knownRooms = [...roomSet];
  const rollingTarget = project.schedule_open_sessions_limit ?? DEFAULT_OPEN_SESSIONS_LIMIT;

  const inScope = allSessions.filter((s) => {
    const isPast = new Date(s.ends_at) <= now;
    if (filter === "upcoming") return !isPast;
    if (filter === "past") return isPast;
    return true;
  });
  // Filter choices come from the sessions in the current Upcoming / All / Past scope.
  const scopeTypes = [...new Set(inScope.map((s) => sessionKindLabel(s.kind)).filter(Boolean))].sort();
  const scopeRooms = [...new Set(inScope.map((s) => s.room?.trim() ?? "").filter(Boolean))].sort();
  const filterSections: FilterSection[] = [
    { key: "type", label: "Session type", options: scopeTypes.map((t) => ({ value: t, label: t })) },
    { key: "room", label: "Room", options: scopeRooms.map((r) => ({ value: r, label: r })) },
    {
      key: "status",
      label: "Status",
      options: inScope.some((s) => s.cancelled)
        ? [{ value: "active", label: "Running" }, { value: "cancelled", label: "Cancelled" }]
        : [],
    },
    {
      key: "repeat",
      label: "Schedule",
      options: inScope.some((s) => s.series_id) && inScope.some((s) => !s.series_id)
        ? [{ value: "recurring", label: "Recurring" }, { value: "single", label: "One-off" }]
        : [],
    },
  ];
  const activeFilters = { type: typeFilter, room: roomFilter, status: statusFilter, repeat: repeatFilter };

  // Fixed order: what's next first; for past sessions, the most recent first.
  const filteredSessions = inScope
    .filter((s) => typeFilter.length === 0 || typeFilter.includes(sessionKindLabel(s.kind)))
    .filter((s) => roomFilter.length === 0 || roomFilter.includes(s.room?.trim() ?? ""))
    .filter((s) => statusFilter.length === 0 || statusFilter.includes(s.cancelled ? "cancelled" : "active"))
    .filter((s) => repeatFilter.length === 0 || repeatFilter.includes(s.series_id ? "recurring" : "single"))
    .sort((a, b) => (filter === "past" ? b.starts_at.localeCompare(a.starts_at) : a.starts_at.localeCompare(b.starts_at)));

  const paged = paginateSlice(filteredSessions, sp.page, perPage);
  const showPerPage = shouldShowPageSize(filteredSessions.length, perPage);

  // Active booking counts per (session_id, lab_group_id) and locked course_ids for the currently visible page.
  const bookedCountsBySession = new Map<string, Record<string, number>>();
  const bookedCoursesBySession = new Map<string, string[]>();
  const pagedIds = paged.items.map((s) => s.id);
  if (pagedIds.length > 0) {
    const { data: activeBookings } = await supabase
      .from("bookings")
      .select("course_id, turns!inner(session_id, kits!inner(lab_group_id))")
      .eq("project_id", project.id)
      .eq("status", "active")
      .in("turns.session_id", pagedIds);
    for (const row of activeBookings ?? []) {
      const turn = row.turns as unknown as { session_id?: string; kits?: { lab_group_id?: string } } | null;
      const sid = turn?.session_id;
      const gid = turn?.kits?.lab_group_id;
      if (!sid || !gid) continue;
      const rec = bookedCountsBySession.get(sid) ?? {};
      rec[gid] = (rec[gid] ?? 0) + 1;
      bookedCountsBySession.set(sid, rec);
      if (row.course_id) {
        const list = bookedCoursesBySession.get(sid) ?? [];
        if (!list.includes(row.course_id)) list.push(row.course_id);
        bookedCoursesBySession.set(sid, list);
      }
    }
  }

  const seriesStatusOf = (sr: (typeof seriesList)[number]): "active" | "paused" | "completed" =>
    isSeriesExhausted(sr, today, holidayRanges) ? "completed" : sr.active ? "active" : "paused";
  const seriesStatusRank = { active: 0, paused: 1, completed: 2 } as const;
  const seriesStatusSet = new Set(seriesList.map(seriesStatusOf));
  const seriesTypes = [...new Set(seriesList.map((sr) => sessionKindLabel(sr.kind)).filter(Boolean))].sort();
  const seriesRooms = [...new Set(seriesList.map((sr) => sr.room?.trim() ?? "").filter(Boolean))].sort();
  const seriesFilterSections: FilterSection[] = [
    {
      key: "rStatus",
      label: "Status",
      options: (
        [
          { value: "active", label: "Active" },
          { value: "paused", label: "Paused" },
          { value: "completed", label: "Completed" },
        ] as const
      ).filter((o) => seriesStatusSet.has(o.value)),
    },
    { key: "rType", label: "Session type", options: seriesTypes.map((t) => ({ value: t, label: t })) },
    { key: "rRoom", label: "Room", options: seriesRooms.map((r) => ({ value: r, label: r })) },
  ];
  const activeSeriesFilters = { rStatus: rStatusFilter, rType: rTypeFilter, rRoom: rRoomFilter };
  const filteredSeries = [...seriesList]
    .filter((sr) => rStatusFilter.length === 0 || rStatusFilter.includes(seriesStatusOf(sr)))
    .filter((sr) => rTypeFilter.length === 0 || rTypeFilter.includes(sessionKindLabel(sr.kind)))
    .filter((sr) => rRoomFilter.length === 0 || rRoomFilter.includes(sr.room?.trim() ?? ""))
    .sort((a, b) => seriesStatusRank[seriesStatusOf(a)] - seriesStatusRank[seriesStatusOf(b)]);
  const pagedSeries = paginateSlice(filteredSeries, sp.rPage, seriesPerPage);
  const showSeriesPerPage = shouldShowPageSize(filteredSeries.length, seriesPerPage, 5);

  const sessionsHref = (p: number) => {
    const qs = new URLSearchParams();
    if (activeCourseFilter) qs.set("course", activeCourseFilter.slug);
    if (filter !== "upcoming" || sp.filter) qs.set("filter", filter);
    for (const [key, values] of Object.entries(activeFilters)) if (values.length) qs.set(key, values.join(","));
    if (perPage !== DEFAULT_ADMIN_PAGE_SIZE || sp.perPage) qs.set("perPage", String(perPage));
    if (p > 1) qs.set("page", String(p));
    for (const [key, values] of Object.entries(activeSeriesFilters)) if (values.length) qs.set(key, values.join(","));
    if (seriesPerPage !== 5 || sp.rPerPage) qs.set("rPerPage", String(seriesPerPage));
    if (pagedSeries.page > 1) qs.set("rPage", String(pagedSeries.page));
    const s = qs.toString();
    return s ? `${base}/admin/sessions?${s}#list` : `${base}/admin/sessions#list`;
  };

  const seriesHref = (p: number) => {
    const qs = new URLSearchParams();
    if (activeCourseFilter) qs.set("course", activeCourseFilter.slug);
    if (filter !== "upcoming" || sp.filter) qs.set("filter", filter);
    for (const [key, values] of Object.entries(activeFilters)) if (values.length) qs.set(key, values.join(","));
    if (perPage !== DEFAULT_ADMIN_PAGE_SIZE || sp.perPage) qs.set("perPage", String(perPage));
    if (paged.page > 1) qs.set("page", String(paged.page));
    for (const [key, values] of Object.entries(activeSeriesFilters)) if (values.length) qs.set(key, values.join(","));
    if (seriesPerPage !== 5 || sp.rPerPage) qs.set("rPerPage", String(seriesPerPage));
    if (p > 1) qs.set("rPage", String(p));
    const s = qs.toString();
    return s ? `${base}/admin/sessions?${s}#recurring` : `${base}/admin/sessions#recurring`;
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Sessions"
        description="Each session splits into turns for every unit of hardware. Cancelling a session cancels its bookings and emails those students."
        actions={
          <>
            {me.isLabAdmin && <HolidaysModal holidays={holidays} today={today} addAction={addHoliday} deleteAction={deleteHoliday} />}
            {me.isLabAdmin && (
              <SessionSettingsModal
                openSessionsLimit={project.schedule_open_sessions_limit}
                saveDefaultsAction={saveSessionDefaults}
                types={savedTypes.map((label) => ({
                  label,
                  badgeClass: sessionKindBadgeClass(label, savedTypes),
                  inUse: upcomingByType.get(label.toLowerCase()) ?? 0,
                }))}
                addAction={addSessionType}
                removeAction={removeSessionType}
              />
            )}
            <AddSessionModal
              contactSuggestions={contactSuggestions}
              action={addSession}
              defaultDate={today}
              defaultTurnMinutes={project.turn_minutes}
              defaultGapMinutes={project.default_gap_minutes}
              availableUnits={availableUnits}
              hardwareGroups={hardwareGroups}
              courses={courseOptions}
              isLabAdmin={me.isLabAdmin}
              staffCourseIds={me.staffCourseIds}
              rollingLimit={project.schedule_open_sessions_limit}
              sessionTypes={savedTypes}
              knownRooms={knownRooms}
              retentionMode={project.retention_mode}
              deleteAfter={project.delete_after}
              timezone={tz}
              holidays={holidayRanges}
            />
          </>
        }
      />

      <Flash ok={sp.ok} error={sp.error} />

      {courses.length > 0 && me.isLabAdmin && (
        <div className="flex flex-wrap items-center gap-2" role="navigation" aria-label="Filter sessions by course">
          <Link
            href={`${base}/admin/sessions`}
            className={!activeCourseFilter ? "btn btn-sm" : "btn-secondary btn-sm"}
          >
            All courses
          </Link>
          {courses.map((c) => (
            <Link
              key={c.id}
              href={`${base}/admin/sessions?course=${c.slug}`}
              className={activeCourseFilter?.id === c.id ? "btn btn-sm" : "btn-secondary btn-sm"}
            >
              {c.code || c.name}
            </Link>
          ))}
        </div>
      )}

      {seriesList.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="recurring">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="recurring" className="scroll-mt-36 text-xl font-semibold sm:scroll-mt-28">Recurring schedules</h2>
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
                {pagedSeries.totalItems}
              </span>
            </div>
            <p className="muted text-xs">
              Rolling queue keeps up to <b className="text-fg">{rollingTarget} open sessions</b> ahead (adjustable in <b className="text-fg">Session settings</b>)
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <AdminFilterButton
              title="Filter recurring schedules"
              sections={seriesFilterSections}
              active={activeSeriesFilters}
              anchor="recurring"
              pageParamName="rPage"
            />
            <AdminViewButton
              title="Recurring schedules view"
              prefKey="seriesView"
              value={seriesView}
              options={[
                { value: "cards", label: "Cards", hint: "Full cards with recurrence details, retention notice, and actions." },
                { value: "compact", label: "Compact list", hint: "One tight row per recurring schedule — easiest to scan many rules." },
              ]}
            />
          </div>

          <AdminActiveFilters
            sections={seriesFilterSections}
            active={activeSeriesFilters}
            shown={filteredSeries.length}
            total={seriesList.length}
            noun={["recurring schedule", "recurring schedules"]}
            anchor="recurring"
            pageParamName="rPage"
          />

          {pagedSeries.items.length === 0 ? (
            <div className="card flex flex-col items-center gap-2 px-6 py-8 text-center">
              <p className="font-semibold">No recurring schedules match these filters</p>
              <p className="muted text-sm">Remove a filter above, or use Clear all.</p>
            </div>
          ) : (
            <ul className={seriesView === "compact" ? "card flex flex-col divide-y divide-line !p-0" : "flex flex-col gap-3"}>
              {pagedSeries.items.map((sr) => {
                const completed = isSeriesExhausted(sr, today, holidayRanges);
                const upcomingCount = upcomingBySeries.get(sr.id) ?? 0;
                const upcomingBookedCount = upcomingBookedBySeries.get(sr.id) ?? 0;
                const upcomingBookingsCount = upcomingActiveBookingsBySeries.get(sr.id) ?? 0;
                const kindLabel = sessionKindLabel(sr.kind);
                const srHw = summarizeHardwareSelection(sr.included_group_ids, hardwareGroups);
                const srCourseBadge = formatCourseScopeBadge(sr.course_ids);
                const srQuotas = quotasBySeries.get(sr.id) ?? [];
                const srQuotaChips = formatQuotaChips(srQuotas);
                const canEditSr = canEditSessionOrSeries(sr.course_ids);
                const statusBadge = completed ? (
                  <span className="rounded bg-surface-muted px-2 py-0.5 text-xs font-semibold text-muted">completed</span>
                ) : sr.active ? (
                  <span className="rounded bg-good-bg px-2 py-0.5 text-xs font-semibold text-good">active</span>
                ) : (
                  <span className="rounded bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">paused</span>
                );
                const actions = canEditSr ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <EditSeriesModal
                      contactSuggestions={contactSuggestions}
                      action={updateSeriesFuture}
                      series={{
                        id: sr.id,
                        title: sr.title,
                        kind: sr.kind,
                        start_time: sr.start_time,
                        end_time: sr.end_time,
                        turn_minutes: sr.turn_minutes,
                        gap_minutes: sr.gap_minutes,
                        freq: sr.freq,
                        interval_n: sr.interval_n,
                        weekdays: sr.weekdays,
                        monthly_mode: sr.monthly_mode,
                        start_date: sr.start_date,
                        ends_type: sr.ends_type,
                        ends_on: sr.ends_on,
                        ends_count: sr.ends_count,
                        room: sr.room,
                        max_people: sr.max_people,
                        contact: sr.contact,
                        note: sr.note,
                        included_group_ids: sr.included_group_ids,
                        course_ids: sr.course_ids,
                        quotas: srQuotas,
                        scheduleLabel: `${shortTime(sr.start_time)}–${shortTime(sr.end_time)} · ${describeRecurrence(seriesToRule(sr))}`,
                      }}
                      upcomingCount={upcomingCount}
                      upcomingBookedCount={upcomingBookedCount}
                      defaultTurnMinutes={project.turn_minutes}
                      retentionMode={project.retention_mode}
                      deleteAfter={project.delete_after}
                      timezone={tz}
                      today={today}
                      holidays={holidayRanges}
                      sessionTypes={savedTypes}
                      knownRooms={knownRooms}
                      hardwareGroups={hardwareGroups}
                      courses={courseOptions}
                      isLabAdmin={me.isLabAdmin}
                      staffCourseIds={me.staffCourseIds}
                    />
                    <AddSessionModal
                      contactSuggestions={contactSuggestions}
                      action={addSession}
                      defaultDate={today}
                      defaultTurnMinutes={project.turn_minutes}
                      defaultGapMinutes={project.default_gap_minutes}
                      availableUnits={availableUnits ?? 0}
                      hardwareGroups={hardwareGroups}
                      courses={courseOptions}
                      isLabAdmin={me.isLabAdmin}
                      staffCourseIds={me.staffCourseIds}
                      rollingLimit={project.schedule_open_sessions_limit}
                      sessionTypes={savedTypes}
                      knownRooms={knownRooms}
                      retentionMode={project.retention_mode}
                      deleteAfter={project.delete_after}
                      timezone={tz}
                      holidays={holidayRanges}
                      triggerLabel="Duplicate"
                      triggerClassName="btn-secondary btn-sm"
                      triggerIcon="copy"
                      dialogTitle="Duplicate recurring schedule"
                      initial={{
                        title: sr.title ?? "",
                        kind: kindLabel,
                        day: today,
                        start: shortTime(sr.start_time),
                        end: shortTime(sr.end_time),
                        room: sr.room ?? "",
                        note: sr.note ?? "",
                        turnMinutes: sr.turn_minutes ? String(sr.turn_minutes) : "",
                        gapMinutes: String(sr.gap_minutes ?? 0),
                        maxPeople: sr.max_people ? String(sr.max_people) : "",
                        contact: sr.contact ?? "",
                        includedGroupIds: sr.included_group_ids,
                        courseIds: sr.course_ids,
                        quotas: srQuotas,
                      }}
                    />
                    {!completed && (
                      <form action={setSeriesActive}>
                        <input type="hidden" name="seriesId" value={sr.id} />
                        <input type="hidden" name="active" value={sr.active ? "no" : "yes"} />
                        <button className="btn-secondary btn-sm" type="submit">
                          {sr.active ? "Pause" : "Resume"}
                        </button>
                      </form>
                    )}
                    <Confirm label="Stop" title="Stop this recurring schedule?">
                      <p>
                        Stop generating new dates while keeping existing sessions on the schedule. To also remove all{" "}
                        <b>{upcomingCount} upcoming {upcomingCount === 1 ? "session" : "sessions"}</b> and notify booked students, use the red button next to Stop.
                      </p>
                      <form action={deleteSeries}>
                        <input type="hidden" name="seriesId" value={sr.id} />
                        <input type="hidden" name="delete_future" value="no" />
                        <button className="btn-secondary btn-sm" type="submit">Stop repeating only</button>
                      </form>
                    </Confirm>
                    {upcomingCount > 0 && (
                      <StaffCancelActionModal
                        action={deleteSeries}
                        triggerLabel="Stop & delete future"
                        triggerClassName="btn-danger btn-sm"
                        title="Stop & delete upcoming sessions?"
                        description={`Deletes ${upcomingCount} upcoming ${upcomingCount === 1 ? "session" : "sessions"} in this recurring schedule. Past sessions are kept.`}
                        confirmLabel={`Stop & delete ${upcomingCount}`}
                        pendingLabel="Stopping…"
                        affectedBookings={upcomingBookingsCount}
                        hiddenFields={{ seriesId: sr.id, delete_future: "yes" }}
                      />
                    )}
                  </div>
                ) : (
                  <span className="muted text-xs">Managed by Lab Admin</span>
                );

                if (seriesView === "compact") {
                  return (
                    <li
                      key={sr.id}
                      id={`series-${sr.id}`}
                      className="flex scroll-mt-36 flex-col gap-2 px-4 py-3 sm:scroll-mt-28 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4"
                    >
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Icon name="repeat" className="h-3.5 w-3.5 text-accent" />
                          {sr.title || kindLabel || "Recurring session"}
                        </span>
                        <span className="tabular-nums text-xs font-medium">{shortTime(sr.start_time)}–{shortTime(sr.end_time)}</span>
                        <span className="muted text-xs">{describeRecurrence(seriesToRule(sr))}</span>
                        {sr.room && <span className="muted text-xs">· {sr.room}</span>}
                        {kindLabel && (
                          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${sessionKindBadgeClass(sr.kind, savedTypes)}`}>
                            {kindLabel}
                          </span>
                        )}
                        {statusBadge}
                        <span className="muted text-xs tabular-nums">({upcomingCount} upcoming)</span>
                      </div>
                      {actions}
                    </li>
                  );
                }

                return (
                  <li key={sr.id} id={`series-${sr.id}`} className="card flex scroll-mt-36 flex-col gap-3 sm:scroll-mt-28">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 font-bold">
                            <Icon name="repeat" className="h-3.5 w-3.5 text-accent" />
                            {sr.title || kindLabel || "Recurring session"}
                          </span>
                          {kindLabel && (
                            <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${sessionKindBadgeClass(sr.kind, savedTypes)}`}>
                              {kindLabel}
                            </span>
                          )}
                          {srCourseBadge && (
                            <span
                              className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${
                                srCourseBadge.shared
                                  ? "border-accent/40 bg-accent-soft text-accent"
                                  : "border-line-strong bg-surface-muted text-fg"
                              }`}
                            >
                              {srCourseBadge.label}
                            </span>
                          )}
                          {srHw.isCustom && (
                            <span
                              title={srHw.tooltip}
                              className="max-w-[14rem] truncate rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent"
                            >
                              {srHw.label}
                            </span>
                          )}
                          {srQuotaChips.map((chip) => (
                            <span key={chip} className="rounded bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-fg">
                              {chip}
                            </span>
                          ))}
                          {statusBadge}
                        </div>
                        <p className="text-sm">
                          <span className="tabular-nums font-medium">{shortTime(sr.start_time)}–{shortTime(sr.end_time)}</span>
                          {" · "}
                          {describeRecurrence(seriesToRule(sr))}
                          {sr.room ? ` · ${sr.room}` : ""}
                        </p>
                        <p className="muted text-xs tabular-nums">
                          {upcomingCount} upcoming {upcomingCount === 1 ? "session" : "sessions"} currently scheduled
                          {sr.turn_minutes ? ` · ${sr.turn_minutes}′ turns` : ""}
                          {sr.gap_minutes ? ` · ${sr.gap_minutes}′ break` : ""}
                        </p>
                        {isSeriesCappedByRetention(sr, project.retention_mode, project.delete_after) && (
                          <p className="muted text-xs">
                            Stops at data deletion date (<b className="text-fg">{project.delete_after}</b>) ·{" "}
                            <Link className="link" href={`${base}/admin/advanced#s-retention`}>Extend or switch to Rolling in Advanced</Link>
                          </p>
                        )}
                      </div>
                      {actions}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <Pagination
            page={pagedSeries.page}
            totalPages={pagedSeries.totalPages}
            totalItems={pagedSeries.totalItems}
            pageSize={pagedSeries.pageSize}
            label="recurring schedules"
            hrefFor={seriesHref}
            perPageControl={
              showSeriesPerPage ? (
                <PageSizeSelect
                  id="series-per-page"
                  value={seriesPerPage}
                  prefKey="seriesPerPage"
                  paramName="rPerPage"
                  pageParamName="rPage"
                />
              ) : undefined
            }
          />
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="list">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="list" className="scroll-mt-36 text-xl font-semibold sm:scroll-mt-28">All sessions</h2>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
              {filteredSessions.length}
            </span>
          </div>
          <p className="muted text-xs tabular-nums">
            {upcomingTotal} upcoming · {totalSessions} total
          </p>
        </div>

        {totalSessions > 0 && (
          <>
            <SessionsControls filter={filter} counts={{ upcoming: upcomingTotal, all: totalSessions, past: pastTotal }}>
              <AdminFilterButton title="Filter sessions" sections={filterSections} active={activeFilters} anchor="list" />
              <AdminViewButton
                title="Sessions view"
                prefKey="sessionsView"
                value={view}
                options={[
                  { value: "cards", label: "Cards", hint: "Each session with its room, contact and note, plus all its actions." },
                  { value: "compact", label: "Compact list", hint: "One line per session, to scan many dates at once." },
                ]}
              />
            </SessionsControls>
            <AdminActiveFilters
              sections={filterSections}
              active={activeFilters}
              shown={filteredSessions.length}
              total={inScope.length}
              noun={["session", "sessions"]}
              anchor="list"
            />
          </>
        )}

        {totalSessions === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent">
              <Icon name="calendar" className="h-5 w-5" />
            </span>
            <div className="max-w-md">
              <p className="font-semibold">No sessions scheduled yet</p>
              <p className="muted mt-1 text-sm">
                Click <b>Add session</b> above to schedule a single lab day or set up a recurring schedule.
              </p>
            </div>
          </div>
        ) : paged.items.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <p className="font-semibold">
              {inScope.length > 0 ? "No sessions match these filters" : filter === "upcoming" ? "No upcoming sessions" : "No past sessions"}
            </p>
            <p className="muted text-sm">
              {inScope.length > 0
                ? "Remove a filter above, or use Clear all."
                : filter === "upcoming"
                ? "Switch to All or Past above, or click Add session to schedule new dates."
                : "Past sessions will appear here after they finish."}
            </p>
          </div>
        ) : (
          <>
            <ul className={view === "compact" ? "card flex flex-col divide-y divide-line !p-0" : "flex flex-col gap-3"}>
              {paged.items.map((s) => {
                const past = new Date(s.ends_at) <= now;
                const kindLabel = sessionKindLabel(s.kind);
                const rowTypes = normaliseSessionTypes([...savedTypes, kindLabel]);
                const sessionDay = berlinDay(s.starts_at, tz);
                const holidayHit = matchingHoliday(sessionDay, holidayRanges);
                const duplicateDay = addDays(sessionDay, 7) >= today ? addDays(sessionDay, 7) : today;
                const sessHw = summarizeHardwareSelection(s.included_group_ids, hardwareGroups);
                const sessCourseBadge = formatCourseScopeBadge(s.course_ids);
                const sessQuotas = quotasBySession.get(s.id) ?? [];
                const sessQuotaChips = formatQuotaChips(sessQuotas);
                const canEditSess = canEditSessionOrSeries(s.course_ids);
                const booked = Object.values(bookedCountsBySession.get(s.id) ?? {}).reduce((n, c) => n + c, 0);
                const meta = [
                  s.room ? { label: "Room", value: s.room } : null,
                  s.max_people ? { label: "Room limit", value: `${s.max_people} people` } : null,
                  s.contact ? { label: "Contact", value: s.contact } : null,
                  s.note ? { label: "Note", value: s.note } : null,
                ].filter((m): m is { label: string; value: string } => m !== null);
                const edit = canEditSess ? (
                  <EditSessionModal
                    contactSuggestions={contactSuggestions}
                    action={updateSessionRoom}
                    sessionId={s.id}
                    when={`${formatShortDay(s.starts_at, tz)} · ${formatRange(s.starts_at, s.ends_at, tz)}`}
                    types={rowTypes}
                    knownRooms={knownRooms}
                    hardwareGroups={hardwareGroups}
                    courses={courseOptions}
                    isLabAdmin={me.isLabAdmin}
                    staffCourseIds={me.staffCourseIds}
                    lockedCourseIds={bookedCoursesBySession.get(s.id) ?? []}
                    bookedCounts={bookedCountsBySession.get(s.id) ?? {}}
                    bookedTotal={booked}
                    past={past}
                    isRecurring={Boolean(s.series_id)}
                    seriesAnchorId={s.series_id ? `series-${s.series_id}` : "recurring"}
                    defaultTurnMinutes={project.turn_minutes}
                    deleteAfter={project.retention_mode === "semester" ? project.delete_after : null}
                    initial={{
                      title: s.title ?? "",
                      kind: kindLabel,
                      day: sessionDay,
                      start: formatTime(s.starts_at, tz),
                      end: formatTime(s.ends_at, tz),
                      turnMinutes: s.turn_minutes,
                      gapMinutes: s.gap_minutes ?? 0,
                      room: s.room ?? "",
                      maxPeople: s.max_people ? String(s.max_people) : "",
                      contact: s.contact ?? "",
                      note: s.note ?? "",
                      includedGroupIds: s.included_group_ids,
                      courseIds: s.course_ids,
                      quotas: sessQuotas,
                    }}
                    dangerActions={
                      <>
                        {!past && (
                          s.cancelled ? (
                            <form action={setSessionCancelled}>
                              <input type="hidden" name="sessionId" value={s.id} />
                              <input type="hidden" name="cancelled" value="no" />
                              <button className="btn-secondary btn-sm" type="submit">Restore session</button>
                            </form>
                          ) : (
                            <StaffCancelActionModal
                              action={setSessionCancelled}
                              triggerLabel="Cancel session"
                              title="Cancel this session?"
                              description={`${formatShortDay(s.starts_at, tz)} · ${formatRange(s.starts_at, s.ends_at, tz)}`}
                              confirmLabel="Cancel session"
                              pendingLabel="Cancelling…"
                              affectedBookings={booked}
                              hiddenFields={{ sessionId: s.id, cancelled: "yes" }}
                            />
                          )
                        )}
                        <StaffCancelActionModal
                          action={deleteSession}
                          triggerLabel="Delete"
                          title="Delete this session?"
                          description="Permanently deletes this session and frees its turns."
                          confirmLabel="Delete session"
                          pendingLabel="Deleting…"
                          affectedBookings={past ? 0 : booked}
                          hiddenFields={{ sessionId: s.id }}
                        />
                      </>
                    }
                  />
                ) : null;
                if (view === "compact") {
                  return (
                    <li key={s.id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 ${past ? "opacity-60" : ""}`}>
                      <div className="flex w-full shrink-0 flex-col sm:w-44">
                        <span className="font-semibold">{formatShortDay(s.starts_at, tz)}</span>
                        <span className="muted text-xs tabular-nums">{formatRange(s.starts_at, s.ends_at, tz)}</span>
                      </div>
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                        {s.title && <span className="truncate text-sm font-semibold">{s.title}</span>}
                        {kindLabel && (
                          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${sessionKindBadgeClass(s.kind, savedTypes)}`}>{kindLabel}</span>
                        )}
                        {s.series_id && (
                          <a
                            href={`#series-${s.series_id}`}
                            title="Jump to parent recurring schedule"
                            className="inline-flex items-center gap-1 rounded bg-surface-muted px-2 py-0.5 text-xs font-medium text-muted no-underline transition hover:bg-accent-soft hover:text-accent"
                          >
                            <Icon name="repeat" className="h-3 w-3" />
                            recurring
                          </a>
                        )}
                        {s.cancelled && <span className="rounded bg-bad-bg px-2 py-0.5 text-xs font-semibold text-bad">cancelled</span>}
                        {holidayHit && !s.cancelled && (
                          <span
                            title={`Falls on configured holiday: ${holidayHit.label || "Holiday"}`}
                            className="rounded border border-warn-border bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn"
                          >
                            Holiday{holidayHit.label ? `: ${holidayHit.label}` : ""}
                          </span>
                        )}
                        {s.room && <span className="muted truncate text-xs">{s.room}</span>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Link className="btn-secondary btn-sm" href={`${base}/admin/bookings?session=${s.id}`}>
                          Bookings{booked > 0 && <span className="ml-1 rounded-full bg-accent-soft px-1.5 text-xs tabular-nums text-accent">{booked}</span>}
                        </Link>
                        {edit}
                      </div>
                    </li>
                  );
                }
                return (
                  <li key={s.id} className={`card flex flex-col gap-3 ${past ? "opacity-60" : ""}`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span className="font-bold">{formatShortDay(s.starts_at, tz)}</span>
                        <span className="tabular-nums text-sm">{formatRange(s.starts_at, s.ends_at, tz)}</span>
                        {s.title && <span className="font-semibold text-sm text-fg">· {s.title}</span>}
                        {kindLabel && (
                          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${sessionKindBadgeClass(s.kind, savedTypes)}`}>
                            {kindLabel}
                          </span>
                        )}
                        {sessCourseBadge && (
                          <span
                            className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${
                              sessCourseBadge.shared
                                ? "border-accent/40 bg-accent-soft text-accent"
                                : "border-line-strong bg-surface-muted text-fg"
                            }`}
                          >
                            {sessCourseBadge.label}
                          </span>
                        )}
                        {sessHw.isCustom && (
                          <span
                            title={sessHw.tooltip}
                            className="max-w-[14rem] truncate rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent"
                          >
                            {sessHw.label}
                          </span>
                        )}
                        {sessQuotaChips.map((chip) => (
                          <span key={chip} className="rounded bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-fg">
                            {chip}
                          </span>
                        ))}
                        {s.series_id && (
                          <a
                            href={`#series-${s.series_id}`}
                            title="Jump to parent recurring schedule"
                            className="inline-flex items-center gap-1 rounded bg-surface-muted px-2 py-0.5 text-xs font-medium text-muted no-underline transition hover:bg-accent-soft hover:text-accent"
                          >
                            <Icon name="repeat" className="h-3 w-3" />
                            recurring
                          </a>
                        )}
                        {s.cancelled && <span className="rounded bg-bad-bg px-2 py-0.5 text-xs font-semibold text-bad">cancelled</span>}
                        {holidayHit && !s.cancelled && (
                          <span
                            title={`Falls on configured holiday: ${holidayHit.label || "Holiday"}`}
                            className="rounded border border-warn-border bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn"
                          >
                            Holiday{holidayHit.label ? `: ${holidayHit.label}` : ""}
                          </span>
                        )}
                      </div>
                      <span className="muted text-xs tabular-nums">
                        {s.turn_minutes ? `${s.turn_minutes}′ turns` : "default turns"}
                        {s.gap_minutes ? ` · ${s.gap_minutes}′ break` : ""}
                      </span>
                    </div>

                    {meta.length > 0 && (
                      <p className="muted flex flex-wrap gap-x-3 gap-y-1 text-sm">
                        {meta.map((m) => (
                          <span key={m.label} className="min-w-0">
                            <span className="font-semibold text-fg">{m.label}:</span> {m.value}
                          </span>
                        ))}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                      {edit}
                      <Link className="btn-secondary btn-sm" href={`${base}/admin/bookings?session=${s.id}`}>
                        Bookings{booked > 0 && <span className="ml-1 rounded-full bg-accent-soft px-1.5 text-xs tabular-nums text-accent">{booked}</span>}
                      </Link>
                      {!s.series_id && canEditSess && (
                        <AddSessionModal
                          contactSuggestions={contactSuggestions}
                          action={addSession}
                          defaultDate={duplicateDay}
                          defaultTurnMinutes={project.turn_minutes}
                          defaultGapMinutes={project.default_gap_minutes}
                          availableUnits={availableUnits ?? 0}
                          hardwareGroups={hardwareGroups}
                          courses={courseOptions}
                          isLabAdmin={me.isLabAdmin}
                          staffCourseIds={me.staffCourseIds}
                          rollingLimit={project.schedule_open_sessions_limit}
                          sessionTypes={savedTypes}
                          knownRooms={knownRooms}
                          retentionMode={project.retention_mode}
                          deleteAfter={project.delete_after}
                          timezone={tz}
                          holidays={holidayRanges}
                          triggerLabel="Duplicate"
                          triggerClassName="btn-secondary btn-sm"
                          triggerIcon="copy"
                          dialogTitle="Duplicate session"
                          initial={{
                            title: s.title ?? "",
                            kind: kindLabel,
                            day: duplicateDay,
                            start: formatTime(s.starts_at, tz),
                            end: formatTime(s.ends_at, tz),
                            room: s.room ?? "",
                            note: s.note ?? "",
                            turnMinutes: s.turn_minutes ? String(s.turn_minutes) : "",
                            gapMinutes: String(s.gap_minutes ?? 0),
                            maxPeople: s.max_people ? String(s.max_people) : "",
                            contact: s.contact ?? "",
                            includedGroupIds: s.included_group_ids,
                            courseIds: s.course_ids,
                            quotas: sessQuotas,
                          }}
                        />
                      )}
                      {!past && !s.cancelled && (
                        <CopyLinkButton
                          url={`${env.siteUrl()}${base}#day-${sessionDay}`}
                          label="Copy day link"
                          copiedLabel="Link copied"
                          iconOnly
                          className="btn-secondary btn-sm !w-10 !px-0 sm:!w-9"
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            <Pagination
              page={paged.page}
              totalPages={paged.totalPages}
              totalItems={paged.totalItems}
              pageSize={paged.pageSize}
              hrefFor={sessionsHref}
              label="Sessions pagination"
              perPageControl={showPerPage ? <PageSizeSelect value={perPage} prefKey="sessionsPerPage" id="sessions-per-page" /> : undefined}
            />
          </>
        )}
      </section>
    </div>
  );
}
