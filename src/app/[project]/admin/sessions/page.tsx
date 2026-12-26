import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { AddSessionModal } from "@/components/AddSessionModal";
import { AdminActiveFilters, AdminFilterButton, AdminViewButton, type FilterSection } from "@/components/AdminListControls";
import { Confirm } from "@/components/Confirm";
import { CopyLinkButton } from "@/components/CopyLinkButton";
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
import { projectShortName } from "@/lib/brand";
import { env } from "@/lib/env";
import { getOtherAdminLabs } from "@/lib/shared-labs";
import { createAdminClient } from "@/lib/supabase/admin";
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
  removeSessionShare,
  removeSessionType,
  saveSessionDefaults,
  setSeriesActive,
  setSessionCancelled,
  updateSeriesFuture,
  updateSessionRoom,
} from "../actions";
import { projectPath, requireProject } from "@/lib/project";

export const metadata: Metadata = { title: "Sessions" };

/** "09:45:00" → "09:45" */
const shortTime = (t: string) => t.slice(0, 5);

export default async function SessionsPage({ searchParams }: PageProps<"/[project]/admin/sessions">) {
  const [sp, cookieStore, base, supabase, project, me] = await Promise.all([
    searchParams,
    cookies(),
    projectPath(),
    createClient(),
    requireProject(),
    requireAdmin(),
  ]);
  const shareableLabs = await getOtherAdminLabs(me.email, project.id);
  const shareableLabOptions = shareableLabs.map((l) => ({ id: l.id, label: l.label }));
  const adminClient = createAdminClient();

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
    .select("id, starts_at, ends_at, kind, room, title, contact, note, max_people, turn_minutes, gap_minutes, cancelled, series_id, included_group_ids")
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
    { data: outgoingSessionShares },
    { data: outgoingSeriesShares },
    { data: incomingSharesData },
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
    supabase.from("lab_groups").select("id, name, sort, seats_per_turn").eq("project_id", project.id).order("sort"),
    supabase.from("kits").select("id, lab_group_id, available").eq("project_id", project.id).eq("available", true),
    supabase.from("project_staff").select("email, title, room").eq("project_id", project.id).order("added_at"),
    adminClient
      .from("session_shares")
      .select("session_id, partner_project_id, partner:projects!session_shares_partner_project_id_fkey(course_code, course_name)")
      .eq("host_project_id", project.id),
    adminClient
      .from("session_series_shares")
      .select("series_id, partner_project_id, partner:projects!session_series_shares_partner_project_id_fkey(course_code, course_name)")
      .eq("host_project_id", project.id),
    adminClient
      .from("session_shares")
      .select("session_id, host_project_id, host:projects!session_shares_host_project_id_fkey(project_slug, course_code, course_name, term_label), session:sessions!session_shares_session_id_host_project_id_fkey(id, title, kind, starts_at, ends_at, room, cancelled)")
      .eq("partner_project_id", project.id),
  ]);
  const sharedPartnerIdsBySession = new Map<string, string[]>();
  const sharedPartnerNamesBySession = new Map<string, string[]>();
  for (const row of (outgoingSessionShares ?? []) as unknown as {
    session_id: string;
    partner_project_id: string;
    partner: { course_code: string; course_name: string } | null;
  }[]) {
    sharedPartnerIdsBySession.set(row.session_id, [...(sharedPartnerIdsBySession.get(row.session_id) ?? []), row.partner_project_id]);
    const label = row.partner?.course_code?.trim() || row.partner?.course_name || "Partner lab";
    sharedPartnerNamesBySession.set(row.session_id, [...(sharedPartnerNamesBySession.get(row.session_id) ?? []), label]);
  }
  const sharedPartnerIdsBySeries = new Map<string, string[]>();
  const sharedPartnerNamesBySeries = new Map<string, string[]>();
  for (const row of (outgoingSeriesShares ?? []) as unknown as {
    series_id: string;
    partner_project_id: string;
    partner: { course_code: string; course_name: string } | null;
  }[]) {
    sharedPartnerIdsBySeries.set(row.series_id, [...(sharedPartnerIdsBySeries.get(row.series_id) ?? []), row.partner_project_id]);
    const label = row.partner?.course_code?.trim() || row.partner?.course_name || "Partner lab";
    sharedPartnerNamesBySeries.set(row.series_id, [...(sharedPartnerNamesBySeries.get(row.series_id) ?? []), label]);
  }
  const incomingShared = ((incomingSharesData ?? []) as unknown as {
    session_id: string;
    host_project_id: string;
    host: { project_slug: string; course_code: string; course_name: string; term_label: string } | null;
    session: { id: string; title: string | null; kind: string; starts_at: string; ends_at: string; room: string | null; cancelled: boolean } | null;
  }[])
    .filter((r) => r.session && !r.session.cancelled && new Date(r.session.ends_at) > now)
    .sort((a, b) => a.session!.starts_at.localeCompare(b.session!.starts_at));
  const holidays = holidayRows ?? [];
  const holidayRanges = holidays.map((h) => ({ start: h.start_date, end: h.end_date, label: h.label }));
  // Session contact suggestions: "Lab assistant · email (B 1.23)". Admin-only page, so all staff are offered.
  const contactSuggestions = (staffRows ?? []).map(
    (m) => `${m.title ? `${m.title} · ` : ""}${m.email}${m.room ? ` (${m.room})` : ""}`.slice(0, 160),
  );

  const unitsByGroup = new Map<string, number>();
  for (const k of kitRows ?? []) {
    unitsByGroup.set(k.lab_group_id, (unitsByGroup.get(k.lab_group_id) ?? 0) + 1);
  }
  const hardwareGroups: HardwareOption[] = (groupRows ?? []).map((g) => {
    const { name, labs } = splitGroupName(g.name);
    return { id: g.id, name, labs, units: unitsByGroup.get(g.id) ?? 0, seats: g.seats_per_turn };
  });
  const availableUnits = (kitRows ?? []).length;

  const allSessions = sessions ?? [];
  const seriesList = (seriesRows ?? []) as SeriesRow[];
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
      .select("turns!inner(session_id)")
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

  // Active booking counts per (session_id, lab_group_id) for the currently visible page so the
  // EditSessionModal can protect groups that already have student reservations.
  const bookedCountsBySession = new Map<string, Record<string, number>>();
  const pagedIds = paged.items.map((s) => s.id);
  if (pagedIds.length > 0) {
    const { data: activeBookings } = await supabase
      .from("bookings")
      .select("turns!inner(session_id, kits!inner(lab_group_id))")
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
            <HolidaysModal holidays={holidays} today={today} addAction={addHoliday} deleteAction={deleteHoliday} />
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
            <AddSessionModal
              contactSuggestions={contactSuggestions}
              action={addSession}
              defaultDate={today}
              defaultTurnMinutes={project.turn_minutes}
              defaultGapMinutes={project.default_gap_minutes}
              availableUnits={availableUnits}
              hardwareGroups={hardwareGroups}
              rollingLimit={project.schedule_open_sessions_limit}
              sessionTypes={savedTypes}
              knownRooms={knownRooms}
              retentionMode={project.retention_mode}
              deleteAfter={project.delete_after}
              timezone={tz}
              holidays={holidayRanges}
              shareableLabs={shareableLabOptions}
            />
          </>
        }
      />

      <Flash ok={sp.ok} error={sp.error} />

      {incomingShared.length > 0 && (
        <section className="card flex flex-col gap-3 border-accent/35 bg-accent-soft/20" aria-labelledby="incoming-shared">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="incoming-shared" className="text-lg font-semibold">Shared from other labs</h2>
              <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold tabular-nums text-accent">
                {incomingShared.length}
              </span>
            </div>
            <p className="muted text-xs">
              Students in this lab see and book these sessions using the host lab&apos;s hardware pool.
            </p>
          </div>
          <ul className="flex flex-col divide-y divide-line">
            {incomingShared.map((item) => {
              const s = item.session!;
              const hostName = item.host ? projectShortName(item.host) || item.host.course_name : "Host lab";
              const kindLabel = sessionKindLabel(s.kind);
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-semibold">{formatShortDay(s.starts_at, tz)}</span>
                    <span className="tabular-nums text-xs">{formatRange(s.starts_at, s.ends_at, tz)}</span>
                    {s.title && <span className="font-medium">· {s.title}</span>}
                    {kindLabel && (
                      <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${sessionKindBadgeClass(s.kind, savedTypes)}`}>
                        {kindLabel}
                      </span>
                    )}
                    <span className="rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent">
                      Hosted by {hostName}
                    </span>
                    {s.room && <span className="muted text-xs">· {s.room}</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link className="btn-secondary btn-sm" href={`${base}/admin/bookings?session=${s.id}`}>
                      Bookings
                    </Link>
                    {item.host?.project_slug && (
                      <Link className="btn-secondary btn-sm" href={`/${item.host.project_slug}/admin/sessions`}>
                        Manage in {hostName}
                      </Link>
                    )}
                    <Confirm label="Remove" title="Remove shared session from this lab?" className="btn-secondary btn-sm">
                      <p>
                        This hides the shared session from this lab&apos;s schedule without deleting the session in <b>{hostName}</b>. Existing student bookings stay intact.
                      </p>
                      <form action={removeSessionShare}>
                        <input type="hidden" name="sessionId" value={s.id} />
                        <button type="submit" className="btn-danger">Remove from this lab</button>
                      </form>
                    </Confirm>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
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
                const upcomingActiveBookings = upcomingActiveBookingsBySeries.get(sr.id) ?? 0;
                const srSharedIds = sharedPartnerIdsBySeries.get(sr.id) ?? [];
                const srSharedNames = sharedPartnerNamesBySeries.get(sr.id) ?? [];
                const kindLabel = sessionKindLabel(sr.kind);
                const srHw = summarizeHardwareSelection(sr.included_group_ids, hardwareGroups);
                const statusBadge = completed ? (
                  <span className="rounded bg-surface-muted px-2 py-0.5 text-xs font-semibold text-muted">completed</span>
                ) : sr.active ? (
                  <span className="rounded bg-good-bg px-2 py-0.5 text-xs font-semibold text-good">active</span>
                ) : (
                  <span className="rounded bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">paused</span>
                );
                const actions = (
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
                      shareableLabs={shareableLabOptions}
                      initialSharedLabIds={srSharedIds}
                    />
                    <AddSessionModal
                      contactSuggestions={contactSuggestions}
                      action={addSession}
                      defaultDate={today}
                      defaultTurnMinutes={project.turn_minutes}
                      defaultGapMinutes={project.default_gap_minutes}
                      availableUnits={availableUnits ?? 0}
                      hardwareGroups={hardwareGroups}
                      rollingLimit={project.schedule_open_sessions_limit}
                      sessionTypes={savedTypes}
                      knownRooms={knownRooms}
                      retentionMode={project.retention_mode}
                      deleteAfter={project.delete_after}
                      timezone={tz}
                      holidays={holidayRanges}
                      shareableLabs={shareableLabOptions}
                      initialSharedLabIds={srSharedIds}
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
                        Choose whether to simply stop generating new dates (keeping existing sessions on the schedule) or also delete all{" "}
                        <b>{upcomingCount} upcoming {upcomingCount === 1 ? "session" : "sessions"}</b> from this schedule.
                      </p>
                      <p className="muted text-xs">
                        If you delete upcoming sessions, any students with active bookings in them are notified by email first. Past sessions are never deleted.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <form action={deleteSeries}>
                          <input type="hidden" name="seriesId" value={sr.id} />
                          <input type="hidden" name="delete_future" value="no" />
                          <button className="btn-secondary btn-sm" type="submit">Stop repeating only</button>
                        </form>
                        {upcomingCount > 0 && (
                          <form action={deleteSeries} className="flex w-full flex-col gap-2 border-t border-line pt-2.5">
                            <input type="hidden" name="seriesId" value={sr.id} />
                            <input type="hidden" name="delete_future" value="yes" />
                            {upcomingActiveBookings > 0 && (
                              <div>
                                <label className="label text-xs" htmlFor={`stop-msg-${sr.id}`}>
                                  Optional message to {upcomingActiveBookings} booked {upcomingActiveBookings === 1 ? "student" : "students"}
                                </label>
                                <textarea
                                  id={`stop-msg-${sr.id}`}
                                  name="staffMessage"
                                  maxLength={400}
                                  rows={2}
                                  placeholder="e.g. Lab schedule changed — please pick a new session on the schedule."
                                  className="field !min-h-[3.75rem] !py-1.5 text-xs"
                                />
                              </div>
                            )}
                            <div>
                              <button className="btn-danger btn-sm" type="submit">
                                Stop &amp; delete {upcomingCount} future {upcomingCount === 1 ? "session" : "sessions"}
                                {upcomingActiveBookings > 0 ? " & email" : ""}
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    </Confirm>
                  </div>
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
                          {srHw.isCustom && (
                            <span
                              title={srHw.tooltip}
                              className="max-w-[14rem] truncate rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent"
                            >
                              {srHw.label}
                            </span>
                          )}
                          {srSharedNames.length > 0 && (
                            <span
                              title={`Shared with ${srSharedNames.join(", ")}`}
                              className="rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent"
                            >
                              Shared with {srSharedNames.join(", ")}
                            </span>
                          )}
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
                const sessSharedIds = sharedPartnerIdsBySession.get(s.id) ?? [];
                const sessSharedNames = sharedPartnerNamesBySession.get(s.id) ?? [];
                const booked = Object.values(bookedCountsBySession.get(s.id) ?? {}).reduce((n, c) => n + c, 0);
                const meta = [
                  s.room ? { label: "Room", value: s.room } : null,
                  s.max_people ? { label: "Room limit", value: `${s.max_people} people` } : null,
                  s.contact ? { label: "Contact", value: s.contact } : null,
                  s.note ? { label: "Note", value: s.note } : null,
                ].filter((m): m is { label: string; value: string } => m !== null);
                const edit = (
                  <EditSessionModal
                    contactSuggestions={contactSuggestions}
                    action={updateSessionRoom}
                    sessionId={s.id}
                    when={`${formatShortDay(s.starts_at, tz)} · ${formatRange(s.starts_at, s.ends_at, tz)}`}
                    types={rowTypes}
                    knownRooms={knownRooms}
                    hardwareGroups={hardwareGroups}
                    bookedCounts={bookedCountsBySession.get(s.id) ?? {}}
                    bookedTotal={booked}
                    past={past}
                    isRecurring={Boolean(s.series_id)}
                    seriesAnchorId={s.series_id ? `series-${s.series_id}` : "recurring"}
                    defaultTurnMinutes={project.turn_minutes}
                    deleteAfter={project.retention_mode === "semester" ? project.delete_after : null}
                    shareableLabs={shareableLabOptions}
                    initialSharedLabIds={sessSharedIds}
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
                    }}
                    dangerActions={
                      <>
                        {!past && (
                          s.cancelled ? (
                            <Confirm
                              label="Restore session"
                              title="Restore this session?"
                              className="btn-secondary btn-sm"
                            >
                              <form action={setSessionCancelled}>
                                <input type="hidden" name="sessionId" value={s.id} />
                                <input type="hidden" name="cancelled" value="no" />
                                <button className="btn-secondary" type="submit">Restore session</button>
                              </form>
                            </Confirm>
                          ) : (
                            <StaffCancelActionModal
                              action={setSessionCancelled}
                              triggerLabel="Cancel session"
                              title="Cancel this session?"
                              description="Cancels all active bookings in this session and hides it from the schedule."
                              confirmLabel="Cancel session"
                              pendingLabel="Cancelling…"
                              affectedBookings={booked}
                              hiddenFields={{ sessionId: s.id, cancelled: "yes" }}
                              placeholder="e.g. Lab closed due to maintenance — please book Thursday's session instead."
                            />
                          )
                        )}
                        <StaffCancelActionModal
                          action={deleteSession}
                          triggerLabel="Delete"
                          title="Delete this session?"
                          description="Permanently removes this session and its turns from the schedule."
                          confirmLabel="Delete session"
                          pendingLabel="Deleting…"
                          affectedBookings={past ? 0 : booked}
                          hiddenFields={{ sessionId: s.id }}
                          placeholder="e.g. Session removed — please pick another open session on the schedule."
                        />
                      </>
                    }
                  />
                );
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
                        {sessHw.isCustom && (
                          <span
                            title={sessHw.tooltip}
                            className="max-w-[14rem] truncate rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent"
                          >
                            {sessHw.label}
                          </span>
                        )}
                        {sessSharedNames.length > 0 && (
                          <span
                            title={`Shared with ${sessSharedNames.join(", ")}`}
                            className="rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent"
                          >
                            Shared with {sessSharedNames.join(", ")}
                          </span>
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
                      {!s.series_id && (
                        <AddSessionModal
                          contactSuggestions={contactSuggestions}
                          action={addSession}
                          defaultDate={duplicateDay}
                          defaultTurnMinutes={project.turn_minutes}
                          defaultGapMinutes={project.default_gap_minutes}
                          availableUnits={availableUnits ?? 0}
                          hardwareGroups={hardwareGroups}
                          rollingLimit={project.schedule_open_sessions_limit}
                          sessionTypes={savedTypes}
                          knownRooms={knownRooms}
                          retentionMode={project.retention_mode}
                          deleteAfter={project.delete_after}
                          timezone={tz}
                          holidays={holidayRanges}
                          shareableLabs={shareableLabOptions}
                          initialSharedLabIds={sessSharedIds}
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
