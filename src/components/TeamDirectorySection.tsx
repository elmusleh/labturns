import type { ReactNode } from "react";
import {
  AdminActiveFilters,
  AdminFilterButton,
  AdminViewButton,
  type FilterSearch,
  type FilterSection,
} from "@/components/AdminListControls";
import { Icon } from "@/components/Icon";
import { PageSizeSelect } from "@/components/PageSizeSelect";
import { Pagination } from "@/components/Pagination";
import type { AdminView, PaginatedResult } from "@/lib/admin-prefs";

export type TeamListStatus = "available" | "invite_only" | "full" | "locked";

export type TeamDirectoryMember = {
  id: string;
  email: string;
  displayName: string;
};

export type TeamDirectoryItem = {
  id: string;
  name: string;
  memberCount: number;
  maxSize: number;
  openToJoin: boolean;
  locked: boolean;
  /** Admin-only fields (undefined on student page so zero PII ever leaks). */
  joinCode?: string;
  members?: TeamDirectoryMember[];
  /** Student-only highlight when this is the viewer's own team. */
  isMine?: boolean;
};

export function teamStatusOf(t: Pick<TeamDirectoryItem, "locked" | "openToJoin" | "memberCount" | "maxSize">): TeamListStatus {
  if (t.locked) return "locked";
  if (t.memberCount >= t.maxSize) return "full";
  return t.openToJoin ? "available" : "invite_only";
}

export function buildTeamFilterSections(allTeams: TeamDirectoryItem[]): FilterSection[] {
  const present = new Set(allTeams.map((t) => teamStatusOf(t)));
  return [
    {
      key: "status",
      label: "Status",
      options: [
        { value: "available", label: "Open to join" },
        { value: "invite_only", label: "Invite only" },
        { value: "full", label: "Full" },
        { value: "locked", label: "Locked" },
      ].filter((o) => present.has(o.value as TeamListStatus)),
    },
  ];
}

function statusBadge(t: TeamDirectoryItem): { cls: string; text: string } {
  const st = teamStatusOf(t);
  if (st === "locked") return { cls: "bg-warn-bg text-warn", text: "Locked" };
  if (st === "full") return { cls: "bg-surface-muted text-muted", text: "Full" };
  if (st === "available") {
    const free = Math.max(0, t.maxSize - t.memberCount);
    return { cls: "bg-good-bg text-good", text: `${free} ${free === 1 ? "spot" : "spots"} open` };
  }
  return { cls: "bg-surface-muted text-muted", text: "Invite only" };
}

/**
 * Single-source-of-truth "All teams" list component shared by both Student (`/[project]/team`)
 * and Admin (`/[project]/admin/teams`), matching the exact visual grammar of All hardware,
 * All sessions, and All bookings (Filter modal, Cards/Compact View switcher, removable active
 * filter chips, and bottom Pagination + PageSizeSelect).
 */
export function TeamDirectorySection({
  allCount,
  summaryText,
  paged,
  view,
  filterSections,
  activeFilters,
  search,
  hrefFor,
  showPerPage,
  perPage,
  emptyTitle,
  emptyHint,
  renderActions,
}: {
  allCount: number;
  summaryText?: string;
  paged: PaginatedResult<TeamDirectoryItem>;
  view: AdminView;
  filterSections: FilterSection[];
  activeFilters: Record<string, string[]>;
  search?: FilterSearch;
  hrefFor: (page: number) => string;
  showPerPage: boolean;
  perPage: number;
  emptyTitle: string;
  emptyHint: ReactNode;
  renderActions?: (team: TeamDirectoryItem) => ReactNode;
}) {
  const isCompact = view === "compact";

  return (
    <section className="flex flex-col gap-3" aria-labelledby="all-teams">
      {/* Same heading bar as All hardware & All sessions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="all-teams" className="scroll-mt-36 text-xl font-semibold sm:scroll-mt-28">All teams</h2>
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
            {paged.totalItems}
          </span>
        </div>
        {summaryText && <p className="muted text-xs tabular-nums">{summaryText}</p>}
      </div>

      {/* Same toolbar row as Sessions & Hardware: Filter and View on the right */}
      {allCount > 0 && (
        <div className="no-print flex flex-wrap items-center justify-end gap-2">
          <AdminFilterButton
              title="Filter teams"
              sections={filterSections}
              active={activeFilters}
              search={search}
              anchor="all-teams"
            />
            <AdminViewButton
              title="Teams view"
              prefKey="teamsView"
              value={view}
            options={[
              { value: "cards", label: "Cards", hint: "Full details for each team." },
              { value: "compact", label: "Compact list", hint: "One line per team, to scan many groups at once." },
            ]}
          />
        </div>
      )}

      <AdminActiveFilters
        sections={filterSections}
        active={activeFilters}
        search={search}
        shown={paged.totalItems}
        total={allCount}
        noun={["team", "teams"]}
        anchor="all-teams"
      />

      {allCount === 0 ? (
        <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent">
            <Icon name="user" className="h-5 w-5" />
          </span>
          <div className="max-w-md">
            <p className="font-semibold">{emptyTitle}</p>
            <p className="muted mt-1 text-sm">{emptyHint}</p>
          </div>
        </div>
      ) : paged.items.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 px-6 py-10 text-center">
          <p className="font-semibold">No teams match these filters</p>
          <p className="muted text-sm">Remove a filter above, or use Clear all.</p>
        </div>
      ) : (
        <>
          <ul className={isCompact ? "card flex flex-col divide-y divide-line !p-0" : "flex flex-col gap-3"}>
            {paged.items.map((t) => {
              const badge = statusBadge(t);
              const isOverride = t.memberCount > t.maxSize;
              const actions = renderActions?.(t);

              if (isCompact) {
                return (
                  <li
                    key={t.id}
                    className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 ${
                      t.isMine ? "bg-accent-soft/45" : ""
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-fg">{t.name}</span>
                      {t.isMine && (
                        <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-bold text-accent-fg">
                          Your team
                        </span>
                      )}
                      {t.joinCode && (
                        <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-muted">
                          {t.joinCode}
                        </code>
                      )}
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                          isOverride ? "bg-warn-bg text-warn" : "bg-surface-muted text-fg"
                        }`}
                      >
                        {t.memberCount}/{t.maxSize}
                        {isOverride ? " · override" : ""}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge.cls}`}>
                        {badge.text}
                      </span>
                      {t.members && t.members.length > 0 && (
                        <span className="muted truncate text-xs">
                          · {t.members.slice(0, 3).map((m) => m.displayName || m.email).join(", ")}
                          {t.members.length > 3 ? ` +${t.members.length - 3}` : ""}
                        </span>
                      )}
                    </div>
                    {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
                  </li>
                );
              }

              return (
                <li
                  key={t.id}
                  className={`card flex flex-col gap-3 ${t.isMine ? "border-accent/50 bg-accent-soft/35" : ""}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-fg">{t.name}</span>
                        {t.isMine && (
                          <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-accent-fg">
                            Your team
                          </span>
                        )}
                        {t.joinCode && (
                          <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs font-semibold text-muted">
                            {t.joinCode}
                          </code>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                            isOverride ? "bg-warn-bg text-warn" : "bg-surface-muted text-fg"
                          }`}
                        >
                          {t.memberCount}/{t.maxSize} {t.memberCount === 1 ? "member" : "members"}
                          {isOverride ? " · override" : ""}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge.cls}`}>
                          {badge.text}
                        </span>
                      </div>
                      {!t.members && (
                        <p className="muted text-xs">
                          {teamStatusOf(t) === "available"
                            ? "Open for classmates without a team to join directly."
                            : teamStatusOf(t) === "invite_only"
                              ? "Join with the 6-character code from a member of this team."
                              : teamStatusOf(t) === "locked"
                                ? "Locked — membership can only be changed by lab staff."
                                : "Team has reached its standard member limit."}
                        </p>
                      )}
                    </div>
                    {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
                  </div>

                  {t.members && (
                    <div className="border-t border-line/70 pt-2.5">
                      {t.members.length > 0 ? (
                        <ul className="grid gap-1.5 text-xs sm:grid-cols-2">
                          {t.members.map((m) => (
                            <li key={m.id} className="flex min-w-0 flex-col rounded-lg bg-surface-muted/40 px-2.5 py-1.5">
                              <span className="truncate font-semibold text-fg">{m.displayName || m.email}</span>
                              {m.displayName && <span className="muted truncate text-[11px]">{m.email}</span>}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted text-xs">No members yet — click Edit to add.</p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <Pagination
            page={paged.page}
            totalPages={paged.totalPages}
            totalItems={paged.totalItems}
            pageSize={paged.pageSize}
            hrefFor={hrefFor}
            label="Teams pagination"
            perPageControl={showPerPage ? <PageSizeSelect value={perPage} prefKey="teamsPerPage" id="teams-per-page" /> : undefined}
          />
        </>
      )}
    </section>
  );
}
