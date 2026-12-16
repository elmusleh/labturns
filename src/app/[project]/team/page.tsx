import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { CopyCodeButton } from "@/components/CopyCodeButton";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { deriveDisplayName } from "@/lib/display-name";
import { env } from "@/lib/env";
import { projectPath, requireProject } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";
import { addMyTeamMember, createMyTeam, joinProjectTeam, removeMyTeamMember, renameMyTeam } from "./actions";

export const metadata: Metadata = { title: "My team" };

type TeamWithMembers = {
  id: string;
  name: string;
  join_code: string;
  locked: boolean;
  members: { id: string; email: string; user_id: string | null }[];
};

/**
 * Student-facing Lab Team page (`/[project]/team`):
 * - Lets students create a team, join with a 6-character code, or add/remove teammates without admin intervention.
 * - Automatically locks once the team books (when `teams_lock_on_book` is enabled) or when staff lock teams,
 *   ensuring booking caps apply fairly across the entire team.
 */
export default async function MyTeamPage({ searchParams }: PageProps<"/[project]/team">) {
  const [user, sp, project, base, supabase] = await Promise.all([
    requireUser(),
    searchParams,
    requireProject(),
    projectPath(),
    createClient(),
  ]);

  const prefillCode = typeof sp.code === "string" ? sp.code.trim().toUpperCase().slice(0, 12) : "";
  const myEmail = user.email.toLowerCase();

  if (project.teams_mode === "off") {
    return (
      <div className="flex max-w-3xl flex-col gap-6">
        <BackLink href={base} label="Back to schedule" />
        <header className="flex flex-col gap-1">
          <p className="eyebrow">Teams</p>
          <h1 className="text-3xl font-extrabold">Lab teams are not enabled</h1>
          <p className="muted text-sm">
            This lab does not require fixed teams — you can book directly on the schedule.
          </p>
        </header>
        <div>
          <Link href={base} className="btn btn-sm">Open schedule</Link>
        </div>
      </div>
    );
  }

  // RLS policy project_teams_member_select returns ONLY the caller's own team in this project.
  const { data: teamRows } = await supabase
    .from("project_teams")
    .select("id, name, join_code, locked, members:project_team_members(id, email, user_id)")
    .eq("project_id", project.id)
    .order("created_at")
    .limit(5);

  const myTeam = ((teamRows ?? []) as unknown as TeamWithMembers[]).find((t) =>
    t.members.some((m) => m.user_id === user.id || m.email.toLowerCase() === myEmail),
  );

  const joinLink = myTeam ? `${env.siteUrl()}${base}/team?code=${encodeURIComponent(myTeam.join_code)}` : "";

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <BackLink href={base} label="Back to schedule" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Lab team</p>
        <h1 className="text-3xl font-extrabold">My team</h1>
        <p className="muted text-sm">
          {project.teams_mode === "required"
            ? `Everyone in this lab belongs to a team (up to ${project.teams_max_size} members). Booking limits apply to the whole team, and every teammate sees the booking and gets reminders.`
            : `Teams are optional in this lab (up to ${project.teams_max_size} members). When you're in a team, bookings are shared automatically across all teammates.`}
        </p>
      </header>

      <Flash ok={sp.ok} error={sp.error} />

      {myTeam ? (
        <section className="card flex flex-col gap-5" aria-labelledby="my-team-name">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="my-team-name" className="text-2xl font-extrabold">{myTeam.name}</h2>
                {myTeam.locked ? (
                  <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-semibold text-warn">
                    Locked
                  </span>
                ) : (
                  <span className="rounded-full bg-good-bg px-2.5 py-0.5 text-xs font-semibold text-good">
                    Open to edit
                  </span>
                )}
              </div>
              <p className="muted mt-1 text-xs">
                {myTeam.members.length} of {project.teams_max_size} members
                {myTeam.locked
                  ? " · Team membership is locked. Contact lab staff if someone needs to move."
                  : project.teams_lock_on_book
                    ? " · You can adjust teammates freely until your team makes its first booking."
                    : " · You can add or remove teammates anytime."}
              </p>
            </div>
            <Link href={base} className="btn btn-sm shrink-0">Book a turn →</Link>
          </div>

          {!myTeam.locked && myTeam.members.length < project.teams_max_size && (
            <div className="rounded-xl border border-accent/35 bg-accent-soft/55 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-accent">Invite teammates</p>
              <p className="muted mt-1 text-xs">
                Share this join code (or copy the direct link) so teammates can join in one click:
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <code className="rounded-lg border border-line-strong bg-surface px-3 py-1.5 font-mono text-lg font-extrabold tracking-widest text-fg">
                  {myTeam.join_code}
                </code>
                <CopyCodeButton value={myTeam.join_code} label="Copy code" />
                <CopyCodeButton value={joinLink} label="Copy join link" />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Members</h3>
            <ul className="flex flex-col divide-y divide-line rounded-xl border border-line px-3.5">
              {myTeam.members.map((m) => {
                const isMe = m.user_id === user.id || m.email.toLowerCase() === myEmail;
                const displayName = deriveDisplayName(m.email);
                return (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <div className="min-w-0">
                      <span className="font-semibold text-fg">
                        {displayName || m.email}
                        {isMe && <span className="muted ml-1.5 text-xs font-normal">(you)</span>}
                      </span>
                      {displayName && <span className="muted block break-all text-xs">{m.email}</span>}
                    </div>
                    {!myTeam.locked && (
                      <form action={removeMyTeamMember}>
                        <input type="hidden" name="teamId" value={myTeam.id} />
                        <input type="hidden" name="memberId" value={m.id} />
                        <SubmitButton className="btn-secondary btn-sm" pendingLabel="Removing…">
                          {isMe ? "Leave team" : "Remove"}
                        </SubmitButton>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {!myTeam.locked && myTeam.members.length < project.teams_max_size && (
            <form action={addMyTeamMember} className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-end">
              <input type="hidden" name="teamId" value={myTeam.id} />
              <div className="min-w-0 flex-1">
                <label className="label text-xs" htmlFor="add-member-email">Add a teammate by email</label>
                <input
                  id="add-member-email"
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  placeholder="teammate@university.edu"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
              </div>
              <SubmitButton className="btn-secondary btn-sm shrink-0" pendingLabel="Adding…">Add member</SubmitButton>
            </form>
          )}

          {!myTeam.locked && (
            <details className="border-t border-line pt-3">
              <summary className="muted cursor-pointer text-xs font-semibold select-none hover:text-fg">
                Rename team
              </summary>
              <form action={renameMyTeam} className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-end">
                <input type="hidden" name="teamId" value={myTeam.id} />
                <div className="min-w-0 flex-1">
                  <label className="label text-xs" htmlFor="rename-team">Team name</label>
                  <input
                    id="rename-team"
                    name="name"
                    required
                    maxLength={60}
                    defaultValue={myTeam.name}
                    className="field !min-h-10 !py-1.5 text-sm"
                  />
                </div>
                <SubmitButton className="btn-secondary btn-sm shrink-0" pendingLabel="Saving…">Save name</SubmitButton>
              </form>
            </details>
          )}
        </section>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2">
          <section className="card flex flex-col gap-4" aria-labelledby="join-team-h">
            <div>
              <h2 id="join-team-h" className="text-lg font-bold">Join an existing team</h2>
              <p className="muted mt-0.5 text-xs">
                Ask a teammate who already created your team for their 6-character join code.
              </p>
            </div>
            <form action={joinProjectTeam} className="flex flex-col gap-3">
              <div>
                <label className="label text-xs" htmlFor="team-join-code">Join code</label>
                <input
                  id="team-join-code"
                  name="code"
                  required
                  maxLength={12}
                  defaultValue={prefillCode}
                  placeholder="e.g. A7K3M9"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="field font-mono text-base tracking-widest uppercase"
                />
              </div>
              <SubmitButton className="btn btn-sm w-full" pendingLabel="Joining…">Join team</SubmitButton>
            </form>
          </section>

          <section className="card flex flex-col gap-4" aria-labelledby="create-team-h">
            <div>
              <h2 id="create-team-h" className="text-lg font-bold">Create a new team</h2>
              <p className="muted mt-0.5 text-xs">
                Start your team and optionally add teammates right now (or share the join code afterwards).
              </p>
            </div>
            <form action={createMyTeam} className="flex flex-col gap-3">
              <div>
                <label className="label text-xs" htmlFor="team-name">Team name (optional)</label>
                <input
                  id="team-name"
                  name="name"
                  maxLength={60}
                  placeholder="Leave blank for Team 1, Team 2…"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor="team-members">Teammate emails (optional)</label>
                <textarea
                  id="team-members"
                  name="members"
                  rows={2}
                  maxLength={1000}
                  placeholder="partner1@uni.de, partner2@uni.de"
                  className="field !min-h-[4rem] !py-1.5 text-sm"
                />
              </div>
              <SubmitButton className="btn btn-sm w-full" pendingLabel="Creating…">Create team</SubmitButton>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
