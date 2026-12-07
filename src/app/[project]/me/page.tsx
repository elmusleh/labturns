import type { Metadata } from "next";
import Link from "next/link";
import { AddToCalendar } from "@/components/AddToCalendar";
import { BackLink } from "@/components/BackLink";
import { CopyButton } from "@/components/CopyButton";
import { Flash } from "@/components/Flash";
import { StaffCancelledBanner } from "@/components/StaffCancelledBanner";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { projectShortName } from "@/lib/brand";
import { env } from "@/lib/env";
import { googleCalendarUrl, outlookCalendarUrl } from "@/lib/ics";
import { deletionCountdown, formatRetentionDate } from "@/lib/legal";
import { projectHref } from "@/lib/paths";
import { createClient } from "@/lib/supabase/server";
import { berlinDay, formatDay, formatRange, formatShortDay, formatTime, relativeTurn } from "@/lib/time";
import { signCalendarFeedToken } from "@/lib/tokens";
import { leaveWaitlist } from "../book/actions";
import { getMyAllBookings, manageHref, type MyBooking } from "../book/data";
import { requireProject } from "@/lib/project";

export const metadata: Metadata = { title: "My bookings" };

/** Request time, read once per render outside the component body. */
function requestTime(): number {
  return new Date().getTime();
}

function BookingCard({
  b,
  nowMs,
  base,
  tz,
  labShort,
  siteUrl,
}: {
  b: MyBooking;
  nowMs: number;
  base: string;
  tz?: string | null;
  labShort: string;
  siteUrl: string;
}) {
  const rel = relativeTurn(b.starts_at, b.ends_at, nowMs, tz);
  const calEvent = {
    start: b.starts_at,
    end: b.ends_at,
    summary: `${labShort || "Lab"}: Group ${b.letter ?? ""} · ${b.hardware} (${b.kit})`.trim(),
    location: b.room,
    description: `Booked for ${b.seats} ${b.seats === 1 ? "person" : "people"}. Manage booking: ${siteUrl}${base}/book/turn/${b.turnId}`,
  };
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
            {b.seats === 1 ? "Booked for you" : `Booked for ${b.seats} people`}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <AddToCalendar
          googleUrl={googleCalendarUrl(calEvent)}
          outlookUrl={outlookCalendarUrl(calEvent)}
          icsHref={`${base}/me/booking/${b.id}/ics`}
        />
        <Link className="btn btn-sm" href={manageHref(base, b)} aria-label={`Manage booking: group ${b.letter ?? ""}, ${formatDay(b.starts_at, tz)}`}>
          Manage
        </Link>
      </div>
    </li>
  );
}

/** Your bookings: upcoming with actions, waitlist, and past visits. Nothing else is tracked. */
export default async function MePage({ searchParams }: PageProps<"/[project]/me">) {
  const [user, sp, project, supabase] = await Promise.all([requireUser(), searchParams, requireProject(), createClient()]);
  const base = projectHref(project.project_slug);
  const tz = project.timezone;
  const nowMs = requestTime();
  const nowIso = new Date(nowMs).toISOString();
  const [{ upcoming, past }, { data: waitlist }, { data: staffCancelled }] = await Promise.all([
    getMyAllBookings(nowMs),
    supabase
      .from("waitlist")
      .select("id, session_id, slot_starts_at, min_seats, lab_group:lab_groups(name), session:sessions(starts_at)")
      .eq("user_id", user.id)
      .eq("project_id", project.id),
    supabase
      .from("bookings").select("id, turns!inner(ends_at)")
      .eq("user_id", user.id).eq("project_id", project.id).eq("status", "cancelled").in("cancel_reason", ["admin", "kit_unavailable", "session_cancelled"])
      .gt("turns.ends_at", nowIso),
  ]);

  const siteUrl = env.siteUrl().replace(/\/+$/, "");
  const labShort = projectShortName(project);
  const feedToken = signCalendarFeedToken(user.id, project.id, env.appSecret());
  const httpsFeedUrl = `${siteUrl}/api/cal/${feedToken}.ics`;
  const webcalHref = httpsFeedUrl.replace(/^https?:\/\//i, "webcal://");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <BackLink href={base} label="Back to schedule" />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className="eyebrow">Your bookings</p>
          <h1 className="text-3xl font-extrabold">My bookings</h1>
          <p className="muted text-sm">Signed in as {user.email}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {upcoming.length > 0 && (
            <>
              <a className="btn-secondary btn-sm" href={webcalHref}>Subscribe (auto-sync)</a>
              <CopyButton text={httpsFeedUrl} label="Copy feed URL" />
              <a className="btn-secondary btn-sm" href={`${base}/me/ics`}>Download .ics</a>
            </>
          )}
          <Link className="btn btn-sm" href={base}>Book another time</Link>
        </div>
      </header>
      <Flash ok={sp.ok} error={sp.error} />

      {(staffCancelled ?? []).length > 0 && (
        <StaffCancelledBanner
          ids={(staffCancelled ?? []).map((r) => r.id)}
          projectSlug={project.project_slug}
          base={base}
        />
      )}

      <section className="flex flex-col gap-3" aria-labelledby="upcoming">
        <h2 id="upcoming" className="text-xl font-semibold">Upcoming</h2>
        {upcoming.length > 0 && (
          <p className="muted text-xs">
            {!env.sendBookingConfirmations() ? "Bookings listed here are active immediately — no instant confirmation email is sent. " : ""}
            Want a notification right before your session? Use{" "}
            <a className="link" href={`${base}/me/ics`}>Add all to calendar</a>{" "}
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
              <BookingCard key={b.id} b={b} nowMs={nowMs} base={base} tz={tz} labShort={labShort} siteUrl={siteUrl} />
            ))}
          </ul>
        )}
      </section>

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
            {past.reverse().map((b) => (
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
            This is an ongoing lab. Past bookings, waitlist entries, and walk-in records are deleted automatically{" "}
            <b className="text-fg">{project.rolling_retention_days} {project.rolling_retention_days === 1 ? "day" : "days"}</b>{" "}
            after each session ends (configured by the lab administrator).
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
