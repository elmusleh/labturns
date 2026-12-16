import type { Metadata } from "next";
import Link from "next/link";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { PageHeader } from "@/components/PageHeader";
import { SubmitButton } from "@/components/SubmitButton";
import { deriveDisplayName } from "@/lib/display-name";
import { projectPath, requireProject } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";
import {
  adminAddTeamMember,
  adminCreateTeam,
  adminDeleteTeam,
  adminImportTeams,
  adminRemoveTeamMember,
  adminSetAllTeamsLocked,
  adminSetTeamLocked,
  saveTeamsSettings,
} from "../actions";

export const metadata: Metadata = { title: "Teams" };

type AdminTeamRow = {
  id: string;
  name: string;
  join_code: string;
  locked: boolean;
  created_at: string;
  members: { id: string; email: string }[];
};

/**
 * Admin Teams management (`/[project]/admin/teams`):
 * Full flexibility to enable/disable teams (Off / Optional / Required), toggle auto-lock on first booking,
 * bulk-import rosters (e.g. from Moodle/StudIP), create/edit/delete teams, and lock/unlock individually or globally.
 */
export default async function AdminTeamsPage({ searchParams }: PageProps<"/[project]/admin/teams">) {
  const [sp, project, base, supabase] = await Promise.all([
    searchParams,
    requireProject(),
    projectPath(),
    createClient(),
  ]);

  const { data: teamRows } = await supabase
    .from("project_teams")
    .select("id, name, join_code, locked, created_at, members:project_team_members(id, email)")
    .eq("project_id", project.id)
    .order("created_at");

  const teams = (teamRows ?? []) as unknown as AdminTeamRow[];
  const totalMembers = teams.reduce((sum, t) => sum + t.members.length, 0);
  const lockedCount = teams.filter((t) => t.locked).length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Lab teams"
        description="Optionally enforce fixed student teams so booking limits (total turns & per-hardware caps) apply across the whole team — preventing teammates from taking turns booking extra slots."
      />

      <Flash ok={sp.ok} error={sp.error} />

      {/* 1. Enable / Disable & Policy */}
      <section className="card flex flex-col gap-4" aria-labelledby="teams-policy-h">
        <div>
          <h2 id="teams-policy-h" className="text-xl font-semibold">Team policy</h2>
          <p className="muted text-sm">
            Students can form and adjust their own teams on{" "}
            <Link className="link" href={`${base}/team`}>{base}/team</Link> without admin intervention while unlocked. Staff can always add, move, lock, or unlock anytime.
          </p>
        </div>

        <form action={saveTeamsSettings} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="teams_mode">Teams mode</label>
              <select id="teams_mode" name="teams_mode" defaultValue={project.teams_mode} className="field">
                <option value="off">Off — individual / optional per-booking teammates</option>
                <option value="optional">Optional — students may form teams; team caps apply to members</option>
                <option value="required">Required — students must join or create a team before booking</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="teams_max_size">Max members per team</label>
              <input
                id="teams_max_size"
                name="teams_max_size"
                type="number"
                min={2}
                max={20}
                defaultValue={project.teams_max_size}
                className="field tabular-nums"
              />
            </div>
          </div>

          <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-semibold">
            <input type="checkbox" name="teams_lock_on_book" defaultChecked={project.teams_lock_on_book} />
            Auto-lock each team after its first booking (stops students from leaving and rebooking under a new team)
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="muted text-xs">
              Existing bookings are never cancelled when changing team settings.
            </p>
            <SubmitButton className="btn w-full sm:w-auto" pendingLabel="Saving…">Save team settings</SubmitButton>
          </div>
        </form>
      </section>

      {/* 2. Quick Create & Bulk Import */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card flex flex-col gap-3" aria-labelledby="bulk-import-h">
          <div>
            <h2 id="bulk-import-h" className="text-lg font-semibold">Paste roster (bulk import)</h2>
            <p className="muted text-xs">
              One team per line — supports <code>Team 1: a@uni.de, b@uni.de</code> or CSV/comma-separated emails.
            </p>
          </div>
          <form action={adminImportTeams} className="flex flex-col gap-3">
            <textarea
              name="roster"
              rows={4}
              required
              maxLength={40000}
              placeholder={"Team 1: alice@uni.de, bob@uni.de\nTeam 2: carol@uni.de, dave@uni.de"}
              className="field font-mono text-xs"
            />
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input type="checkbox" name="lock_imported" defaultChecked />
              Lock imported teams immediately
            </label>
            <div className="flex justify-end">
              <SubmitButton className="btn-secondary btn-sm" pendingLabel="Importing…">Import teams</SubmitButton>
            </div>
          </form>
        </section>

        <section className="card flex flex-col gap-3" aria-labelledby="create-one-h">
          <div>
            <h2 id="create-one-h" className="text-lg font-semibold">Create a single team</h2>
            <p className="muted text-xs">
              Create a named team manually (optionally with initial member emails).
            </p>
          </div>
          <form action={adminCreateTeam} className="flex flex-col gap-3">
            <div>
              <label className="label text-xs" htmlFor="new-team-name">Team name</label>
              <input
                id="new-team-name"
                name="name"
                required
                maxLength={60}
                placeholder={`Team ${teams.length + 1}`}
                className="field !min-h-10 !py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="new-team-emails">Member emails (optional)</label>
              <textarea
                id="new-team-emails"
                name="members"
                rows={2}
                maxLength={2000}
                placeholder="alice@uni.de, bob@uni.de"
                className="field !min-h-[4rem] !py-1.5 text-sm"
              />
            </div>
            <div className="flex justify-end">
              <SubmitButton className="btn-secondary btn-sm" pendingLabel="Creating…">Create team</SubmitButton>
            </div>
          </form>
        </section>
      </div>

      {/* 3. Teams Roster List */}
      <section className="card flex flex-col gap-4" aria-labelledby="teams-list-h">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="teams-list-h" className="text-xl font-semibold">Registered teams</h2>
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
                {teams.length} {teams.length === 1 ? "team" : "teams"} · {totalMembers} {totalMembers === 1 ? "student" : "students"}
              </span>
            </div>
            {teams.length > 0 && (
              <p className="muted mt-0.5 text-xs">{lockedCount} of {teams.length} locked</p>
            )}
          </div>
          {teams.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <form action={adminSetAllTeamsLocked}>
                <input type="hidden" name="locked" value="yes" />
                <SubmitButton className="btn-secondary btn-sm" pendingLabel="Locking…">Lock all</SubmitButton>
              </form>
              <form action={adminSetAllTeamsLocked}>
                <input type="hidden" name="locked" value="no" />
                <SubmitButton className="btn-secondary btn-sm" pendingLabel="Unlocking…">Unlock all</SubmitButton>
              </form>
            </div>
          )}
        </div>

        {teams.length === 0 ? (
          <p className="muted py-4 text-sm">
            No teams yet. Paste a roster above, create one manually, or enable teams so students can form their own on{" "}
            <Link className="link" href={`${base}/team`}>My team</Link>.
          </p>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {teams.map((t) => (
              <li key={t.id} className="flex flex-col gap-3 rounded-xl border border-line bg-surface-muted/35 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-fg">{t.name}</h3>
                      <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-muted">
                        {t.join_code}
                      </code>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          t.locked ? "bg-warn-bg text-warn" : "bg-good-bg text-good"
                        }`}
                      >
                        {t.locked ? "Locked" : "Open"}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <form action={adminSetTeamLocked}>
                      <input type="hidden" name="teamId" value={t.id} />
                      <input type="hidden" name="locked" value={t.locked ? "no" : "yes"} />
                      <SubmitButton className="btn-secondary btn-sm" pendingLabel="…">
                        {t.locked ? "Unlock" : "Lock"}
                      </SubmitButton>
                    </form>
                    <Confirm label="Delete" title={`Delete ${t.name}?`} className="btn-danger btn-sm">
                      <p>
                        Removes <b>{t.name}</b> and its member links. Existing bookings are kept untouched.
                      </p>
                      <form action={adminDeleteTeam}>
                        <input type="hidden" name="teamId" value={t.id} />
                        <button type="submit" className="btn-danger">Delete team</button>
                      </form>
                    </Confirm>
                  </div>
                </div>

                {t.members.length > 0 ? (
                  <ul className="flex flex-col divide-y divide-line/70 rounded-lg border border-line bg-surface px-3 text-xs">
                    {t.members.map((m) => {
                      const displayName = deriveDisplayName(m.email);
                      return (
                        <li key={m.id} className="flex items-center justify-between gap-2 py-2">
                          <div className="min-w-0">
                            {displayName && <span className="block truncate font-semibold text-fg">{displayName}</span>}
                            <span className="muted block truncate">{m.email}</span>
                          </div>
                          <form action={adminRemoveTeamMember}>
                            <input type="hidden" name="teamId" value={t.id} />
                            <input type="hidden" name="memberId" value={m.id} />
                            <button type="submit" className="muted cursor-pointer text-xs hover:text-bad hover:underline">
                              Remove
                            </button>
                          </form>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="muted text-xs">No members yet.</p>
                )}

                <form action={adminAddTeamMember} className="flex gap-2">
                  <input type="hidden" name="teamId" value={t.id} />
                  <input
                    name="email"
                    type="email"
                    required
                    maxLength={254}
                    placeholder="Add student email…"
                    aria-label={`Add email to ${t.name}`}
                    className="field !min-h-9 !py-1 text-xs"
                  />
                  <SubmitButton className="btn-secondary btn-sm shrink-0" pendingLabel="…">Add</SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
