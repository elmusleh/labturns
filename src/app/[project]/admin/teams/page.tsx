import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import {
  AdminCreateTeamModal,
  AdminImportTeamsModal,
  AdminTeamSettingsModal,
  EditTeamModal,
  type AdminTeamSummary,
} from "@/components/AdminTeamModals";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { PageHeader } from "@/components/PageHeader";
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
import { requireAdmin } from "@/lib/auth";
import { deriveDisplayName } from "@/lib/display-name";
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";
import { listProjectCourses } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import {
  adminAddTeamMember,
  adminCreateTeam,
  adminDeleteTeam,
  adminImportTeams,
  adminMoveTeamMember,
  adminRemoveTeamMember,
  adminSetAllTeamsLocked,
  adminUpdateTeam,
  saveTeamsSettings,
} from "../actions";

export const metadata: Metadata = { title: "Teams" };

type RawTeamRow = {
  id: string;
  course_id: string | null;
  name: string;
  join_code: string;
  locked: boolean;
  open_to_join: boolean;
  created_at: string;
  members: { id: string; email: string }[];
};

const MODE_LABEL: Record<string, string> = {
  off: "Off",
  optional: "Optional",
  required: "Required before booking",
};

/**
 * Admin Teams management (`/[project]/admin/teams`):
 * Follows the exact same layout as Sessions & Hardware — header modals (Team settings, Import roster, Create team)
 * and the shared TeamDirectorySection (Filter, Cards/Compact View, active filter chips, Pagination + Per-page).
 */
export default async function AdminTeamsPage({ searchParams }: PageProps<"/[project]/admin/teams">) {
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
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const rawCourseParam = typeof sp.course === "string" ? sp.course.trim().toLowerCase() : "";
  const activeCourseFilter = courses.find((c) => c.slug === rawCourseParam) ?? null;

  const prefs = parseAdminPrefs(cookieStore.get(ADMIN_PREFS_COOKIE)?.value);
  const perPage = parsePageSize(sp.perPage, prefs.teamsPerPage ?? DEFAULT_ADMIN_PAGE_SIZE);
  const view = adminView(prefs, "teamsView");

  const statusFilter = parseMultiParam(sp.status, ["available", "invite_only", "full", "locked"]);
  const rawQuery = typeof sp.q === "string" ? sp.q.trim() : "";
  const query = rawQuery.toLowerCase();

  const nowIso = new Date().toISOString();
  const [{ data: teamRows }, { data: upcomingTeamBookings }] = await Promise.all([
    supabase
      .from("project_teams")
      .select("id, course_id, name, join_code, locked, open_to_join, created_at, members:project_team_members(id, email)")
      .eq("project_id", project.id)
      .order("created_at"),
    supabase
      .from("bookings")
      .select("team_id, turns!inner(ends_at)")
      .eq("project_id", project.id)
      .eq("status", "active")
      .not("team_id", "is", null)
      .gt("turns.ends_at", nowIso),
  ]);

  const bookedTeamIds = new Set(
    (upcomingTeamBookings ?? [])
      .map((r) => r.team_id)
      .filter((id): id is string => Boolean(id)),
  );

  const maxSize = project.teams_max_size;
  const rawTeams = ((teamRows ?? []) as unknown as RawTeamRow[]).filter(
    (t) => !activeCourseFilter || t.course_id === activeCourseFilter.id,
  );
  const allTeams: TeamDirectoryItem[] = rawTeams.map((t) => {
    const c = t.course_id ? courseById.get(t.course_id) : null;
    return {
      id: t.id,
      name: c ? `${t.name} · ${c.code || c.name}` : t.name,
      joinCode: t.join_code,
      locked: t.locked,
      openToJoin: t.open_to_join,
      memberCount: t.members.length,
      maxSize,
      members: t.members.map((m) => ({
        id: m.id,
        email: m.email,
        displayName: deriveDisplayName(m.email),
      })),
    };
  });

  const maxExistingNum = allTeams.reduce((max, t) => {
    const m = t.name.match(/^Team (\d+)$/);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  const nextTeamNumber = maxExistingNum + 1;

  const filterSections = buildTeamFilterSections(allTeams);
  const activeFilters = { status: statusFilter };
  const searchFilter = {
    key: "q",
    label: "Team, student name, or email",
    placeholder: "e.g. Team 1, Priya, or j.doe",
    value: rawQuery,
  };

  const filteredTeams = allTeams
    .filter((t) => statusFilter.length === 0 || statusFilter.includes(teamStatusOf(t)))
    .filter((t) => {
      if (!query) return true;
      return (
        t.name.toLowerCase().includes(query) ||
        (t.joinCode ?? "").toLowerCase().includes(query) ||
        (t.members ?? []).some(
          (m) => m.email.toLowerCase().includes(query) || m.displayName.toLowerCase().includes(query),
        )
      );
    });

  const paged = paginateSlice(filteredTeams, sp.page, perPage);
  const showPerPage = shouldShowPageSize(filteredTeams.length, perPage);

  const totalMembers = allTeams.reduce((sum, t) => sum + t.memberCount, 0);
  const lockedCount = allTeams.filter((t) => t.locked).length;
  const unbookedTeamsCount = allTeams.filter((t) => !bookedTeamIds.has(t.id)).length;

  const teamsHref = (p: number) => {
    const qs = new URLSearchParams();
    if (statusFilter.length) qs.set("status", statusFilter.join(","));
    if (rawQuery) qs.set("q", rawQuery);
    if (perPage !== DEFAULT_ADMIN_PAGE_SIZE || sp.perPage) qs.set("perPage", String(perPage));
    if (p > 1) qs.set("page", String(p));
    const q = qs.toString();
    return q ? `${base}/admin/teams?${q}#all-teams` : `${base}/admin/teams#all-teams`;
  };

  const teamSummaryMap = new Map<string, AdminTeamSummary>(
    allTeams.map((t) => [
      t.id,
      {
        id: t.id,
        name: t.name,
        joinCode: t.joinCode ?? "",
        locked: t.locked,
        openToJoin: t.openToJoin,
        members: t.members ?? [],
      },
    ]),
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Teams"
        description={
          <>
            <p>
              Enforce fixed student teams so booking caps apply across the whole team. Students self-register on{" "}
              <Link className="link" href={`${base}/team`}>My team</Link> while unlocked; staff can force-add extra members, move students, or lock teams anytime.
            </p>
            <p className="mt-2 text-xs">
              <span className="font-semibold text-fg">Active policy:</span>{" "}
              {MODE_LABEL[project.teams_mode] ?? "Off"} · Max {maxSize} per team ·{" "}
              {project.teams_lock_on_book ? "Auto-locks on first booking" : "Manual lock only"}
            </p>
          </>
        }
        actions={
          <>
            <AdminImportTeamsModal action={adminImportTeams} nextTeamNumber={nextTeamNumber} />
            {me.isLabAdmin && (
              <AdminTeamSettingsModal
                mode={project.teams_mode}
                maxSize={maxSize}
                lockOnBook={project.teams_lock_on_book}
                totalTeams={allTeams.length}
                lockedCount={lockedCount}
                saveAction={saveTeamsSettings}
                setAllLockedAction={adminSetAllTeamsLocked}
              />
            )}
            <AdminCreateTeamModal action={adminCreateTeam} nextTeamNumber={nextTeamNumber} maxSize={maxSize} />
          </>
        }
      />

      <Flash ok={sp.ok} error={sp.error} />

      {courses.length > 0 && me.isLabAdmin && (
        <div className="flex flex-wrap items-center gap-2" role="navigation" aria-label="Filter teams by course">
          <Link href={`${base}/admin/teams`} className={!activeCourseFilter ? "btn btn-sm" : "btn-secondary btn-sm"}>
            All courses
          </Link>
          {courses.map((c) => (
            <Link
              key={c.id}
              href={`${base}/admin/teams?course=${c.slug}`}
              className={activeCourseFilter?.id === c.id ? "btn btn-sm" : "btn-secondary btn-sm"}
            >
              {c.code || c.name}
            </Link>
          ))}
        </div>
      )}

      <TeamDirectorySection
        allCount={allTeams.length}
        summaryText={
          allTeams.length > 0
            ? `${totalMembers} ${totalMembers === 1 ? "student" : "students"} · ${lockedCount} locked${
                unbookedTeamsCount > 0 ? ` · ${unbookedTeamsCount} with no upcoming booking` : ""
              }`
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
        emptyHint={
          <>
            Click <b>Create team</b> or <b>Bulk import</b> above, or open <b>Team settings</b> to let students form teams on{" "}
            <Link className="link" href={`${base}/team`}>My team</Link>.
          </>
        }
        renderActions={(t) => {
          const summary = teamSummaryMap.get(t.id);
          if (!summary) return null;
          const otherTeams = allTeams
            .filter((o) => o.id !== t.id)
            .map((o) => ({ id: o.id, name: o.name, count: o.memberCount }));

          return (
            <EditTeamModal
              team={summary}
              otherTeams={otherTeams}
              maxSize={maxSize}
              updateAction={adminUpdateTeam}
              addMemberAction={adminAddTeamMember}
              removeMemberAction={adminRemoveTeamMember}
              moveMemberAction={adminMoveTeamMember}
              dangerAction={
                <Confirm label="Delete team" title={`Delete ${t.name}?`} className="btn-danger btn-sm">
                  <p>
                    Removes <b>{t.name}</b> and its member links. Existing bookings are kept untouched.
                  </p>
                  <form action={adminDeleteTeam}>
                    <input type="hidden" name="teamId" value={t.id} />
                    <button type="submit" className="btn-danger">Delete team</button>
                  </form>
                </Confirm>
              }
            />
          );
        }}
      />
    </div>
  );
}
