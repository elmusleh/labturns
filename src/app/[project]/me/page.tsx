import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { CalendarSyncMenu } from "@/components/CalendarSyncMenu";
import { Flash } from "@/components/Flash";
import { Icon } from "@/components/Icon";
import { PrivateLabCard } from "@/components/LabAccessNotice";
import { PageHeader } from "@/components/PageHeader";
import { RequestLoanModal, type RequestableUnit } from "@/components/RequestLoanModal";
import { StaffCancelledBanner } from "@/components/StaffCancelledBanner";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { isAllowedForProject } from "@/lib/domain";
import { env } from "@/lib/env";
import { deletionCountdown, formatRetentionDate } from "@/lib/legal";
import { projectHref } from "@/lib/paths";
import { getLabAccess } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import { berlinDay, formatDay, formatRange, formatShortDay, formatTime, relativeTurn } from "@/lib/time";
import { signCalendarFeedToken } from "@/lib/tokens";
import { leaveWaitlist } from "../book/actions";
import { cancelKitLoanRequest, requestKitLoan } from "./loan-actions";
import { getMyAllBookings, manageHref, type MyBooking } from "../book/data";
import { requireRouteContext } from "@/lib/project";

export const metadata: Metadata = { title: "My bookings" };

/** Request time, read once per render outside the component body. */
function requestTime(): number {
  return new Date().getTime();
}

function BookingCard({ b, nowMs, base, tz }: { b: MyBooking; nowMs: number; base: string; tz?: string | null }) {
  const rel = relativeTurn(b.starts_at, b.ends_at, nowMs, tz);
  return (
    <li className="card flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-4">
        <span className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl bg-accent text-accent-fg">
          <span className="text-[10px] font-semibold uppercase leading-none tracking-wider">Group</span>
          <span className="font-display text-2xl font-extrabold leading-none">{b.letter ?? "?"}</span>
        </span>
        <div>
          <p className="flex flex-wrap items-baseline gap-x-2 font-semibold">
            <span>{formatDay(b.starts_at, tz)} · {formatRange(b.starts_at, b.ends_at, tz)}</span>
            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent">{rel}</span>
          </p>
          <p>{b.hardware} <span className="muted">({b.kit}){b.room ? ` · ${b.room}` : ""}</span></p>
          <p className="muted text-sm">
            {b.isTeammate
              ? "Team booking · booked by teammate"
              : b.bookingMode === "team_unit"
                ? b.teammates.length > 0
                  ? `Team booking · you + ${b.teammates.length} ${b.teammates.length === 1 ? "teammate" : "teammates"}`
                  : "Team booking · add teammates in Manage"
                : b.bookingMode === "solo"
                  ? "1 unit reserved"
                  : b.seats === 1
                    ? "Booked for you"
                    : `Booked for ${b.seats} people`}
          </p>
        </div>
      </div>
      <Link className="btn btn-sm" href={manageHref(base, b)} aria-label={`Manage booking: group ${b.letter ?? ""}, ${formatDay(b.starts_at, tz)}`}>
        Manage
      </Link>
    </li>
  );
}

/** Your bookings: upcoming with actions, waitlist, and past visits. Nothing else is tracked. */
export default async function MePage({ searchParams }: PageProps<"/[project]/me">) {
  const [user, sp, ctx, supabase] = await Promise.all([requireUser(), searchParams, requireRouteContext(), createClient()]);
  const project = ctx.effective;
  const base = projectHref(ctx.slug);
  const inviteOnly = project.access_mode === "invite_only";
  const access = inviteOnly ? await getLabAccess(ctx.project.id, ctx.courseId) : null;
  const invitedOk = !inviteOnly || Boolean(access && (access.staff || access.invited));
  if (inviteOnly && project.private_schedule && !invitedOk) {
    return <PrivateLabCard courseName={project.course_name} email={user.email} returnTo={`${base}/me`} />;
  }
  const domainAllowed = invitedOk && (project.access_mode !== "domains" || isAllowedForProject(user.email, project.allowed_domains, user.isAdmin));
  const canRequestLoan = project.borrowing_enabled && project.status === "open" && invitedOk && domainAllowed;
  const tz = project.timezone;
  const nowMs = requestTime();
  const nowIso = new Date(nowMs).toISOString();
  const myEmailLower = user.email.toLowerCase();
  let waitlistQuery = supabase
    .from("waitlist")
    .select("id, session_id, slot_starts_at, min_seats, lab_group:lab_groups(name), session:sessions(starts_at)")
    .eq("user_id", user.id)
    .eq("project_id", ctx.project.id);
  if (ctx.courseId) waitlistQuery = waitlistQuery.eq("course_id", ctx.courseId);

  let staffCancelQuery = supabase
    .from("bookings")
    .select("id, turns!inner(ends_at)")
    .eq("user_id", user.id)
    .eq("project_id", ctx.project.id)
    .eq("status", "cancelled")
    .in("cancel_reason", ["admin", "kit_unavailable", "session_cancelled"])
    .gt("turns.ends_at", nowIso);
  if (ctx.courseId) staffCancelQuery = staffCancelQuery.eq("course_id", ctx.courseId);

  const [{ upcoming, past }, { data: waitlist }, { data: staffCancelled }, { data: teammateCancelled }, { data: myLoans }, { data: availKits }] = await Promise.all([
    getMyAllBookings(nowMs),
    waitlistQuery,
    staffCancelQuery,
    supabase
      .from("booking_members")
      .select("booking_id, bookings!inner(id, project_id, status, cancel_reason, turns!inner(ends_at))")
      .eq("email", myEmailLower)
      .eq("bookings.project_id", project.id)
      .eq("bookings.status", "cancelled")
      .in("bookings.cancel_reason", ["admin", "kit_unavailable", "session_cancelled"])
      .gt("bookings.turns.ends_at", nowIso),
    project.borrowing_enabled
      ? supabase
          .from("kit_loans")
          .select("id, kind, status, due_at, location, note, created_at, kit:kits(label, note, lab_group:lab_groups(name))")
          .eq("project_id", project.id)
          .in("status", ["requested", "active", "declined"])
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    canRequestLoan
      ? supabase
          .from("kits")
          .select("id, label, note, lab_group:lab_groups(name)")
          .eq("project_id", project.id)
          .eq("available", true)
          .order("label")
      : Promise.resolve({ data: [] }),
  ]);
  const staffCancelledIds = [...new Set([
    ...(staffCancelled ?? []).map((r) => r.id),
    ...(teammateCancelled ?? []).map((r) => r.booking_id),
  ])];

  const requestableUnits: RequestableUnit[] = (availKits ?? []).map((k) => {
    const grp = k.lab_group as unknown as { name?: string } | null;
    return {
      id: k.id,
      label: k.label,
      groupName: grp?.name ?? "Hardware",
      note: k.note ?? null,
    };
  });

  const siteUrl = env.siteUrl().replace(/\/+$/, "");
  const feedToken = signCalendarFeedToken(user.id, project.id, env.appSecret());
  const httpsFeedUrl = `${siteUrl}/api/cal/${feedToken}.ics`;
  const webcalHref = httpsFeedUrl.replace(/^https?:\/\//i, "webcal://");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <BackLink href={base} label="Back to schedule" />
      <PageHeader
        eyebrow="Your bookings"
        title="My bookings"
        description={`Signed in as ${user.email}`}
        actions={
          <>
            {project.teams_mode !== "off" && (
              <Link href={`${base}/team`} className="btn-secondary btn-sm">
                <Icon name="users" className="h-3.5 w-3.5" />
                My team
              </Link>
            )}
            {upcoming.length > 0 && (
              <CalendarSyncMenu
                webcalHref={webcalHref}
                httpsFeedUrl={httpsFeedUrl}
                icsHref={`${base}/me/ics`}
              />
            )}
            {canRequestLoan && requestableUnits.length > 0 && (
              <RequestLoanModal action={requestKitLoan} units={requestableUnits} />
            )}
            <Link className="btn btn-sm" href={base}>Book another time</Link>
          </>
        }
      />
      <Flash ok={sp.ok} error={sp.error} />

      {staffCancelledIds.length > 0 && (
        <StaffCancelledBanner
          ids={staffCancelledIds}
          projectSlug={project.project_slug}
          base={base}
        />
      )}

      <section className="flex flex-col gap-3" aria-labelledby="upcoming">
        <h2 id="upcoming" className="text-xl font-semibold">Upcoming</h2>
        {upcoming.length > 0 && (
          <p className="muted text-xs">
            {!env.sendBookingConfirmations() ? "Bookings listed here are active immediately — no instant confirmation email is sent. " : ""}
            Want a notification right before your session? Use <b>Add to calendar</b> above or{" "}
            <a className="link" href={`${base}/me/ics`}>download .ics</a>{" "}
            to get alerts from your own calendar app.
          </p>
        )}
        {upcoming.length === 0 ? (
          <div className="card flex flex-col items-start gap-3">
            <p>You have no upcoming bookings. Booking is optional: you can always walk in.</p>
            <Link className="btn" href={base}>See free times</Link>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {upcoming.map((b) => (
              <BookingCard key={b.id} b={b} nowMs={nowMs} base={base} tz={tz} />
            ))}
          </ul>
        )}
      </section>

      {project.borrowing_enabled && (myLoans ?? []).length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="my-loans">
          <h2 id="my-loans" className="text-xl font-semibold">Hardware loans &amp; reservations</h2>
          <ul className="flex flex-col gap-2.5">
            {(myLoans ?? []).map((loan) => {
              const kit = loan.kit as unknown as { label?: string; note?: string | null; lab_group?: { name?: string } | null } | null;
              const kindLabel = loan.kind === "take_home" ? "Take home" : "In lab";
              const badgeClass =
                loan.status === "active"
                  ? "bg-accent-soft text-accent"
                  : loan.status === "requested"
                    ? "bg-warn-bg text-warn"
                    : "bg-bad-bg text-bad";
              const statusLabel =
                loan.status === "active"
                  ? loan.kind === "take_home"
                    ? "Borrowed"
                    : "Reserved in lab"
                  : loan.status === "requested"
                    ? "Pending approval"
                    : "Declined";
              return (
                <li key={loan.id} className="card flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-col gap-1 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">
                        {kit?.lab_group?.name ?? "Hardware"} — {kit?.label ?? "Unit"}
                      </span>
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${badgeClass}`}>{statusLabel}</span>
                    </div>
                    <p className="muted text-xs">
                      {kindLabel}
                      {loan.due_at ? ` · until ${formatRetentionDate(loan.due_at)}` : ""}
                      {loan.location ? ` · ${loan.location}` : ""}
                      {loan.note ? ` · ${loan.note}` : ""}
                    </p>
                  </div>
                  {loan.status === "requested" && (
                    <form action={cancelKitLoanRequest}>
                      <input type="hidden" name="loanId" value={loan.id} />
                      <SubmitButton className="btn-secondary btn-sm" pendingLabel="Cancelling…">
                        Cancel request
                      </SubmitButton>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(waitlist ?? []).length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="waiting">
          <h2 id="waiting" className="text-xl font-semibold">Waitlist</h2>
          <p className="muted text-sm">You&apos;ll get an email with a direct booking link as soon as a matching spot opens. First to book gets it.</p>
          <ul className="flex flex-col gap-2">
            {(waitlist ?? []).map((w) => {
              const hw = (w.lab_group as unknown as { name: string } | null)?.name.split(" · ")[0];
              const session = w.session as unknown as { starts_at: string } | null;
              const minSeats = Math.max(1, w.min_seats ?? 1);
              const targetHref =
                w.session_id && w.slot_starts_at
                  ? `${base}/book/time?s=${encodeURIComponent(w.session_id)}&at=${encodeURIComponent(w.slot_starts_at)}`
                  : session
                    ? `${base}#day-${berlinDay(session.starts_at, tz)}`
                    : null;
              return (
                <li key={w.id} className="card flex flex-wrap items-center justify-between gap-3">
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                    <b>{hw ?? "Hardware"}</b>
                    <span>
                      ·{" "}
                      {w.slot_starts_at
                        ? `${formatShortDay(w.slot_starts_at, tz)}, ${formatTime(w.slot_starts_at, tz)}`
                        : session
                          ? `${formatShortDay(session.starts_at, tz)} (any time)`
                          : "New sessions or freed spots"}
                    </span>
                    {minSeats > 1 && (
                      <span className="rounded bg-surface-muted px-1.5 py-0.5 text-xs font-semibold">
                        {minSeats}+ seats
                      </span>
                    )}
                    {targetHref && (
                      <Link className="link text-xs" href={targetHref}>
                        {w.slot_starts_at ? "view slot" : "see the day"}
                      </Link>
                    )}
                  </span>
                  <form action={leaveWaitlist}>
                    <input type="hidden" name="waitlistId" value={w.id} />
                    <input type="hidden" name="return" value={`${base}/me`} />
                    <SubmitButton className="btn-secondary btn-sm" pendingLabel="Removing…">Stop notifying</SubmitButton>
                  </form>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {past.length > 0 && (
        <details className="flex flex-col gap-2">
          <summary className="cursor-pointer text-lg font-semibold">Past visits ({past.length})</summary>
          <ul className="muted mt-2 flex flex-col gap-1 text-sm">
            {[...past].reverse().map((b) => (
              <li key={b.id}>
                {formatShortDay(b.starts_at, tz)} {formatRange(b.starts_at, b.ends_at, tz)} · group {b.letter ?? "?"} · {b.hardware}
              </li>
            ))}
          </ul>
        </details>
      )}

      <section className="card flex flex-col gap-3" aria-labelledby="data-retention">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="data-retention" className="text-lg font-semibold">Data &amp; retention</h2>
          {project.retention_mode === "rolling" ? (
            <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent tabular-nums">
              Rolling cleanup · {project.rolling_retention_days}d
            </span>
          ) : (() => {
            const cd = deletionCountdown(project.delete_after, nowMs, tz);
            return cd ? (
              <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent tabular-nums">
                Auto-delete {cd.label}
              </span>
            ) : null;
          })()}
        </div>
        {project.retention_mode === "rolling" ? (
          <p className="muted text-sm">
            This is an ongoing lab. Past bookings, waitlist entries, and returned/declined hardware loans are deleted automatically{" "}
            <b className="text-fg">{project.rolling_retention_days} {project.rolling_retention_days === 1 ? "day" : "days"}</b>{" "}
            after each session or loan ends (configured by the lab administrator). Active teams and active loans remain until removed or returned.
          </p>
        ) : (
          <p className="muted text-sm">
            All personal data for this lab is scheduled to be deleted automatically after{" "}
            <b className="text-fg">{formatRetentionDate(project.delete_after)}</b> (set by the lab administrator)
            {project.delete_project_after ? (
              <>, and the lab itself is scheduled for removal after <b className="text-fg">{formatRetentionDate(project.delete_project_after)}</b></>
            ) : null}
            .
          </p>
        )}
        <p className="muted text-sm">
          Want to delete your account and all your data earlier? Manage or delete your account in{" "}
          <Link className="link font-semibold" href="/account#del-account">My account →</Link>
        </p>
      </section>
    </div>
  );
}
