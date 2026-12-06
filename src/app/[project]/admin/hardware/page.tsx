import type { Metadata } from "next";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { splitGroupName } from "@/lib/schedule";
import { createClient } from "@/lib/supabase/server";
import { addLabGroup, deleteKit, deleteLabGroup, setKitAvailable, setUnitCount, updateLabGroup } from "../actions";
import { requireProject } from "@/lib/project";

export const metadata: Metadata = { title: "Hardware" };

export default async function HardwarePage({ searchParams }: PageProps<"/[project]/admin/hardware">) {
  const sp = await searchParams;
  const project = await requireProject();
  const supabase = await createClient();
  const [{ data: groups }, { data: kits }] = await Promise.all([
    supabase.from("lab_groups").select("*").eq("project_id", project.id).order("sort"),
    supabase.from("kits").select("*").eq("project_id", project.id).order("label"),
  ]);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-3xl font-extrabold">Hardware</h1>
        <p className="muted">
          Students book by hardware type. Each unit in service provides one group of up to 5 students per time slot. Lowering the count
          parks units without upcoming bookings and never cancels existing bookings.
        </p>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      {(groups ?? []).map((g) => {
        const groupKits = (kits ?? []).filter((k) => k.lab_group_id === g.id);
        const inService = groupKits.filter((k) => k.available).length;
        const { name: cleanName, labs: labsLabel } = splitGroupName(g.name);
        return (
          <section key={g.id} className="card flex flex-col gap-4" aria-labelledby={`g-${g.id}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 id={`g-${g.id}`} className="text-xl font-semibold">{cleanName}</h2>
                {labsLabel && <span className="rounded bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">{labsLabel}</span>}
              </div>
              <span className="muted text-sm">{inService} {inService === 1 ? "unit" : "units"} in service</span>
            </div>

            <form action={setUnitCount} className="flex flex-wrap items-end gap-3 rounded-lg bg-accent-soft p-3">
              <input type="hidden" name="lab_group_id" value={g.id} />
              <div>
                <label className="label" htmlFor={`count-${g.id}`}>Units in service</label>
                <input id={`count-${g.id}`} name="count" type="number" min={0} max={50} required className="field w-28" defaultValue={inService} />
              </div>
              <button className="btn" type="submit">Save count</button>
              <p className="muted text-sm">Groups per time slot for this hardware.</p>
            </form>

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

            {groupKits.length > 0 ? (
              <details className="text-sm">
                <summary className="muted cursor-pointer hover:text-accent">Manage individual units ({groupKits.length})</summary>
                <ul className="mt-3 flex flex-col gap-2">
                  {groupKits.map((k) => (
                    <li key={k.id} className="flex flex-wrap items-center gap-3">
                      <span className="min-w-24 font-semibold">{k.label}</span>
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${k.available ? "bg-good-bg text-good" : "bg-bad-bg text-bad"}`}>
                        {k.available ? "In service" : "Out of service"}
                      </span>
                      {k.available ? (
                        <Confirm label="Take out of service…">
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
                      <Confirm label="Delete…">
                        <p>Only possible when the unit has never been booked.</p>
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
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="muted">No units configured.</span>
                <Confirm label="Remove hardware type…">
                  <p>Remove <b>{cleanName}</b>? Only possible when it has no units.</p>
                  <form action={deleteLabGroup}>
                    <input type="hidden" name="lab_group_id" value={g.id} />
                    <button className="btn-danger" type="submit">Remove {cleanName}</button>
                  </form>
                </Confirm>
              </div>
            )}
          </section>
        );
      })}

      <section className="card flex flex-col gap-4" aria-labelledby="newg">
        <h2 id="newg" className="text-xl font-semibold">Add hardware</h2>
        <form action={addLabGroup} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="gname">Name</label>
            <input id="gname" name="name" required maxLength={60} className="field" placeholder="e.g. Inverted pendulum" />
          </div>
          <div>
            <label className="label" htmlFor="glabs">Used for (optional)</label>
            <input id="glabs" name="labs" maxLength={40} className="field" placeholder="e.g. Labs 4–5" />
          </div>
          <div>
            <label className="label" htmlFor="gunits">Units</label>
            <input id="gunits" name="units" type="number" min={0} max={50} defaultValue={1} className="field" />
          </div>
          <div>
            <label className="label" htmlFor="gnote">Optional note (Manage booking &amp; emails)</label>
            <input id="gnote" name="note" maxLength={300} className="field" placeholder="Optional tip for students" />
          </div>
          <div className="sm:col-span-2">
            <button className="btn w-full sm:w-auto" type="submit">Add hardware</button>
          </div>
        </form>
      </section>
    </div>
  );
}
