import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import QRCode from "qrcode";
import { BackLink } from "@/components/BackLink";
import { ConfirmForm } from "@/components/ConfirmForm";
import { CreateTeamForm } from "@/components/CreateTeamForm";
import { DomainMismatchBanner } from "@/components/DomainMismatchBanner";
import { Flash } from "@/components/Flash";
import { InviteRequiredBanner, PrivateLabCard } from "@/components/LabAccessNotice";
import { PageHeader } from "@/components/PageHeader";
import { QrModal } from "@/components/QrModal";
import { SubmitButton } from "@/components/SubmitButton";
import {
  buildTeamFilterSections,
  TeamDirectorySection,
  teamStatusOf,
  type TeamDirectoryItem,
} from "@/components/TeamDirectorySection";
import {
  ADMIN_PREFS_COOKIE,
  adminView,
  DEFAULT_ADMIN_PAGE_SIZE,
  paginateSlice,
  parseAdminPrefs,
  parseMultiParam,
  parsePageSize,
  shouldShowPageSize,
} from "@/lib/admin-prefs";
import { requireUser } from "@/lib/auth";
import { projectShortName } from "@/lib/brand";
import { deriveDisplayName } from "@/lib/display-name";
import { isAllowedForProject } from "@/lib/domain";
import { env } from "@/lib/env";
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";
import { getLabAccess } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  addMyTeamMember,
  createMyTeam,
  joinOpenProjectTeam,
  joinProjectTeam,
  removeMyTeamMember,
  toggleMyTeamOpen,
} from "./actions";

export const metadata: Metadata = { title: "My team" };

type TeamWithMembers = {
  id: string;
  name: string;
  join_code: string;
  locked: boolean;
  open_to_join: boolean;
  members: { id: string; email: string; user_id: string | null }[];
};

type PublicTeamRow = {
  team_id: string;
  team_name: string;
  member_count: number;
  max_size: number;
  open_to_join: boolean;
  locked: boolean;
};

/**
 * Student-facing Lab Team page (`/[project]/team`):
 * - When in a team: focused "My team" card (Share link / QR, membership access, members, add by email).
 * - When not in a team: side-by-side "Join by code" + "Create a new team", plus the shared
 *   TeamDirectorySection below (privacy-safe — team names, counts, and statuses only).
 */
export default async function MyTeamPage({ searchParams }: PageProps<"/[project]/team">) {
  const [user, sp, cookieStore, ctx, supabase] = await Promise.all([
    requireUser(),
    searchParams,
    cookies(),
    requireRouteContext(),
    createClient(),
  ]);
  const project = ctx.effective;
  const base = projectHref(ctx.slug);

  const prefs = parseAdminPrefs(cookieStore.get(ADMIN_PREFS_COOKIE)?.value);
  const perPage = parsePageSize(sp.perPage, prefs.teamsPerPage ?? DEFAULT_ADMIN_PAGE_SIZE);
  const view = adminView(prefs, "teamsView");

  const prefillCode = typeof sp.code === "string" ? sp.code.trim().toUpperCase().slice(0, 12) : "";
  const statusFilter = parseMultiParam(sp.status, ["available", "invite_only", "full", "locked"]);
  const rawQuery = typeof sp.q === "string" ? sp.q.trim() : "";
  const query = rawQuery.toLowerCase();
  const myEmail = user.email.toLowerCase();

  const inviteOnly = project.access_mode === "invite_only";
  const access = inviteOnly ? await getLabAccess(ctx.project.id, ctx.courseId) : null;
  const invitedOk = !inviteOnly || Boolean(access && (access.staff || access.invited));
  if (inviteOnly && project.private_schedule && !invitedOk) {
    return <PrivateLabCard courseName={project.course_name} email={user.email} returnTo={`${base}/team`} />;
  }
  const domainAllowed = invitedOk && (project.access_mode !== "domains" || isAllowedForProject(user.email, project.allowed_domains, user.isAdmin));
  const labPaused = project.status !== "open" && !user.isAdmin;
  const canEditTeams = invitedOk && domainAllowed && !labPaused;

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

  // Look up the caller's own team directly via project_team_members (scoped by course when in a multi-course lab).
  let myTeamQuery = supabase
    .from("project_team_members")
    .select("team_id, team:project_teams!inner(id, name, join_code, locked, open_to_join, project_id, course_id, members:project_team_members(id, email, user_id))")
    .eq("team.project_id", ctx.project.id)
    .eq("email", myEmail);
  myTeamQuery = ctx.courseId ? myTeamQuery.eq("team.course_id", ctx.courseId) : myTeamQuery.is("team.course_id", null);
  const { data: myMembership } = await myTeamQuery.maybeSingle();

  const myTeam = (myMembership as unknown as { team: TeamWithMembers | null } | null)?.team ?? undefined;

  // Only fetch the public teams directory (and optional invite preview for ?code=...) when not in a team yet.
  const [{ data: allPublicTeamsData }, invitedTeamRow] = myTeam
    ? [{ data: [] }, null]
    : await Promise.all([
        supabase.rpc("public_project_teams", {
          p_project_id: ctx.project.id,
          ...(ctx.courseId ? { p_course_id: ctx.courseId } : {}),
        }),
        canEditTeams && prefillCode.length >= 4
          ? (() => {
              let q = createAdminClient()
                .from("project_teams")
                .select("id, name, locked, members:project_team_members(id)")
                .eq("project_id", ctx.project.id)
                .eq("join_code", prefillCode);
              q = ctx.courseId ? q.eq("course_id", ctx.courseId) : q.is("course_id", null);
              return q.maybeSingle().then((r) => r.data);
            })()
          : Promise.resolve(null),
      ]);
  const invitedTeam = invitedTeamRow
    ? {
        id: invitedTeamRow.id,
        name: invitedTeamRow.name,
        locked: invitedTeamRow.locked,
        memberCount: ((invitedTeamRow.members ?? []) as { id: string }[]).length,
      }
    : null;
  const inviteJoinable = Boolean(invitedTeam && !invitedTeam.locked && invitedTeam.memberCount < project.teams_max_size);

  const allTeams: TeamDirectoryItem[] = ((allPublicTeamsData ?? []) as unknown as PublicTeamRow[]).map((t) => ({
    id: t.team_id,
    name: t.team_name,
    memberCount: t.member_count,
    maxSize: t.max_size,
    openToJoin: t.open_to_join,
    locked: t.locked,
    isMine: false,
  }));

  const filterSections = buildTeamFilterSections(allTeams);
  const activeFilters = { status: statusFilter };
  const searchFilter = {
    key: "q",
    label: "Team name",
    placeholder: "e.g. Team 1",
    value: rawQuery,
  };
  const filteredTeams = allTeams
    .filter((t) => statusFilter.length === 0 || statusFilter.includes(teamStatusOf(t)))
    .filter((t) => !query || t.name.toLowerCase().includes(query));
  const paged = paginateSlice(filteredTeams, sp.page, perPage);
  const showPerPage = shouldShowPageSize(filteredTeams.length, perPage);

  const availableCount = allTeams.filter((t) => teamStatusOf(t) === "available").length;

  const teamsHref = (p: number) => {
    const qs = new URLSearchParams();
    if (prefillCode) qs.set("code", prefillCode);
    if (statusFilter.length) qs.set("status", statusFilter.join(","));
    if (rawQuery) qs.set("q", rawQuery);
    if (perPage !== DEFAULT_ADMIN_PAGE_SIZE || sp.perPage) qs.set("perPage", String(perPage));
    if (p > 1) qs.set("page", String(p));
    const q = qs.toString();
    return q ? `${base}/team?${q}#all-teams` : `${base}/team#all-teams`;
  };

  const joinLink = myTeam ? `${env.siteUrl()}${base}/team?code=${encodeURIComponent(myTeam.join_code)}` : "";
  const joinQrSvg =
    myTeam && !myTeam.locked && myTeam.members.length < project.teams_max_size && joinLink
      ? await QRCode.toString(joinLink, { type: "svg", margin: 1 })
      : null;
  const allowedDomains = project.access_mode === "domains" ? project.allowed_domains : [];

  const myTeamStatus = myTeam
    ? teamStatusOf({
        locked: myTeam.locked,
        openToJoin: myTeam.open_to_join,
        memberCount: myTeam.members.length,
        maxSize: project.teams_max_size,
      })
    : null;
  const myTeamBadge =
    myTeamStatus === "locked"
      ? { cls: "bg-warn-bg text-warn", text: "Locked" }
      : myTeamStatus === "full"
        ? { cls: "bg-surface-muted text-muted", text: "Full" }
        : myTeamStatus === "available"
          ? { cls: "bg-good-bg text-good", text: "Open to join" }
          : { cls: "bg-surface-muted text-muted", text: "Invite only" };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-6">
        <BackLink href={base} label="Back to schedule" />
        <PageHeader
          eyebrow="Lab team"
          title="My team"
          description={
            project.teams_mode === "required"
              ? `Everyone in this lab belongs to a team (up to ${project.teams_max_size} members). Booking limits apply to the whole team, and every teammate sees the booking and gets reminders.`
              : `Teams are optional in this lab (up to ${project.teams_max_size} members). When you're in a team, bookings are shared automatically across all teammates.`
          }
          actions={
            <>
              <Link href={`${base}/me`} className="btn-secondary btn-sm">My bookings</Link>
              <Link href={base} className="btn btn-sm">Book a turn</Link>
            </>
          }
        />

        <Flash ok={sp.ok} error={sp.error} />

        {!invitedOk && <InviteRequiredBanner email={user.email} returnTo={`${base}/team`} />}
        {invitedOk && !domainAllowed && (
          <DomainMismatchBanner email={user.email} allowedDomains={project.allowed_domains} returnTo={`${base}/team`} />
        )}
        {labPaused && (
          <div className="card">
            <p className="font-semibold">This lab is currently paused</p>
            <p className="muted mt-1 text-sm">Team changes and new bookings are disabled while the lab is paused.</p>
          </div>
        )}

        {/* Top section: My team OR Join by code + Create a new team */}
        {myTeam ? (
          <section className="card flex flex-col gap-5" aria-labelledby="my-team-name">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="my-team-name" className="text-2xl font-extrabold">{myTeam.name}</h2>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${myTeamBadge.cls}`}>
                    {myTeamBadge.text}
                  </span>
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
            </div>

            {canEditTeams && !myTeam.locked && myTeam.members.length < project.teams_max_size && (
              <div className="flex flex-col gap-3.5 rounded-xl border border-accent/35 bg-accent-soft/55 p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wider text-accent">Invite teammates</p>
                    <p className="muted mt-0.5 text-xs">
                      Share a direct invite link or QR code so teammates can join in one tap, or add them by email below.
                    </p>
                  </div>
                  {joinQrSvg && (
                    <div className="shrink-0">
                      <QrModal
                        svg={joinQrSvg}
                        title={`Join ${myTeam.name}`}
                        subtitle={`Scan or share this link (code ${myTeam.join_code}) so teammates can join in one tap.`}
                        shareUrl={joinLink}
                        shareText={`${projectShortName(project)} lab: Join my team (${myTeam.name}) using this direct link: ${joinLink}`}
                        downloadName={`${myTeam.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-qr.svg`}
                        triggerLabel="Share link / QR"
                        triggerClassName="btn btn-sm"
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-2 border-t border-accent/20 pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-fg">Membership access</p>
                    <p className="muted text-xs">
                      {myTeam.open_to_join
                        ? "Listed as open in All teams (emails stay private) so classmates without a team can click Join."
                        : "Classmates can only join via your invite link or when you add their email below."}
                    </p>
                  </div>
                  <div className="inline-flex shrink-0 rounded-lg border border-line-strong bg-surface-muted p-0.5" role="group" aria-label="Membership access">
                    <form action={toggleMyTeamOpen}>
                      <input type="hidden" name="teamId" value={myTeam.id} />
                      <input type="hidden" name="open" value="no" />
                      <button
                        type="submit"
                        disabled={!myTeam.open_to_join}
                        aria-pressed={!myTeam.open_to_join}
                        className={`min-h-10 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors sm:min-h-8 ${
                          !myTeam.open_to_join
                            ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]"
                            : "border-transparent muted cursor-pointer hover:text-fg"
                        }`}
                      >
                        Invite only
                      </button>
                    </form>
                    <form action={toggleMyTeamOpen}>
                      <input type="hidden" name="teamId" value={myTeam.id} />
                      <input type="hidden" name="open" value="yes" />
                      <button
                        type="submit"
                        disabled={myTeam.open_to_join}
                        aria-pressed={myTeam.open_to_join}
                        className={`min-h-10 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors sm:min-h-8 ${
                          myTeam.open_to_join
                            ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]"
                            : "border-transparent muted cursor-pointer hover:text-fg"
                        }`}
                      >
                        Open to join
                      </button>
                    </form>
                  </div>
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
                      {canEditTeams && !myTeam.locked && (
                        <ConfirmForm
                          action={removeMyTeamMember}
                          fields={{ teamId: myTeam.id, memberId: m.id }}
                          trigger={isMe ? "Leave team" : "Remove"}
                          triggerClassName="btn-secondary btn-sm shrink-0"
                          title={isMe ? `Leave ${myTeam.name}?` : `Remove ${displayName || m.email}?`}
                          confirm={isMe ? "Yes, leave team" : "Yes, remove"}
                          pending="Removing…"
                        >
                          <p>
                            {isMe
                              ? myTeam.members.length === 1
                                ? `You are the only member of ${myTeam.name}. Leaving will delete this empty team.`
                                : `You will leave ${myTeam.name}. You can join another team or create a new one afterwards.`
                              : `Remove ${m.email} from ${myTeam.name}? They will need to rejoin with the code or be re-added.`}
                          </p>
                        </ConfirmForm>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            {canEditTeams && !myTeam.locked && myTeam.members.length < project.teams_max_size && (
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
                    placeholder={allowedDomains.length > 0 ? `teammate@${allowedDomains[0]}` : "teammate@university.edu"}
                    className="field !min-h-10 !py-1.5 text-sm"
                  />
                </div>
                <SubmitButton className="btn-secondary btn-sm shrink-0" pendingLabel="Adding…">Add member</SubmitButton>
              </form>
            )}
          </section>
        ) : canEditTeams ? (
          inviteJoinable && invitedTeam ? (
            <div className="flex flex-col gap-5">
              <section className="card flex flex-col gap-4 border-2 border-accent/60 bg-accent-soft/45" aria-labelledby="invite-team-h">
                <div>
                  <p className="eyebrow">Team invite</p>
                  <h2 id="invite-team-h" className="mt-0.5 text-2xl font-extrabold">
                    You were invited to join {invitedTeam.name}
                  </h2>
                  <p className="muted mt-1 text-sm">
                    {invitedTeam.memberCount} of {project.teams_max_size}{" "}
                    {invitedTeam.memberCount === 1 ? "member" : "members"} · Join this team in one click so you and your teammates share bookings automatically (no need to create a new team).
                  </p>
                </div>
                <form action={joinProjectTeam} className="flex flex-wrap items-center gap-3">
                  <input type="hidden" name="code" value={prefillCode} />
                  <SubmitButton className="btn" pendingLabel="Joining…">
                    Join {invitedTeam.name}
                  </SubmitButton>
                  <Link href={`${base}/team`} className="btn-secondary btn-sm">
                    Not my team
                  </Link>
                </form>
              </section>

              <details className="rounded-xl border border-line bg-surface-muted/30 px-4 py-3">
                <summary className="cursor-pointer text-sm font-semibold text-fg">
                  Or create your own team / enter a different code
                </summary>
                <div className="mt-4 grid gap-5 sm:grid-cols-2">
                  <section className="card flex flex-col gap-4" aria-labelledby="join-team-h">
                    <div>
                      <h2 id="join-team-h" className="text-lg font-bold">Join by code</h2>
                      <p className="muted mt-0.5 text-xs">
                        Enter a 6-character code from another teammate.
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
                        Your team is numbered automatically (Team 1, Team 2…). Add teammates now or share the invite link afterwards.
                      </p>
                    </div>
                    <CreateTeamForm
                      action={createMyTeam}
                      myEmail={user.email}
                      maxSize={project.teams_max_size}
                      allowedDomains={allowedDomains}
                    />
                  </section>
                </div>
              </details>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {prefillCode && (
                <p className="rounded-lg border border-warn-border bg-warn-bg px-4 py-3 text-sm text-warn">
                  {invitedTeam?.locked
                    ? `${invitedTeam.name} is already locked because it has an active booking. Contact lab staff if you need to be added.`
                    : invitedTeam && invitedTeam.memberCount >= project.teams_max_size
                      ? `${invitedTeam.name} is already full (${invitedTeam.memberCount}/${project.teams_max_size} members). Ask your group or join another team below.`
                      : "That team invite link is no longer valid — the team may have been deleted. You can enter a new code or create a team below."}
                </p>
              )}
              <div className="grid gap-5 sm:grid-cols-2">
                <section className="card flex flex-col gap-4" aria-labelledby="join-team-h">
                  <div>
                    <h2 id="join-team-h" className="text-lg font-bold">Join by code</h2>
                    <p className="muted mt-0.5 text-xs">
                      Already have partners? Enter the 6-character code from the teammate who created your team.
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
                        defaultValue={invitedTeam ? "" : prefillCode}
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
                      Your team is numbered automatically (Team 1, Team 2…). Add teammates now or share the invite link afterwards.
                    </p>
                  </div>
                  <CreateTeamForm
                    action={createMyTeam}
                    myEmail={user.email}
                    maxSize={project.teams_max_size}
                    allowedDomains={allowedDomains}
                  />
                </section>
              </div>
            </div>
          )
        ) : null}
      </div>

      {/* Bottom section: All teams directory — shown only while the student doesn't belong to a team yet */}
      {!myTeam && (
        <TeamDirectorySection
          allCount={allTeams.length}
          summaryText={
            allTeams.length > 0
              ? `${availableCount} open to join · member emails stay private`
              : undefined
          }
          paged={paged}
          view={view}
          filterSections={filterSections}
          activeFilters={activeFilters}
          search={searchFilter}
          hrefFor={teamsHref}
          showPerPage={showPerPage}
          perPage={perPage}
          emptyTitle="No teams created yet"
          emptyHint="Be the first to create a team above — your classmates can join using your invite link or directly if you mark it open."
          renderActions={(t) =>
            canEditTeams && teamStatusOf(t) === "available" ? (
              <form action={joinOpenProjectTeam}>
                <input type="hidden" name="teamId" value={t.id} />
                <SubmitButton className="btn btn-sm" pendingLabel="Joining…">Join</SubmitButton>
              </form>
            ) : null
          }
        />
      )}
    </div>
  );
}
