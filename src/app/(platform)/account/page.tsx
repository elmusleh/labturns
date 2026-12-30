import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { Flash } from "@/components/Flash";
import { Pagination } from "@/components/Pagination";
import { ShareLabButton } from "@/components/ShareLabButton";
import { TypedConfirmDialog } from "@/components/TypedConfirmDialog";
import { accountDeletionBlockers } from "@/lib/account";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { projectHref } from "@/lib/paths";
import { listProjects, type ProjectListItem } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteMyPlatformAccount, forgetJoinedLab } from "../actions";

export const metadata: Metadata = { title: "My account" };

const PAGE_SIZE = 6;

function parsePage(raw: string | string[] | undefined, totalPages: number): number {
  const n = Number(typeof raw === "string" ? raw : "1");
  return Number.isInteger(n) && n >= 1 ? Math.min(n, totalPages) : 1;
}

function LabRow({
  p,
  manages,
  bookings,
  siteUrl,
  canRemove = false,
}: {
  p: ProjectListItem;
  manages: boolean;
  bookings: number;
  siteUrl: string;
  canRemove?: boolean;
}) {
  return (
    <li className="flex flex-col gap-2.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0 flex-1">
        <Link
          href={projectHref(p.project_slug)}
          className="block font-semibold leading-snug text-fg no-underline hover:text-accent"
        >
          {p.course_name}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="muted text-xs">
            <span className="font-mono">{p.project_slug}</span>
            {p.term_label ? ` · ${p.term_label}` : ""} ·{" "}
            {p.status === "open" ? "Live" : p.status === "closed" ? "Paused" : p.status === "draft" ? "Draft" : "Archived"}
          </p>
          {bookings > 0 && (
            <span className="rounded-full bg-good-bg px-2 py-0.5 text-[11px] font-semibold text-good">
              {bookings} {bookings === 1 ? "booking" : "bookings"}
            </span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Link href={projectHref(p.project_slug)} className="btn-secondary btn-sm">Open</Link>
        {bookings > 0 && (
          <Link href={projectHref(p.project_slug, "/me")} className="btn-secondary btn-sm">My bookings</Link>
        )}
        {manages && (
          <Link href={projectHref(p.project_slug, "/admin")} className="btn-secondary btn-sm">Admin</Link>
        )}
        <ShareLabButton
          slug={p.project_slug}
          name={p.course_name}
          term={p.term_label}
          status={p.status}
          siteUrl={siteUrl}
          variant="icon"
        />
        {canRemove && (
          <form action={forgetJoinedLab}>
            <input type="hidden" name="projectId" value={p.id} />
            <button
              type="submit"
              className="btn-secondary btn-sm"
              title="Remove this lab from your list"
            >
              Remove
            </button>
          </form>
        )}
      </div>
    </li>
  );
}

/** Platform-level account page: your email, labs (grouped Administering / Joined with pagination), and delete account. */
export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const user = await requireUser();
  const sp = await searchParams;
  const admin = createAdminClient();
  const email = user.email.toLowerCase();
  const siteUrl = env.siteUrl();

  const [projects, { data: staffRows }, { data: memberRows }, { data: bookingRows }, { data: teammateRows }, { data: teamRows }, blockers] = await Promise.all([
    listProjects(),
    admin.from("project_staff").select("project_id, course_id").eq("email", email),
    admin.from("project_members").select("project_id, course_id").eq("user_id", user.id),
    admin.from("bookings").select("id, project_id, course_id").eq("user_id", user.id).eq("status", "active"),
    admin.from("booking_members").select("booking_id, bookings!inner(project_id, course_id, status)").eq("email", email).eq("bookings.status", "active"),
    admin.from("project_team_members").select("project_teams!inner(project_id, course_id)").eq("email", email),
    accountDeletionBlockers(user.email, user.isPlatformAdmin),
  ]);

  const staffProjectOf = new Set((staffRows ?? []).filter((r) => !r.course_id).map((r) => r.project_id));
  const staffCourseOf = new Set((staffRows ?? []).map((r) => r.course_id).filter((id): id is string => Boolean(id)));
  const memberProjectOf = new Set((memberRows ?? []).filter((r) => !r.course_id).map((r) => r.project_id));
  const memberCourseOf = new Set((memberRows ?? []).map((r) => r.course_id).filter((id): id is string => Boolean(id)));
  for (const t of (teamRows ?? []) as unknown as { project_teams: { project_id: string; course_id: string | null } | null }[]) {
    if (t.project_teams?.course_id) memberCourseOf.add(t.project_teams.course_id);
    else if (t.project_teams?.project_id) memberProjectOf.add(t.project_teams.project_id);
  }
  const seenBookings = new Set<string>();
  const bookingCountByKey = new Map<string, number>();
  const keyFor = (projectId: string, courseId: string | null | undefined) => courseId ?? projectId;
  for (const b of bookingRows ?? []) {
    seenBookings.add(b.id);
    const k = keyFor(b.project_id, b.course_id);
    bookingCountByKey.set(k, (bookingCountByKey.get(k) ?? 0) + 1);
  }
  for (const tm of (teammateRows ?? []) as unknown as { booking_id: string; bookings: { project_id: string; course_id: string | null } | null }[]) {
    if (!tm.bookings?.project_id || seenBookings.has(tm.booking_id)) continue;
    seenBookings.add(tm.booking_id);
    const k = keyFor(tm.bookings.project_id, tm.bookings.course_id);
    bookingCountByKey.set(k, (bookingCountByKey.get(k) ?? 0) + 1);
  }

  const isDirectStaff = (p: ProjectListItem) =>
    staffProjectOf.has(p.id) || Boolean(p.course_id && staffCourseOf.has(p.course_id));
  const isMemberItem = (p: ProjectListItem) =>
    p.course_id ? memberCourseOf.has(p.course_id) : memberProjectOf.has(p.id);
  const bookingsForItem = (p: ProjectListItem) => bookingCountByKey.get(keyFor(p.id, p.course_id)) ?? 0;

  const activeProjects = projects.filter((p) => p.status !== "archived");

  // Only show labs/courses where the user is explicitly listed in project_staff under "Administering".
  const adminLabs = activeProjects
    .filter((p) => isDirectStaff(p))
    .sort((a, b) => a.course_name.localeCompare(b.course_name));

  const joinedLabs = activeProjects
    .filter((p) => !isDirectStaff(p) && p.status !== "draft" && (isMemberItem(p) || bookingsForItem(p) > 0))
    .sort((a, b) => a.course_name.localeCompare(b.course_name));

  const adminTotalPages = Math.max(1, Math.ceil(adminLabs.length / PAGE_SIZE));
  const joinedTotalPages = Math.max(1, Math.ceil(joinedLabs.length / PAGE_SIZE));
  const apage = parsePage(sp.apage, adminTotalPages);
  const jpage = parsePage(sp.jpage, joinedTotalPages);

  const pagedAdminLabs = adminLabs.slice((apage - 1) * PAGE_SIZE, apage * PAGE_SIZE);
  const pagedJoinedLabs = joinedLabs.slice((jpage - 1) * PAGE_SIZE, jpage * PAGE_SIZE);

  const accountHref = (nextA: number, nextJ: number, hash: string) => {
    const q = new URLSearchParams();
    if (nextA > 1) q.set("apage", String(nextA));
    if (nextJ > 1) q.set("jpage", String(nextJ));
    const qs = q.toString();
    return `/account${qs ? `?${qs}` : ""}${hash}`;
  };

  const totalActiveBookings = [...bookingCountByKey.values()].reduce((a, b) => a + b, 0);
  const labsWithActiveBookings = activeProjects
    .filter((p) => bookingsForItem(p) > 0)
    .map((p) => ({
      id: p.course_id ?? p.id,
      name: p.course_name,
      slug: p.project_slug,
      count: bookingsForItem(p),
    }));
  const blockedFromDelete = blockers.soleAdminLabs.length > 0 || blockers.solePlatformAdmin;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <BackLink href="/" label="Back to Labs" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Account</p>
        <h1 className="text-3xl font-extrabold">Account &amp; settings</h1>
        <p className="muted text-sm">Signed in as <b className="text-fg">{user.email}</b></p>
      </header>
      <Flash ok={sp.ok} error={sp.error} />

      <section className="card flex flex-col gap-5" aria-labelledby="account-labs">
        <div>
          <h2 id="account-labs" className="text-xl font-semibold">Your labs</h2>
          <p className="muted text-sm">
            Every lab you administer, joined, or have active bookings in.
          </p>
        </div>

        {adminLabs.length === 0 && joinedLabs.length === 0 ? (
          <p className="muted text-sm">You haven&apos;t joined or created any labs yet.</p>
        ) : (
          <div className="flex flex-col gap-5">
            {adminLabs.length > 0 && (
              <div id="admin-labs" className="flex flex-col gap-2">
                <h3 className="muted text-xs font-semibold uppercase tracking-wider">
                  Administering ({adminLabs.length})
                </h3>
                <ul className="flex flex-col divide-y divide-line">
                  {pagedAdminLabs.map((p) => (
                    <LabRow
                      key={p.course_id ?? p.id}
                      p={p}
                      manages
                      bookings={bookingsForItem(p)}
                      siteUrl={siteUrl}
                    />
                  ))}
                </ul>
                <Pagination
                  page={apage}
                  totalPages={adminTotalPages}
                  hrefFor={(p) => accountHref(p, jpage, "#admin-labs")}
                  label="Administered labs pages"
                />
              </div>
            )}

            {joinedLabs.length > 0 && (
              <div id="joined-labs" className={`${adminLabs.length > 0 ? "border-t border-line pt-4" : ""} flex flex-col gap-2`}>
                <h3 className="muted text-xs font-semibold uppercase tracking-wider">
                  Joined ({joinedLabs.length})
                </h3>
                <ul className="flex flex-col divide-y divide-line">
                  {pagedJoinedLabs.map((p) => {
                    const bCount = bookingsForItem(p);
                    return (
                      <LabRow
                        key={p.course_id ?? p.id}
                        p={p}
                        manages={false}
                        bookings={bCount}
                        siteUrl={siteUrl}
                        canRemove={bCount === 0}
                      />
                    );
                  })}
                </ul>
                <Pagination
                  page={jpage}
                  totalPages={joinedTotalPages}
                  hrefFor={(p) => accountHref(apage, p, "#joined-labs")}
                  label="Joined labs pages"
                />
              </div>
            )}
          </div>
        )}
      </section>

      <section id="del-account" className="card flex flex-col gap-3 border-bad/40" aria-labelledby="del-account-title">
        <h2 id="del-account-title" className="text-lg font-semibold">Delete my account</h2>
        {blockedFromDelete ? (
          <p className="muted text-sm">
            {blockers.soleAdminLabs.length > 0 ? (
              <>
                You are currently the only admin of{" "}
                {blockers.soleAdminLabs.map((p, idx) => (
                  <span key={p.id}>
                    {idx > 0 ? ", " : ""}
                    <span className="font-mono text-fg">{p.project_slug}</span> (
                    <Link className="link" href={projectHref(p.project_slug, "/admin/staff")}>People &amp; access</Link>
                    {" · "}
                    <Link className="link" href={projectHref(p.project_slug, "/admin/advanced")}>Advanced</Link>)
                  </span>
                ))}
                . To avoid accidentally stranding active bookings, add another admin in <b>People &amp; access</b> or delete the lab in{" "}
                <b>Advanced → Danger zone</b> before deleting your account.
              </>
            ) : (
              "You are currently the only platform admin, so your account cannot be deleted until the site operator adds another platform admin."
            )}
          </p>
        ) : (
          <>
            <p className="muted text-sm">
              Permanently deletes your account ({user.email})
              {totalActiveBookings > 0
                ? `, cancels your ${totalActiveBookings} active ${totalActiveBookings === 1 ? "booking" : "bookings"} across the labs above,`
                : ","}{" "}
              removes your team memberships and waitlist alerts, and clears your email from any past or pending hardware loans (active loans remain tracked as &ldquo;Deleted account&rdquo; until the hardware is returned). You can sign in again anytime.
            </p>
            <div>
              <TypedConfirmDialog
                action={deleteMyPlatformAccount}
                trigger="Delete my account"
                title="Delete your account?"
                expected={user.email}
                inputLabel="Type your email to confirm"
                confirm="Yes, permanently delete"
              >
                <p>
                  This permanently deletes your account (<b>{user.email}</b>)
                  {totalActiveBookings > 0
                    ? ` and cancels ${totalActiveBookings} active ${totalActiveBookings === 1 ? "booking" : "bookings"}`
                    : ""}.
                </p>
                {labsWithActiveBookings.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5 text-sm">
                    {labsWithActiveBookings.map((l) => (
                      <li key={l.id}>
                        <b>{l.name}</b> (<span className="font-mono text-xs">{l.slug}</span>): {l.count}{" "}
                        {l.count === 1 ? "booking" : "bookings"}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="muted">This cannot be undone.</p>
              </TypedConfirmDialog>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
