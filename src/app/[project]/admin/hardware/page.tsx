import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { AddHardwareModal } from "@/components/AddHardwareModal";
import { AdminActiveFilters, AdminFilterButton, AdminViewButton, type FilterSection } from "@/components/AdminListControls";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { EditHardwareModal } from "@/components/EditHardwareModal";
import { Icon } from "@/components/Icon";
import { PageSizeSelect } from "@/components/PageSizeSelect";
import { Pagination } from "@/components/Pagination";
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
import { projectPath, requireProject } from "@/lib/project";
import { splitGroupName } from "@/lib/schedule";
import { createClient } from "@/lib/supabase/server";
import { addLabGroup, deleteKit, deleteLabGroup, setKitAvailable, updateLabGroup } from "../actions";

export const metadata: Metadata = { title: "Hardware" };

export default async function HardwarePage({ searchParams }: PageProps<"/[project]/admin/hardware">) {
  const [sp, cookieStore, base, project, supabase] = await Promise.all([
    searchParams,
    cookies(),
    projectPath(),
    requireProject(),
    createClient(),
  ]);

  const prefs = parseAdminPrefs(cookieStore.get(ADMIN_PREFS_COOKIE)?.value);
  const perPage = parsePageSize(sp.perPage, prefs.hardwarePerPage ?? DEFAULT_ADMIN_PAGE_SIZE);

  const [{ data: groups }, { data: kits }] = await Promise.all([
    supabase.from("lab_groups").select("*").eq("project_id", project.id).order("sort"),
    supabase.from("kits").select("*").eq("project_id", project.id).order("label"),
  ]);

  const allGroups = groups ?? [];
  const allKits = kits ?? [];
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
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-extrabold">Hardware</h1>
          <p className="muted mt-1 text-sm sm:text-base">
            Students book by hardware type. Each unit in service is one group per time slot, and each hardware type sets how
            many students share a unit. Lowering the unit count parks units without upcoming bookings and never cancels
            existing bookings.
          </p>
          <p className="muted mt-2 text-sm">
            <span className="font-semibold text-fg">Lab visits without hardware?</span> Add an entry such as{" "}
            <strong>Lab visit</strong> used for <strong>No hardware</strong>, set how many groups can attend per slot and how many students each holds, then pick
            which sessions include it on the <Link href={`${base}/admin/sessions`} className="underline">Sessions</Link> page.
          </p>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <AddHardwareModal action={addLabGroup} defaultSeats={project.seats_per_turn} />
        </div>
      </div>

      <Flash ok={sp.ok} error={sp.error} />

      <section className="flex flex-col gap-3" aria-labelledby="all-hardware">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="all-hardware" className="text-xl font-semibold">All hardware</h2>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
              {allGroups.length}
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
                const edit = (
                  <EditHardwareModal
                    key={`${g.id}-${inService}-${g.seats_per_turn}-${g.name}-${g.note ?? ""}`}
                    action={updateLabGroup}
                    labGroupId={g.id}
                    seatsPerTurn={g.seats_per_turn}
                    initial={{ name: cleanName, labs: labsLabel ?? "", note: g.note ?? "", inService }}
                    dangerAction={
                      <Confirm label="Delete hardware" title={`Delete ${cleanName}?`}>
                        <p>
                          This permanently deletes <b>{cleanName}</b> and all of its units. Any students with active upcoming bookings will be notified by email first.
                        </p>
                        <form action={deleteLabGroup}>
                          <input type="hidden" name="lab_group_id" value={g.id} />
                          <button className="btn-danger" type="submit">Delete {cleanName}</button>
                        </form>
                      </Confirm>
                    }
                  />
                );
                if (view === "compact") {
                  return (
                    <li key={g.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <span className="font-semibold">{cleanName}</span>
                        {labsLabel && (
                          <span className="rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent">{labsLabel}</span>
                        )}
                        {inService === 0 && <span className="rounded bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">paused</span>}
                      </div>
                      <span className="muted text-sm tabular-nums">
                        <b className="text-fg">{inService}</b> in service{outOfService > 0 ? ` · ${outOfService} out` : ""}
                        {` · ${g.seats_per_turn} per group`}
                        {inService > 0 ? ` · ${inService * g.seats_per_turn} per slot` : ""}
                      </span>
                      {edit}
                    </li>
                  );
                }
                return (
                  <li key={g.id} className="card flex flex-col gap-3" aria-labelledby={`g-${g.id}`}>
                    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h3 id={`g-${g.id}`} className="text-lg font-semibold">{cleanName}</h3>
                        {labsLabel && (
                          <span className="rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent">
                            {labsLabel}
                          </span>
                        )}
                        {inService === 0 && (
                          <span className="rounded bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">paused</span>
                        )}
                      </div>
                      <p className="muted text-sm tabular-nums">
                        <b className="text-fg">{inService}</b> {inService === 1 ? "unit" : "units"} in service
                        {outOfService > 0 ? ` · ${outOfService} out of service` : ""}
                        {` · ${g.seats_per_turn} ${g.seats_per_turn === 1 ? "student" : "students"} per group`}
                        {inService > 0 ? ` · up to ${inService * g.seats_per_turn} per slot` : ""}
                      </p>
                    </div>
                    {g.note && (
                      <p className="muted text-sm">
                        <span className="font-semibold text-fg">Note:</span> {g.note}
                      </p>
                    )}

                    <div className="flex flex-wrap items-start gap-2 border-t border-line pt-3 text-sm">
                      {edit}
                      {groupKits.length > 0 && (
                        <details className="group min-w-0 flex-1 basis-full sm:basis-auto">
                          <summary className="btn-secondary btn-sm inline-flex cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                            Individual units ({groupKits.length})
                            <span aria-hidden="true" className="transition-transform group-open:rotate-180">▾</span>
                          </summary>
                          <p className="muted mt-3 text-xs">
                            Take a broken unit out of service temporarily, or delete an unused unit permanently.
                          </p>
                          <ul className="mt-2 flex flex-col divide-y divide-line">
                            {groupKits.map((k) => (
                              <li key={k.id} className="flex flex-wrap items-center gap-3 py-2">
                                <span className="min-w-24 font-semibold">{k.label}</span>
                                <span className={`rounded px-2 py-0.5 text-xs font-semibold ${k.available ? "bg-good-bg text-good" : "bg-bad-bg text-bad"}`}>
                                  {k.available ? "In service" : "Out of service"}
                                </span>
                                <span className="ml-auto flex flex-wrap items-center gap-2">
                                  {k.available ? (
                                    <Confirm label="Take out of service" title={`Take ${k.label} out of service?`} className="btn-secondary btn-sm">
                                      <p>Future bookings on {k.label} are cancelled and those students get an email.</p>
                                      <form action={setKitAvailable}>
                                        <input type="hidden" name="kitId" value={k.id} />
                                        <input type="hidden" name="available" value="no" />
                                        <button className="btn-danger" type="submit">Take {k.label} out of service</button>
                                      </form>
                                    </Confirm>
                                  ) : (
                                    <form action={setKitAvailable}>
                                      <input type="hidden" name="kitId" value={k.id} />
                                      <input type="hidden" name="available" value="yes" />
                                      <button className="btn-secondary btn-sm" type="submit">Put back in service</button>
                                    </form>
                                  )}
                                  <Confirm label="Delete" title={`Delete ${k.label}?`}>
                                    <p>This permanently deletes {k.label}. Any students with active upcoming bookings on it will be notified by email first.</p>
                                    <form action={deleteKit}>
                                      <input type="hidden" name="kitId" value={k.id} />
                                      <button className="btn-danger" type="submit">Delete {k.label}</button>
                                    </form>
                                  </Confirm>
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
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
