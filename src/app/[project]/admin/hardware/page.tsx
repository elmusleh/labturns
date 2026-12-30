import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { AddHardwareModal } from "@/components/AddHardwareModal";
import { AdminActiveFilters, AdminFilterButton, AdminViewButton, type FilterSection } from "@/components/AdminListControls";
import { Confirm } from "@/components/Confirm";
import type { CourseOption } from "@/components/CourseScopeAndQuotasField";
import { EditUnitModal } from "@/components/EditUnitModal";
import { Flash } from "@/components/Flash";
import type { HardwareCourseOverride } from "@/components/HardwareCourseRulesField";
import { HardwareSettingsModal } from "@/components/HardwareSettingsModal";
import { HardwareUnitsPanel } from "@/components/HardwareUnitsPanel";
import { PageHeader } from "@/components/PageHeader";
import { EditHardwareModal } from "@/components/EditHardwareModal";
import { Icon } from "@/components/Icon";
import { PageSizeSelect } from "@/components/PageSizeSelect";
import { Pagination } from "@/components/Pagination";
import { StaffCancelActionModal } from "@/components/StaffCancelActionModal";
import { UnitLoanModal } from "@/components/UnitLoanModal";
import { requireLabAdmin } from "@/lib/auth";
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
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";
import { listProjectCourses } from "@/lib/public";
import { splitGroupName, type BookingMode } from "@/lib/schedule";
import { createClient } from "@/lib/supabase/server";
import {
  addLabGroup,
  approveKitLoan,
  createKitLoan,
  declineKitLoan,
  deleteKit,
  deleteLabGroup,
  returnKitLoan,
  saveHardwareSettings,
  setKitAvailable,
  updateKit,
  updateLabGroup,
} from "../actions";

export const metadata: Metadata = { title: "Hardware" };

export default async function HardwarePage({ searchParams }: PageProps<"/[project]/admin/hardware">) {
  await requireLabAdmin();
  const [sp, cookieStore, ctx, supabase] = await Promise.all([
    searchParams,
    cookies(),
    requireRouteContext(),
    createClient(),
  ]);
  const { project } = ctx;
  const base = projectHref(ctx.slug);
  const courses = await listProjectCourses(project.id);
  const courseOptions: CourseOption[] = courses.map((c) => ({ id: c.id, code: c.code, name: c.name, slug: c.slug }));
  const courseById = new Map(courses.map((c) => [c.id, c]));

  const prefs = parseAdminPrefs(cookieStore.get(ADMIN_PREFS_COOKIE)?.value);
  const perPage = parsePageSize(sp.perPage, prefs.hardwarePerPage ?? DEFAULT_ADMIN_PAGE_SIZE);

  const nowIso = new Date().toISOString();
  const [{ data: groups }, { data: kits }, { data: loans }, { data: upcomingBookings }, { data: overrideRows }] = await Promise.all([
    supabase.from("lab_groups").select("*").eq("project_id", project.id).order("sort"),
    supabase.from("kits").select("*").eq("project_id", project.id).order("label"),
    supabase
      .from("kit_loans")
      .select("*")
      .eq("project_id", project.id)
      .in("status", ["requested", "active"])
      .order("created_at", { ascending: false }),
    supabase
      .from("bookings")
      .select("id, seats, turns!inner(kit_id, ends_at), booking_members(id)")
      .eq("project_id", project.id)
      .eq("status", "active")
      .gt("turns.ends_at", nowIso),
    courses.length > 0
      ? supabase
          .from("lab_group_course_settings")
          .select("lab_group_id, course_id, booking_mode, seats_per_turn, max_team_size")
          .eq("project_id", project.id)
      : Promise.resolve({ data: [] }),
  ]);

  const allGroups = groups ?? [];
  const allKits = kits ?? [];
  const allLoans = loans ?? [];
  const pendingLoans = allLoans.filter((l) => l.status === "requested");
  const activeLoanByKit = new Map(allLoans.filter((l) => l.status === "active").map((l) => [l.kit_id, l]));
  const kitById = new Map(allKits.map((k) => [k.id, k]));
  const upcomingByGroup = new Map<string, { bookings: number; multiSeat: number; teammates: number }>();
  const upcomingByKit = new Map<string, number>();
  for (const b of (upcomingBookings ?? []) as unknown as {
    id: string;
    seats: number;
    turns: { kit_id: string; ends_at: string } | { kit_id: string; ends_at: string }[];
    booking_members?: { id: string }[] | null;
  }[]) {
    const turn = Array.isArray(b.turns) ? b.turns[0] : b.turns;
    const kit = turn ? kitById.get(turn.kit_id) : undefined;
    if (!kit) continue;
    upcomingByKit.set(kit.id, (upcomingByKit.get(kit.id) ?? 0) + 1);
    const prev = upcomingByGroup.get(kit.lab_group_id) ?? { bookings: 0, multiSeat: 0, teammates: 0 };
    prev.bookings += 1;
    if (b.seats > 1) prev.multiSeat += 1;
    prev.teammates += (b.booking_members ?? []).length;
    upcomingByGroup.set(kit.lab_group_id, prev);
  }
  const overridesByGroup = new Map<string, HardwareCourseOverride[]>();
  for (const o of overrideRows ?? []) {
    const list = overridesByGroup.get(o.lab_group_id) ?? [];
    list.push({
      courseId: o.course_id,
      bookingMode: (o.booking_mode === "solo" || o.booking_mode === "team_unit" || o.booking_mode === "seats"
        ? o.booking_mode
        : "seats") as BookingMode,
      seatsPerTurn: o.seats_per_turn,
      maxTeamSize: o.max_team_size,
    });
    overridesByGroup.set(o.lab_group_id, list);
  }
  const groupNameById = new Map(allGroups.map((g) => [g.id, splitGroupName(g.name).name]));
  const totalInService = allKits.filter((k) => k.available).length;
  const totalOutOfService = allKits.length - totalInService;

  const view = adminView(prefs, "hardwareView");
  const statusFilter = parseMultiParam(sp.status, ["in_service", "paused", "partly_out"]);
  const usedForFilter = parseMultiParam(sp.used);
  const unitStats = (groupId: string) => {
    const own = allKits.filter((k) => k.lab_group_id === groupId);
    const inService = own.filter((k) => k.available).length;
    return { inService, out: own.length - inService };
  };
  const statusOf = (groupId: string) => {
    const { inService, out } = unitStats(groupId);
    return [inService === 0 ? "paused" : "in_service", ...(out > 0 ? ["partly_out"] : [])];
  };
  const usedForLabels = [...new Set(allGroups.map((g) => splitGroupName(g.name).labs ?? "").filter(Boolean))].sort();
  const statusCounts = new Set(allGroups.flatMap((g) => statusOf(g.id)));
  const filterSections: FilterSection[] = [
    {
      key: "status",
      label: "Status",
      options: [
        { value: "in_service", label: "In service" },
        { value: "paused", label: "Paused (0 units)" },
        { value: "partly_out", label: "Has units out of service" },
      ].filter((o) => statusCounts.has(o.value)),
    },
    { key: "used", label: "Used for", options: usedForLabels.map((l) => ({ value: l, label: l })) },
  ];
  const activeFilters = { status: statusFilter, used: usedForFilter };
  const filteredGroups = allGroups
    .filter((g) => statusFilter.length === 0 || statusOf(g.id).some((st) => statusFilter.includes(st)))
    .filter((g) => usedForFilter.length === 0 || usedForFilter.includes(splitGroupName(g.name).labs ?? ""));

  const paged = paginateSlice(filteredGroups, sp.page, perPage);
  const showPerPage = shouldShowPageSize(filteredGroups.length, perPage);

  const hardwareHref = (p: number) => {
    const qs = new URLSearchParams();
    for (const [key, values] of Object.entries(activeFilters)) if (values.length) qs.set(key, values.join(","));
    if (perPage !== DEFAULT_ADMIN_PAGE_SIZE || sp.perPage) qs.set("perPage", String(perPage));
    if (p > 1) qs.set("page", String(p));
    const q = qs.toString();
    return q ? `${base}/admin/hardware?${q}#all-hardware` : `${base}/admin/hardware#all-hardware`;
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Hardware"
        actions={
          <>
            <HardwareSettingsModal borrowingEnabled={project.borrowing_enabled} saveAction={saveHardwareSettings} />
            <AddHardwareModal
              action={addLabGroup}
              defaultSeats={project.seats_per_turn}
              teamsMode={project.teams_mode}
              teamsMaxSize={project.teams_max_size}
              courses={courseOptions}
            />
          </>
        }
        description={
          <>
            <p>
              Students book by hardware type. Each unit in service is one group per time slot, and each hardware type sets how
              many students share a unit. Lowering the unit count parks units without upcoming bookings and never cancels
              existing bookings.
            </p>
            <p className="mt-2 text-sm">
              <span className="font-semibold text-fg">Lab visits without hardware?</span> Add an entry such as{" "}
              <strong>Lab visit</strong> used for <strong>No hardware</strong>, set how many groups can attend per slot and how many students each holds, then pick
              which sessions include it on the <Link href={`${base}/admin/sessions`} className="link">Sessions</Link> page.
            </p>
          </>
        }
      />

      <Flash ok={sp.ok} error={sp.error} />

      {pendingLoans.length > 0 && (
        <section className="card flex flex-col gap-3 border-accent/40 bg-accent-soft/25" aria-labelledby="pending-loans">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="pending-loans" className="text-lg font-semibold">
              Pending borrowing &amp; reservation requests ({pendingLoans.length})
            </h2>
            <span className="muted text-xs">Approving assigns the unit and blocks it from regular course turns.</span>
          </div>
          <ul className="flex flex-col divide-y divide-line">
            {pendingLoans.map((loan) => {
              const kit = kitById.get(loan.kit_id);
              const gName = kit ? groupNameById.get(kit.lab_group_id) ?? "Hardware" : "Hardware";
              const isTakeHome = loan.kind === "take_home";
              return (
                <li key={loan.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{gName} — {kit?.label ?? "Unit"}</span>
                      <span className="rounded bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">
                        {isTakeHome ? "Borrow (take home)" : "Reserve (in lab)"}
                      </span>
                    </div>
                    <p className="muted text-xs">
                      <b className="text-fg">{loan.borrower_email}</b>
                      {loan.due_at ? ` · until ${loan.due_at}` : ""}
                      {loan.location ? ` · ${loan.location}` : ""}
                      {loan.note ? ` · ${loan.note}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Confirm
                      label="Approve & assign"
                      title={`Assign ${kit?.label ?? "this unit"} to ${loan.borrower_email}?`}
                      className="btn btn-sm"
                    >
                      <p>
                        Approving assigns <b>{kit?.label ?? "this unit"}</b> ({isTakeHome ? "take home" : "in lab"}) and blocks it from regular course turns.
                      </p>
                      <p className="rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
                        Any upcoming student bookings on this unit will be cancelled automatically and those students will be emailed to rebook.
                      </p>
                      <form action={approveKitLoan}>
                        <input type="hidden" name="loanId" value={loan.id} />
                        <button type="submit" className="btn">Approve &amp; assign</button>
                      </form>
                    </Confirm>
                    <form action={declineKitLoan}>
                      <input type="hidden" name="loanId" value={loan.id} />
                      <button type="submit" className="btn-secondary btn-sm">Decline</button>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="all-hardware">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="all-hardware" className="scroll-mt-36 text-xl font-semibold sm:scroll-mt-28">All hardware</h2>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
              {filteredGroups.length}
            </span>
          </div>
          {allGroups.length > 0 && (
            <p className="muted text-xs tabular-nums">
              {totalInService} {totalInService === 1 ? "unit" : "units"} in service
              {totalOutOfService > 0 ? ` · ${totalOutOfService} out of service` : ""}
            </p>
          )}
        </div>
        {/* Same toolbar row as Sessions: Filter and View on the right. */}
        {allGroups.length > 0 && (
          <div className="no-print flex flex-wrap items-center justify-end gap-2">
            <AdminFilterButton title="Filter hardware" sections={filterSections} active={activeFilters} anchor="all-hardware" />
            <AdminViewButton
              title="Hardware view"
              prefKey="hardwareView"
              value={view}
              options={[
                { value: "cards", label: "Cards", hint: "Each hardware type with its note and individual units." },
                { value: "compact", label: "Compact list", hint: "One line per hardware type, to scan the inventory." },
              ]}
            />
          </div>
        )}
        <AdminActiveFilters
          sections={filterSections}
          active={activeFilters}
          shown={filteredGroups.length}
          total={allGroups.length}
          noun={["hardware type", "hardware types"]}
          anchor="all-hardware"
        />

        {allGroups.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent">
              <Icon name="grid" className="h-5 w-5" />
            </span>
            <div className="max-w-md">
              <p className="font-semibold">No hardware configured yet</p>
              <p className="muted mt-1 text-sm">
                Click <b>Add hardware</b> above to add your first kit, robot, or bench type.
              </p>
            </div>
          </div>
        ) : (
          <>
            {paged.items.length === 0 && (
              <div className="card flex flex-col items-center gap-2 px-6 py-10 text-center">
                <p className="font-semibold">No hardware matches these filters</p>
                <p className="muted text-sm">Remove a filter above, or use Clear all.</p>
              </div>
            )}
            <ul className={view === "compact" ? "card flex flex-col divide-y divide-line !p-0" : "flex flex-col gap-4"}>
              {paged.items.map((g) => {
                const groupKits = allKits.filter((k) => k.lab_group_id === g.id);
                const inService = groupKits.filter((k) => k.available).length;
                const outOfService = groupKits.length - inService;
                const { name: cleanName, labs: labsLabel } = splitGroupName(g.name);
                const mode: BookingMode =
                  g.booking_mode === "team_unit" || g.booking_mode === "solo" ? g.booking_mode : g.seats_per_turn === 1 ? "solo" : "seats";
                const modeSummary =
                  mode === "team_unit"
                    ? `1 team / unit (up to ${g.max_team_size})`
                    : mode === "solo"
                      ? "1 person / unit"
                      : `${g.seats_per_turn} students / bench`;
                const slotSummary =
                  inService === 0
                    ? ""
                    : mode === "team_unit"
                      ? ` · up to ${inService} ${inService === 1 ? "team" : "teams"} per slot`
                      : ` · up to ${inService * g.seats_per_turn} per slot`;
                const groupOverrides = overridesByGroup.get(g.id) ?? [];
                const courseScopeLabel =
                  courses.length === 0
                    ? null
                    : !g.course_ids || g.course_ids.length === 0 || g.course_ids.length >= courses.length
                      ? "All courses"
                      : g.course_ids.map((cid) => courseById.get(cid)?.code || courseById.get(cid)?.name || "Course").join(" · ");
                const groupUpcoming = upcomingByGroup.get(g.id) ?? { bookings: 0, multiSeat: 0, teammates: 0 };
                const edit = (
                  <EditHardwareModal
                    key={`${g.id}-${inService}-${g.seats_per_turn}-${mode}-${g.max_team_size}-${g.turns_needed}-${g.name}-${g.note ?? ""}-${g.allow_unit_choice}-${(g.course_ids ?? []).join(",")}-${groupOverrides.length}`}
                    action={updateLabGroup}
                    labGroupId={g.id}
                    seatsPerTurn={g.seats_per_turn}
                    teamsMode={project.teams_mode}
                    teamsMaxSize={project.teams_max_size}
                    courses={courseOptions}
                    upcomingStats={groupUpcoming}
                    initial={{
                      name: cleanName,
                      labs: labsLabel ?? "",
                      note: g.note ?? "",
                      inService,
                      allowUnitChoice: g.allow_unit_choice,
                      bookingMode: mode,
                      maxTeamSize: g.max_team_size,
                      turnsNeeded: g.turns_needed,
                      courseIds: g.course_ids,
                      courseOverrides: groupOverrides,
                    }}
                    dangerAction={
                      <StaffCancelActionModal
                        action={deleteLabGroup}
                        triggerLabel="Delete hardware"
                        title={`Delete ${cleanName}?`}
                        description={`Permanently deletes ${cleanName} and all of its units.`}
                        confirmLabel={`Delete ${cleanName}`}
                        pendingLabel="Deleting…"
                        affectedBookings={groupUpcoming.bookings}
                        hiddenFields={{ lab_group_id: g.id }}
                      />
                    }
                  />
                );
                if (view === "compact") {
                  return (
                    <li key={g.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <span className="font-semibold">{cleanName}</span>
                        {labsLabel && (
                          <span className="rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent">{labsLabel}</span>
                        )}
                        {inService === 0 && <span className="rounded bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">paused</span>}
                      </div>
                      <span className="muted text-sm tabular-nums">
                        <b className="text-fg">{inService}</b> in service{outOfService > 0 ? ` · ${outOfService} out` : ""}
                        {` · ${modeSummary}`}
                        {slotSummary}
                      </span>
                      <div className="self-start sm:self-auto">{edit}</div>
                    </li>
                  );
                }
                return (
                  <li key={g.id} className="card flex flex-col gap-3" aria-labelledby={`g-${g.id}`}>
                    <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-x-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h3 id={`g-${g.id}`} className="text-lg font-semibold">{cleanName}</h3>
                        {labsLabel && (
                          <span className="rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent">
                            {labsLabel}
                          </span>
                        )}
                        {courseScopeLabel && (
                          <span
                            className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${
                              courseScopeLabel === "All courses"
                                ? "border-accent/40 bg-accent-soft text-accent"
                                : "border-line-strong bg-surface-muted text-fg"
                            }`}
                          >
                            {courseScopeLabel}
                          </span>
                        )}
                        {groupOverrides.map((ov) => {
                          const cLabel = courseById.get(ov.courseId)?.code || courseById.get(ov.courseId)?.name || "Course";
                          const ovText =
                            ov.bookingMode === "solo"
                              ? "solo"
                              : ov.bookingMode === "team_unit"
                                ? `team ≤${ov.maxTeamSize}`
                                : `${ov.seatsPerTurn}/bench`;
                          return (
                            <span
                              key={ov.courseId}
                              title={`${cLabel} books this hardware as ${ovText}`}
                              className="rounded border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-fg"
                            >
                              {cLabel}: {ovText}
                            </span>
                          );
                        })}
                        {inService === 0 && (
                          <span className="rounded bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">paused</span>
                        )}
                        {g.allow_unit_choice && (
                          <span className="rounded bg-surface-muted px-2 py-0.5 text-xs font-medium text-muted">
                            unit choice
                          </span>
                        )}
                      </div>
                      <p className="muted text-sm tabular-nums">
                        <b className="text-fg">{inService}</b> {inService === 1 ? "unit" : "units"} in service
                        {outOfService > 0 ? ` · ${outOfService} out of service` : ""}
                        {` · ${modeSummary}`}
                        {slotSummary}
                      </p>
                    </div>
                    {g.note && (
                      <p className="muted text-sm">
                        <span className="font-semibold text-fg">Note:</span> {g.note}
                      </p>
                    )}

                    <HardwareUnitsPanel editButton={edit} unitCount={groupKits.length}>
                      <p className="muted text-xs">
                        Edit a unit&apos;s specs or asset tag, take a broken unit out of service{project.borrowing_enabled ? ", or lend / reserve it for a thesis or project" : ""}.
                      </p>
                      <ul className="mt-2 flex flex-col divide-y divide-line">
                        {groupKits.map((k) => {
                          const loan = activeLoanByKit.get(k.id);
                          const statusBadge = loan
                            ? {
                                cls: "bg-accent-soft text-accent",
                                text:
                                  loan.kind === "take_home"
                                    ? `Borrowed${loan.due_at ? ` · due ${loan.due_at}` : ""}`
                                    : `Reserved (in lab)${loan.due_at ? ` · until ${loan.due_at}` : ""}`,
                              }
                            : k.available
                              ? { cls: "bg-good-bg text-good", text: "In service" }
                              : { cls: "bg-bad-bg text-bad", text: "Out of service" };

                          return (
                            <li key={k.id} className="flex flex-col gap-2.5 py-3 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex min-w-0 flex-col gap-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold">{k.label}</span>
                                  <span className={`rounded px-2 py-0.5 text-xs font-semibold ${statusBadge.cls}`}>
                                    {statusBadge.text}
                                  </span>
                                  {k.asset_tag && (
                                    <span className="rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-muted">
                                      {k.asset_tag}
                                    </span>
                                  )}
                                </div>
                                {k.note && (
                                  <p className="muted text-xs">{k.note}</p>
                                )}
                                {loan && (
                                  <p className="text-xs text-fg">
                                    <span className="muted">{loan.kind === "take_home" ? "Borrower:" : "Assigned to:"}</span>{" "}
                                    <b>{loan.borrower_email}</b>
                                    {loan.location ? <span className="muted"> · {loan.location}</span> : null}
                                    {loan.note ? <span className="muted"> · {loan.note}</span> : null}
                                  </p>
                                )}
                              </div>

                              <div className="flex shrink-0 flex-wrap items-center gap-2">
                                {loan ? (
                                  <form action={returnKitLoan}>
                                    <input type="hidden" name="loanId" value={loan.id} />
                                    <button className="btn-secondary btn-sm" type="submit">
                                      {loan.kind === "take_home" ? "Mark returned" : "Release unit"}
                                    </button>
                                  </form>
                                ) : (
                                  <>
                                    {project.borrowing_enabled && k.available && (
                                      <UnitLoanModal
                                        action={createKitLoan}
                                        kitId={k.id}
                                        unitLabel={k.label}
                                        unitNote={k.note}
                                      />
                                    )}
                                    {k.available ? (
                                      <StaffCancelActionModal
                                        action={setKitAvailable}
                                        triggerLabel="Take out of service"
                                        triggerClassName="btn-secondary btn-sm"
                                        title={`Take ${k.label} out of service?`}
                                        description={`Marks ${k.label} unavailable and cancels any upcoming bookings on it.`}
                                        confirmLabel={`Disable ${k.label}`}
                                        pendingLabel="Updating…"
                                        affectedBookings={upcomingByKit.get(k.id) ?? 0}
                                        hiddenFields={{ kitId: k.id, available: "no" }}
                                      />
                                    ) : (
                                      <form action={setKitAvailable}>
                                        <input type="hidden" name="kitId" value={k.id} />
                                        <input type="hidden" name="available" value="yes" />
                                        <button className="btn-secondary btn-sm" type="submit">Put back in service</button>
                                      </form>
                                    )}
                                  </>
                                )}
                                <EditUnitModal
                                  key={`${k.id}-${k.label}-${k.note ?? ""}-${k.asset_tag ?? ""}`}
                                  action={updateKit}
                                  kitId={k.id}
                                  initial={{ label: k.label, note: k.note ?? "", assetTag: k.asset_tag ?? "" }}
                                  dangerAction={
                                    <StaffCancelActionModal
                                      action={deleteKit}
                                      triggerLabel="Delete unit"
                                      title={`Delete ${k.label}?`}
                                      description={`Permanently deletes ${k.label}.`}
                                      confirmLabel={`Delete ${k.label}`}
                                      pendingLabel="Deleting…"
                                      affectedBookings={upcomingByKit.get(k.id) ?? 0}
                                      hiddenFields={{ kitId: k.id }}
                                    />
                                  }
                                />
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </HardwareUnitsPanel>
                  </li>
                );
              })}
            </ul>

            <Pagination
              page={paged.page}
              totalPages={paged.totalPages}
              totalItems={paged.totalItems}
              pageSize={paged.pageSize}
              hrefFor={hardwareHref}
              label="Hardware pagination"
              perPageControl={showPerPage ? <PageSizeSelect value={perPage} prefKey="hardwarePerPage" id="hardware-per-page" /> : undefined}
            />
          </>
        )}
      </section>
    </div>
  );
}
