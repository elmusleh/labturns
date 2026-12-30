import Link from "next/link";
import { after } from "next/server";
import { AutoRefreshOnFocus } from "@/components/AutoRefreshOnFocus";
import { DayNav } from "@/components/DayNav";
import { InviteRequiredBanner, PrivateLabCard } from "@/components/LabAccessNotice";
import { DomainMismatchBanner } from "@/components/DomainMismatchBanner";
import { Flash } from "@/components/Flash";
import { NotifyMeButton } from "@/components/NotifyMeButton";
import { ScheduleDayView } from "@/components/ScheduleDayView";
import { ActiveFilterBar, ScheduleFilterButton } from "@/components/ScheduleFilterButton";
import { ScheduleViewSwitch } from "@/components/ScheduleViewSwitch";
import { getUser } from "@/lib/auth";
import { isAllowedForProject } from "@/lib/domain";
import { projectHref } from "@/lib/paths";
import { getLabAccess, getPublicSchedule, listProjectCourses } from "@/lib/public";
import { groupDays, withoutBooking } from "@/lib/schedule";
import {
  buildScheduleFilterHref,
  countActiveFilters,
  EMPTY_FILTERS,
  extractFilterOptions,
  filterScheduleDays,
  parseScheduleFilters,
} from "@/lib/schedule-filter";
import { addDays, berlinDay, berlinMidnight, formatDay, formatRange, formatShortDay, relativeTurn } from "@/lib/time";
import { buildNotifyCatalog } from "@/lib/waitlist";
import { getMyUpcoming, manageHref } from "./book/data";
import { timeHref } from "./book/time/href";
import { rememberProject, requireRouteContext } from "@/lib/project";

/** Request time, read once per render outside the component body. */
function requestTime(): number {
  return new Date().getTime();
}

/**
 * Home = the whole semester's schedule by date and time (place counts only), open to everyone.
 * Ends with a note that the schedule is complete and when the final submission is due.
 */
export default async function Home({ searchParams }: PageProps<"/[project]">) {
  const [sp, user, ctx] = await Promise.all([searchParams, getUser(), requireRouteContext()]);
  const project = ctx.effective;
  const base = projectHref(ctx.slug);
  const labCourses = !ctx.course ? await listProjectCourses(ctx.project.id) : [];
  // Opening a project or course while signed in keeps it under "Your labs" on the home page (runs after streaming the response).
  if (user && project.status !== "draft") {
    after(() => rememberProject(ctx.project.id, user.id, ctx.courseId));
  }
  // Invite-only labs/courses: staff and invited emails may book; a private schedule also hides the schedule from everyone else.
  const inviteOnly = project.access_mode === "invite_only";
  const access = inviteOnly && user ? await getLabAccess(ctx.project.id, ctx.courseId) : null;
  const invitedOk = !inviteOnly || Boolean(access && (access.staff || access.invited));
  if (inviteOnly && project.private_schedule && !invitedOk) {
    return <PrivateLabCard courseName={project.course_name} email={user?.email ?? null} returnTo={base} />;
  }
  const tz = project.timezone;
  const now = requestTime();
  const today = berlinDay(new Date(now), tz);
  const [rows, mineList] = await Promise.all([
    getPublicSchedule(berlinMidnight(today, tz), berlinMidnight(addDays(today, 199), tz), ctx.project.id, {
      courseId: ctx.courseId,
    }),
    user ? getMyUpcoming() : Promise.resolve([]),
  ]);
  const settings = project;
  const moveId = typeof sp.move === "string" ? sp.move : undefined;
  const filters = parseScheduleFilters(sp);
  const activeFilterCount = countActiveFilters(filters);
  const moving = moveId ? mineList.find((b) => b.id === moveId) : undefined;
  const nextBooking = !moving ? mineList[0] : undefined;
  // While moving, the booking being moved doesn't block its own time.
  const mine = new Map(mineList.filter((b) => b.id !== moving?.id).map((b) => [b.turnId, manageHref(base, b)]));
  const mineTurnIds = [...mine.keys()];
  const mineTurnSet = new Set(mineTurnIds);
  const mineDays = new Set(mineList.map((b) => berlinDay(b.starts_at, tz)));

  const days = groupDays(rows, now, tz);
  // Past sessions and times that already ended today are gone: the list starts with what's next.
  const upcoming = days
    .filter((d) => !d.past)
    .map((d) => ({
      ...d,
      slots: d.slots
        .filter((t) => Date.parse(t.end) > now)
        // While moving, the booking's own time shows its places as already freed.
        .map((t) => (moving ? withoutBooking(t, moving.turnId, moving.seats) : t)),
    }))
    .filter((d) => d.slots.length > 0);
  const filterOptions = extractFilterOptions(upcoming, tz);
  const visibleDays = filterScheduleDays(upcoming, filters, mineTurnSet, tz);
  const bookPreselect = {
    hw: filters.hw.length === 1 ? filters.hw[0] : undefined,
    seats: filters.seats,
  };
  const submission = settings?.submission_date ? new Date(`${settings.submission_date}T12:00:00Z`) : null;
  const waitlistOn = settings?.waitlist_enabled ?? true;
  const domainAllowed = !user || (invitedOk && isAllowedForProject(user.email, project.allowed_domains, user.isAdmin));
  const canBook = project.status === "open" || Boolean(user?.isAdmin);
  const loginHref = `/login?next=${encodeURIComponent(base)}`;
  const notifyHardware = (() => {
    const map = new Map<string, { name: string; seats: number }>();
    for (const d of upcoming) {
      for (const s of d.slots) {
        for (const h of s.hardware) {
          if (h.units > 0 && !map.has(h.groupId)) map.set(h.groupId, { name: h.name, seats: h.seats });
        }
      }
    }
    return [...map.entries()].map(([id, v]) => ({ id, name: v.name, seats: v.seats }));
  })();
  const { sessions: notifySessions } = buildNotifyCatalog(
    upcoming,
    notifyHardware.map((h) => h.id),
    tz,
  );
  // Fallback for Notify me when a hardware type's size is unknown: the largest group in the schedule.
  const seatsPerTurn = Math.max(1, ...notifyHardware.map((h) => h.seats));

  return (
    <div className="flex flex-col gap-6">
      <AutoRefreshOnFocus />
      <Flash ok={sp.ok} error={sp.error} />

      {labCourses.length > 0 && (
        <section className="card flex flex-col gap-3 border-accent/35 bg-accent-soft/25" aria-labelledby="lab-courses-h">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="lab-courses-h" className="text-base font-bold">Courses using this physical lab</h2>
              <p className="muted text-xs">Choose your course below to view its schedule and book turns.</p>
            </div>
            {user?.isLabAdmin && (
              <Link href={`${base}/admin/courses`} className="btn-secondary btn-sm">Manage courses</Link>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {labCourses
              .filter((c) => c.status !== "archived" && (c.status !== "draft" || user?.isAdmin))
              .map((c) => (
                <Link
                  key={c.id}
                  href={projectHref(c.slug)}
                  className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5 no-underline transition hover:border-accent"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {c.code && (
                        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent">
                          {c.code}
                        </span>
                      )}
                      <span className="truncate font-semibold text-fg">{c.name}</span>
                    </div>
                    <p className="muted mt-0.5 font-mono text-xs">/{c.slug}</p>
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-accent">Open →</span>
                </Link>
              ))}
          </div>
        </section>
      )}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className="eyebrow">
            {settings?.course_name ?? "Lab schedule"}
            {settings?.term_label && <span className="mt-0.5 block normal-case tracking-normal text-muted">{settings.term_label}</span>}
          </p>
          <h1 className="text-3xl font-extrabold sm:text-4xl">Lab schedule</h1>
          <p className="muted">
            {settings?.schedule_intro ?? "Booking is optional; walk-in is always welcome."}{" "}
            <Link className="link" href={`${base}/guide`}>Read the guide</Link>.
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {upcoming.length > 0 && (
            <ScheduleFilterButton
              base={base}
              active={filters}
              options={filterOptions}
              days={upcoming}
              mineTurnIds={mineTurnIds}
              moveId={moving?.id}
              tz={tz}
            />
          )}
          {user && canBook && domainAllowed && waitlistOn && notifyHardware.length > 0 && (
            <NotifyMeButton
              hardware={notifyHardware}
              sessions={notifySessions}
              basePath={base}
              seatsPerTurn={seatsPerTurn}
              triggerLabel="Notify me"
              returnPath={base}
            />
          )}
          <ScheduleViewSwitch />
        </div>
      </header>

      <ActiveFilterBar
        base={base}
        active={filters}
        options={filterOptions}
        shownCount={visibleDays.length}
        totalCount={upcoming.length}
        moveId={moving?.id}
      />

      {!user && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/40 bg-accent-soft px-4 py-3 text-sm">
          <span>
            <b>Want to book a group or set spot alerts?</b>{" "}
            {inviteOnly ? (
              "This lab is for invited participants. Sign in with the email address you were invited with."
            ) : settings?.allowed_domains && settings.allowed_domains.length > 0 ? (
              <>
                Sign in once with an allowed email (
                {settings.allowed_domains.map((d, i) => (
                  <span key={d}>
                    {i > 0 && (i === settings.allowed_domains.length - 1 ? " or " : ", ")}
                    <code>@{d}</code>
                  </span>
                ))}
                ).
              </>
            ) : (
              "Sign in once with any email address."
            )}
          </span>
          <Link className="btn btn-sm" href={loginHref}>Sign in to book</Link>
        </div>
      )}

      {user && !invitedOk && <InviteRequiredBanner email={user.email} returnTo={base} />}

      {user && invitedOk && !domainAllowed && (
        <DomainMismatchBanner email={user.email} allowedDomains={project.allowed_domains} returnTo={base} />
      )}

      {nextBooking && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/40 bg-accent-soft px-4 py-3 text-sm">
          <span>
            <b>Your next turn:</b> {formatShortDay(nextBooking.starts_at, tz)}, {formatRange(nextBooking.starts_at, nextBooking.ends_at, tz)} ·{" "}
            <b>Group {nextBooking.letter ?? "?"}</b> ({nextBooking.hardware.toLowerCase()})
            {nextBooking.isTeammate && (
              <span className="ml-1.5 inline-block rounded bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-accent">
                Team booking
              </span>
            )}{" "}
            <span className="muted">· {relativeTurn(nextBooking.starts_at, nextBooking.ends_at, now, tz)}</span>
          </span>
          <Link className="btn-secondary btn-sm" href={manageHref(base, nextBooking)}>Manage</Link>
        </div>
      )}

      {moving && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-accent bg-accent-soft px-4 py-3">
          <span>
            <b>Moving your booking</b> (group {moving.letter}, {formatDay(moving.starts_at, tz)} {formatRange(moving.starts_at, moving.ends_at, tz)}).
            Pick a new time or group below; your place is kept until the new one is booked.
          </span>
          <Link className="btn-secondary !min-h-9 !py-1 text-sm" href={manageHref(base, moving)}>Cancel</Link>
        </div>
      )}

      {visibleDays.length === 0 ? (
        <section className="card flex flex-col items-center gap-4 px-6 py-12 text-center" aria-label="Empty schedule">
          <span className="grid h-12 w-12 place-items-center rounded-xl bg-accent-soft text-accent">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-6 w-6"
            >
              <path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
            </svg>
          </span>
          {activeFilterCount > 0 ? (
            <>
              <div className="flex max-w-md flex-col gap-1">
                <h2 className="text-xl font-bold">No sessions match your filters</h2>
                <p className="muted text-sm">Try removing one of your active filters to see more sessions, or walk in on open benches.</p>
              </div>
              <Link className="btn btn-sm" href={buildScheduleFilterHref(base, EMPTY_FILTERS, { moveId: moving?.id })}>
                Clear all filters
              </Link>
            </>
          ) : user?.isAdmin ? (
            <>
              <div className="flex max-w-md flex-col gap-1">
                <h2 className="text-xl font-bold">Your lab schedule is empty</h2>
                <p className="muted text-sm">
                  Add your hardware units and create session dates — they&apos;ll appear right here for participants to book.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <Link className="btn btn-sm" href={`${base}/admin/hardware`}>1. Add hardware</Link>
                <Link className="btn-secondary btn-sm" href={`${base}/admin/sessions`}>2. Create sessions</Link>
                <Link className="btn-secondary btn-sm" href={`${base}/admin/settings`}>3. Lab settings</Link>
              </div>
            </>
          ) : (
            <div className="flex max-w-md flex-col gap-1">
              <h2 className="text-xl font-bold">No upcoming lab sessions yet</h2>
              <p className="muted text-sm">
                Upcoming lab dates and available seats will appear here once scheduled by the coordinator.
              </p>
            </div>
          )}
        </section>
      ) : (
        <div className="lg:grid lg:grid-cols-[13rem_1fr] lg:gap-8">
          <DayNav
            days={visibleDays.map((d) => ({ day: d.day, at: d.first, kind: d.kind, free: d.free, mine: mineDays.has(d.day) }))}
            today={today}
            tz={tz}
          />
          <div className="mt-4 flex min-w-0 flex-col gap-10 lg:mt-0">
            {visibleDays.map((d) => (
              <ScheduleDayView
                key={d.day}
                d={d}
                mine={mine}
                bookHref={
                  canBook
                    ? user
                      ? (t, g) => timeHref(base, t, g?.letter, moving?.id, bookPreselect)
                      : (t, g) => `/login?next=${encodeURIComponent(timeHref(base, t, g?.letter, moving?.id, bookPreselect))}`
                    : undefined
                }
                bookLabel="Book"
                bookingWindowUntilMs={settings?.booking_window_days ? now + settings.booking_window_days * 86_400_000 : undefined}
                bookingWindowDays={settings?.booking_window_days ?? null}
                sessionTypes={settings?.session_types}
                tz={tz}
                notifyAction={
                  user && canBook && domainAllowed && waitlistOn && notifyHardware.length > 0 ? (
                    <NotifyMeButton
                      hardware={notifyHardware}
                      sessions={notifySessions}
                      basePath={base}
                      seatsPerTurn={seatsPerTurn}
                      defaultSessionId={d.sessionId}
                      returnPath={`${base}#day-${d.day}`}
                    />
                  ) : undefined
                }
                slotNotifyAction={
                  user && canBook && domainAllowed && waitlistOn && notifyHardware.length > 0
                    ? (t) => (
                        <NotifyMeButton
                          hardware={notifyHardware}
                          sessions={notifySessions}
                          basePath={base}
                          seatsPerTurn={seatsPerTurn}
                          defaultSessionId={d.sessionId}
                          defaultSlotAt={t.at}
                          returnPath={`${base}#day-${d.day}`}
                        />
                      )
                    : undefined
                }
              />
            ))}

            {(settings?.schedule_end_enabled ?? false) && (
              <aside className="card flex flex-col gap-2 border-accent bg-accent-soft" aria-labelledby="end-title">
                {settings?.schedule_end_eyebrow && <p className="eyebrow">{settings.schedule_end_eyebrow}</p>}
                {settings?.schedule_end_title && (
                  <h2 id="end-title" className="text-xl font-semibold">{settings.schedule_end_title}</h2>
                )}
                {(submission || settings?.schedule_end_note) && (
                  <p className="whitespace-pre-line">
                    {submission && (
                      <>
                        <b>
                          {settings?.submission_label ? `${settings.submission_label}: ` : ""}
                          {formatDay(submission, tz)} {submission.getUTCFullYear()}.
                        </b>
                        {settings?.schedule_end_note ? " " : ""}
                      </>
                    )}
                    {settings?.schedule_end_note ?? ""}
                  </p>
                )}
              </aside>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
