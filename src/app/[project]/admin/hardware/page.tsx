import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { AddHardwareModal } from "@/components/AddHardwareModal";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { HardwareUnitCountForm } from "@/components/HardwareUnitCountForm";
import { Icon } from "@/components/Icon";
import { PageSizeSelect } from "@/components/PageSizeSelect";
import { Pagination } from "@/components/Pagination";
import {
  ADMIN_PREFS_COOKIE,
  DEFAULT_ADMIN_PAGE_SIZE,
  paginateSlice,
  parseAdminPrefs,
  parsePageSize,
  shouldShowPageSize,
} from "@/lib/admin-prefs";
import { projectPath, requireProject } from "@/lib/project";
import { splitGroupName } from "@/lib/schedule";
import { createClient } from "@/lib/supabase/server";
import { addLabGroup, deleteKit, deleteLabGroup, setKitAvailable, setUnitCount, updateLabGroup } from "../actions";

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

  const paged = paginateSlice(allGroups, sp.page, perPage);
  const showPerPage = shouldShowPageSize(allGroups.length, perPage);

  const hardwareHref = (p: number) => {
    const qs = new URLSearchParams();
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
            Students book by hardware type. Each unit in service provides one group of up to <b className="text-fg">{project.seats_per_turn}</b> students per time slot
            (the lab&apos;s <Link href={`${base}/admin/settings#seats_per_turn`} className="underline">default seats per group</Link>).
            Lowering the count parks units without upcoming bookings and never cancels existing bookings.
          </p>
          <p className="muted mt-2 text-sm">
            <span className="font-semibold text-fg">Lab visits without hardware?</span> Add an entry such as{" "}
            <strong>Lab visit</strong> used for <strong>No hardware</strong>, set how many groups can attend per slot, then pick
            which sessions include it on the <Link href={`${base}/admin/sessions`} className="underline">Sessions</Link> page.
          </p>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <AddHardwareModal action={addLabGroup} seatsPerTurn={project.seats_per_turn} />
        </div>
      </div>

      <Flash ok={sp.ok} error={sp.error} />

      <section className="flex flex-col gap-4" aria-labelledby="all-hardware">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="all-hardware" className="text-xl font-semibold">All hardware</h2>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
              {allGroups.length}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {allGroups.length > 0 && (
              <p className="muted text-xs tabular-nums">
                {totalInService} {totalInService === 1 ? "unit" : "units"} in service
                {totalOutOfService > 0 ? ` · ${totalOutOfService} out of service` : ""}
              </p>
            )}
          </div>
        </div>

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
            <div className="flex flex-col gap-4">
              {paged.items.map((g) => {
                const groupKits = allKits.filter((k) => k.lab_group_id === g.id);
                const inService = groupKits.filter((k) => k.available).length;
                const { name: cleanName, labs: labsLabel } = splitGroupName(g.name);
                return (
                  <section key={g.id} className="card flex flex-col gap-4" aria-labelledby={`g-${g.id}`}>
                    <h3 id={`g-${g.id}`} className="text-xl font-semibold">{cleanName}</h3>

                    <HardwareUnitCountForm
                      key={`${g.id}-${inService}`}
                      labGroupId={g.id}
                      hardwareName={cleanName}
                      inService={inService}
                      setUnitCountAction={setUnitCount}
                      deleteLabGroupAction={deleteLabGroup}
                    />

                    <form action={updateLabGroup} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
                      <input type="hidden" name="lab_group_id" value={g.id} />
                      <div>
                        <label className="label text-xs" htmlFor={`name-${g.id}`}>Hardware name</label>
                        <input id={`name-${g.id}`} name="name" required maxLength={60} defaultValue={cleanName} className="field !min-h-9 !py-1 text-sm" />
                      </div>
                      <div>
                        <label className="label text-xs" htmlFor={`labs-${g.id}`}>Used for (optional, shown on booking form)</label>
                        <input id={`labs-${g.id}`} name="labs" maxLength={40} defaultValue={labsLabel ?? ""} className="field !min-h-9 !py-1 text-sm" placeholder="e.g. Labs 1–2" />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="label text-xs" htmlFor={`note-${g.id}`}>Optional note shown on Manage booking &amp; emails</label>
                        <input id={`note-${g.id}`} name="note" maxLength={300} defaultValue={g.note ?? ""} className="field !min-h-9 !py-1 text-sm" placeholder="Leave empty unless you want a special tip for students" />
                      </div>
                      <div className="sm:col-span-2">
                        <button className="btn-secondary btn-sm w-full sm:w-auto" type="submit">Save details</button>
                      </div>
                    </form>

                    <div className="flex flex-wrap items-start justify-between gap-3 border-t border-line pt-3 text-sm">
                      {groupKits.length > 0 ? (
                        <details className="min-w-0 flex-1">
                          <summary className="muted cursor-pointer hover:text-accent">Manage individual units ({groupKits.length})</summary>
                          <p className="muted mt-2 text-xs">
                            Take a broken unit out of service temporarily, or delete an unused unit permanently.
                          </p>
                          <ul className="mt-3 flex flex-col gap-2">
                            {groupKits.map((k) => (
                              <li key={k.id} className="flex flex-wrap items-center gap-3">
                                <span className="min-w-24 font-semibold">{k.label}</span>
                                <span className={`rounded px-2 py-0.5 text-xs font-semibold ${k.available ? "bg-good-bg text-good" : "bg-bad-bg text-bad"}`}>
                                  {k.available ? "In service" : "Out of service"}
                                </span>
                                {k.available ? (
                                  <Confirm label="Take out of service" title={`Take ${k.label} out of service?`}>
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
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : (
                        <span className="muted self-center text-xs">No units configured.</span>
                      )}

                      <Confirm label="Delete" title={`Delete ${cleanName}?`}>
                        <p>
                          This permanently deletes <b>{cleanName}</b> and all of its units. Any students with active upcoming bookings will be notified by email first.
                        </p>
                        <form action={deleteLabGroup}>
                          <input type="hidden" name="lab_group_id" value={g.id} />
                          <button className="btn-danger" type="submit">Delete {cleanName}</button>
                        </form>
                      </Confirm>
                    </div>
                  </section>
                );
              })}
            </div>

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
