import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { Flash } from "@/components/Flash";
import { Pagination } from "@/components/Pagination";
import { ShareLabButton } from "@/components/ShareLabButton";
import { TypedConfirmDialog } from "@/components/TypedConfirmDialog";
import { accountDeletionBlockers } from "@/lib/account";
import { requireUser } from "@/lib/auth";
import { getTodayEmailQuota } from "@/lib/email/quota-server";
import { env } from "@/lib/env";
import { projectHref } from "@/lib/paths";
import { listProjects, type ProjectListItem } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteMyPlatformAccount } from "../actions";

export const metadata: Metadata = { title: "Account & settings" };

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
}: {
  p: ProjectListItem;
  manages: boolean;
  bookings: number;
  siteUrl: string;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="truncate font-semibold">{p.course_name}</p>
          {bookings > 0 && (
            <span className="rounded-full bg-good-bg px-2 py-0.5 text-[11px] font-semibold text-good">
              {bookings} {bookings === 1 ? "booking" : "bookings"}
            </span>
          )}
        </div>
        <p className="muted text-xs">
          <span className="font-mono">{p.project_slug}</span>
          {p.term_label ? ` · ${p.term_label}` : ""} ·{" "}
          {p.status === "open" ? "Live" : p.status === "closed" ? "Paused" : p.status === "draft" ? "Draft" : "Archived"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link href={projectHref(p.project_slug)} className="btn-secondary btn-sm">Open</Link>
        {bookings > 0 && (
          <Link href={projectHref(p.project_slug, "/me")} className="btn-secondary btn-sm">My bookings</Link>
        )}
        {manages && (
          <Link href={projectHref(p.project_slug, "/admin/settings")} className="btn-secondary btn-sm">Settings</Link>
        )}
        <ShareLabButton
          slug={p.project_slug}
          name={p.course_name}
          term={p.term_label}
          status={p.status}
          siteUrl={siteUrl}
          variant="icon"
        />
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

  const [projects, { data: staffRows }, { data: memberRows }, { data: bookingRows }, blockers, emailQuota] = await Promise.all([
    listProjects(),
    admin.from("project_staff").select("project_id").eq("email", email),
    admin.from("project_members").select("project_id").eq("user_id", user.id),
    admin.from("bookings").select("project_id").eq("user_id", user.id).eq("status", "active"),
    accountDeletionBlockers(user.email, user.isPlatformAdmin),
    user.isPlatformAdmin ? getTodayEmailQuota() : Promise.resolve(null),
  ]);

  const staffOf = new Set((staffRows ?? []).map((r) => r.project_id));
  const memberOf = new Set((memberRows ?? []).map((r) => r.project_id));
  const bookingCountByProject = new Map<string, number>();
  for (const b of bookingRows ?? []) {
    bookingCountByProject.set(b.project_id, (bookingCountByProject.get(b.project_id) ?? 0) + 1);
  }

  const canManage = (id: string) => user.isPlatformAdmin || staffOf.has(id);
  const activeProjects = projects.filter((p) => p.status !== "archived");

  const adminLabs = activeProjects
    .filter((p) => canManage(p.id))
    .sort((a, b) => a.course_name.localeCompare(b.course_name));

  const joinedLabs = activeProjects
    .filter((p) => !canManage(p.id) && p.status !== "draft" && (memberOf.has(p.id) || bookingCountByProject.has(p.id)))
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

  const totalActiveBookings = [...bookingCountByProject.values()].reduce((a, b) => a + b, 0);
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="account-labs" className="text-xl font-semibold">Your labs</h2>
            <p className="muted text-sm">
              Every lab you administer, joined, or have active bookings in.
            </p>
          </div>
          <Link href="/new" className="btn btn-sm">Create a lab</Link>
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
                      key={p.id}
                      p={p}
                      manages
                      bookings={bookingCountByProject.get(p.id) ?? 0}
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
                  {pagedJoinedLabs.map((p) => (
                    <LabRow
                      key={p.id}
                      p={p}
                      manages={false}
                      bookings={bookingCountByProject.get(p.id) ?? 0}
                      siteUrl={siteUrl}
                    />
                  ))}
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

      {emailQuota && (
        <section id="platform-health" className="card flex flex-col gap-4" aria-labelledby="platform-health-title">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 id="platform-health-title" className="text-xl font-semibold">Platform health &amp; email quota</h2>
              <p className="muted text-sm">
                Visible to platform admins only. Daily window resets at <b>{emailQuota.resetLabel}</b>.
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                emailQuota.state === "exceeded"
                  ? "bg-bad-bg text-bad"
                  : emailQuota.state === "critical" || emailQuota.state === "warn"
                    ? "bg-warn-bg text-warn"
                    : "bg-good-bg text-good"
              }`}
            >
              {emailQuota.limit
                ? `${emailQuota.total} / ${emailQuota.limit} (${emailQuota.percent}%)`
                : `${emailQuota.total} sent today`}
            </span>
          </div>

          {emailQuota.limit && (
            <div className="flex flex-col gap-1.5">
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={Math.min(emailQuota.percent ?? 0, 100)} aria-valuemin={0} aria-valuemax={100}>
                <div
                  className={`h-full rounded-full transition-all ${
                    emailQuota.state === "exceeded"
                      ? "bg-bad"
                      : emailQuota.state === "critical" || emailQuota.state === "warn"
                        ? "bg-warn"
                        : "bg-accent"
                  }`}
                  style={{ width: `${Math.min(emailQuota.percent ?? 0, 100)}%` }}
                />
              </div>
              <p className="muted text-xs">
                {emailQuota.remaining === 0
                  ? "Daily quota reached — upgrade SMTP/Resend or pause optional emails until reset."
                  : `${emailQuota.remaining} emails remaining today before alerts trigger at 80% / 95% / 100%.`}
              </p>
            </div>
          )}

          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div className="rounded-lg bg-surface-muted/60 p-3">
              <dt className="muted text-xs">App notifications</dt>
              <dd className="font-mono text-lg font-bold tabular-nums">{emailQuota.sent}</dd>
            </div>
            <div className="rounded-lg bg-surface-muted/60 p-3">
              <dt className="muted text-xs">Sign-in codes</dt>
              <dd className="font-mono text-lg font-bold tabular-nums">{emailQuota.auth}</dd>
            </div>
            <div className="rounded-lg bg-surface-muted/60 p-3">
              <dt className="muted text-xs">Failed today</dt>
              <dd className={`font-mono text-lg font-bold tabular-nums ${emailQuota.failed > 0 ? "text-bad" : ""}`}>
                {emailQuota.failed}
              </dd>
            </div>
            <div className="rounded-lg bg-surface-muted/60 p-3">
              <dt className="muted text-xs">Daily limit</dt>
              <dd className="font-mono text-lg font-bold tabular-nums">{emailQuota.limit ?? "Unset"}</dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-2 border-t border-line pt-3 text-xs">
            <span className="rounded-full bg-surface-muted px-2.5 py-1 font-medium">
              Sign-up: {env.openSignup() ? "Open (any email)" : "Restricted to active lab domains"}
            </span>
            <span className={`rounded-full px-2.5 py-1 font-medium ${env.turnstileSiteKey() ? "bg-good-bg text-good" : "bg-warn-bg text-warn"}`}>
              Turnstile: {env.turnstileSiteKey() ? "Active" : "Not configured"}
            </span>
            <span className={`rounded-full px-2.5 py-1 font-medium ${env.alertWebhookUrl() ? "bg-good-bg text-good" : "bg-surface-muted text-muted"}`}>
              Webhook alerts: {env.alertWebhookUrl() ? "Configured" : "Not set"}
            </span>
          </div>
        </section>
      )}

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
                    <Link className="link font-mono" href={projectHref(p.project_slug, "/admin/staff")}>{p.project_slug}</Link>
                  </span>
                ))}
                . To avoid accidentally stranding active bookings, add another admin or delete the lab in{" "}
                <b>Admin → Staff → Danger zone</b> before deleting your account.
              </>
            ) : (
              "You are currently the only platform admin, so your account cannot be deleted until another platform admin is added."
            )}
          </p>
        ) : (
          <>
            <p className="muted text-sm">
              Permanently deletes your account ({user.email})
              {totalActiveBookings > 0
                ? `, cancels your ${totalActiveBookings} active ${totalActiveBookings === 1 ? "booking" : "bookings"} across the labs above,`
                : ","}{" "}
              and clears your waitlist alerts. You can sign in again anytime.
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
                <p className="muted">This cannot be undone.</p>
              </TypedConfirmDialog>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
