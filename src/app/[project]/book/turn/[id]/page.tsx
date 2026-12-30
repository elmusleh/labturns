import type { Metadata } from "next";
import Link from "next/link";
import QRCode from "qrcode";
import { AddToCalendar } from "@/components/AddToCalendar";
import { BackLink } from "@/components/BackLink";
import { ConfirmForm } from "@/components/ConfirmForm";
import { Flash } from "@/components/Flash";
import { QrModal } from "@/components/QrModal";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { projectShortName } from "@/lib/brand";
import { env } from "@/lib/env";
import { buildCalendarEvent, googleCalendarUrl, outlookCalendarUrl } from "@/lib/ics";
import { claimUrl, joinTeamUrl } from "@/lib/notify";
import { getPublicSchedule } from "@/lib/public";
import { groupDays, withoutBooking } from "@/lib/schedule";
import { addDays, berlinDay, berlinMidnight, formatDay, formatRange } from "@/lib/time";
import {
  addBookingTeammate,
  cancelBooking,
  changeBookingUnit,
  removeBookingTeammate,
  updateBooking,
} from "../../actions";
import { getMyBookings } from "../../data";
import { createClient } from "@/lib/supabase/server";
import { ChangeHardware } from "./ChangeHardware";
import { ChangeUnit } from "./ChangeUnit";
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";

export const metadata: Metadata = { title: "Manage booking" };

function requestTime(): number {
  return new Date().getTime();
}

/**
 * The one place to manage a booking:
 * - Solo (1 person/unit): clean summary + calendar + change/cancel (no redundant seat picker).
 * - Team unit (1 team/unit): Team members card (list, add/remove teammates, Join-team QR link) + change/cancel (or Leave team for listed teammates).
 * - Shared bench (open seats): seat count adjustment + claim-a-seat / join-group QR + change/cancel.
 */
export default async function ManagePage({ params, searchParams }: PageProps<"/[project]/book/turn/[id]">) {
  const user = await requireUser();
  const [{ id }, sp, ctx] = await Promise.all([params, searchParams, requireRouteContext()]);
  const settings = ctx.effective;
  const base = projectHref(ctx.slug);
  const b = (await getMyBookings("upcoming")).find((x) => x.turnId === id);

  if (!b) {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <h1 className="text-3xl font-extrabold">No booking here</h1>
        <Flash ok={sp.ok} error={sp.error} />
        <p>You have no upcoming booking in this group. <Link className="link" href={`${base}/me`}>Open My bookings</Link> or <Link className="link" href={base}>book a time</Link>.</p>
      </div>
    );
  }

  const tz = settings?.timezone;
  const now = requestTime();
  const dayStr = berlinDay(b.starts_at, tz);
  const rows = await getPublicSchedule(berlinMidnight(dayStr, tz), berlinMidnight(addDays(dayStr, 1), tz), ctx.project.id, {
    courseId: ctx.courseId,
  });
  const slot = groupDays(rows.filter((r) => r.session_id === b.sessionId), now, tz)[0]?.slots.find(
    (s) => Date.parse(s.at) === Date.parse(b.starts_at),
  );
  const group = slot?.groups.find((g) => g.turnId === b.turnId);
  const freed = slot ? withoutBooking(slot, b.turnId, b.seats) : undefined;
  const started = Date.parse(b.starts_at) <= now;
  const ended = Date.parse(b.ends_at) <= now;
  const live = started && !ended;
  const maxSeats = group ? group.free + b.seats : b.seats;
  const others = group ? group.taken - b.seats : 0;
  const isTeamUnit = b.bookingMode === "team_unit";
  const isSingleUnit = group ? group.total === 1 : isTeamUnit || b.bookingMode === "solo";
  const showSeatEditor = !ended && !b.isTeammate && !isSingleUnit && maxSeats > 1;

  const supabase = await createClient();
  const [{ data: unitGroup }, { data: unitRows }, { data: unitTurns }, { data: ownerEmailData }] = await Promise.all([
    supabase.from("lab_groups").select("allow_unit_choice").eq("id", b.groupId).maybeSingle(),
    supabase.from("kits").select("id, label, note, available").eq("lab_group_id", b.groupId).eq("available", true).order("label"),
    supabase.from("turns").select("kit_id, letter").eq("session_id", b.sessionId).eq("starts_at", b.starts_at),
    b.isTeammate
      ? supabase.rpc("booking_owner_email", { p_booking_id: b.id })
      : Promise.resolve({ data: null }),
  ]);
  const ownerEmail = typeof ownerEmailData === "string" && ownerEmailData ? ownerEmailData : null;
  const busyUnitIds = new Set((unitTurns ?? []).filter((row) => row.letter && row.kit_id !== b.kitId).map((row) => row.kit_id));
  const changeableUnits = (unitRows ?? []).filter((unit) => !busyUnitIds.has(unit.id));
  const when = `${formatDay(b.starts_at, tz)}, ${formatRange(b.starts_at, b.ends_at, tz)}`;
  const section = "card flex flex-col gap-4";

  const joinUrl = b.letter
    ? `${env.siteUrl()}${base}/book/time?s=${b.sessionId}&at=${encodeURIComponent(new Date(b.starts_at).toISOString())}&u=${b.letter}`
    : `${env.siteUrl()}${base}#day-${dayStr}`;
  const shareClaimUrl = !isTeamUnit && !isSingleUnit && !b.isTeammate && b.seats > 1 && !ended ? claimUrl(b.id, b.ends_at) : null;
  const teamSpotsLeft = isTeamUnit ? Math.max(0, b.maxTeamSize - 1 - b.teammates.length) : 0;
  const shareTeamUrl = isTeamUnit && !b.isTeammate && !ended && teamSpotsLeft > 0 ? joinTeamUrl(b.id, b.ends_at) : null;
  const canInviteMore = !isTeamUnit && !isSingleUnit && !shareClaimUrl && Boolean(b.letter) && (group ? group.free > 0 : true);
  const qrTarget = shareTeamUrl ?? shareClaimUrl ?? (canInviteMore ? joinUrl : null);
  const qrSvg = !ended && qrTarget
    ? await QRCode.toString(qrTarget, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#16212b", light: "#ffffff" } })
    : null;

  const calEvent = buildCalendarEvent({
    id: b.id,
    start: b.starts_at,
    end: b.ends_at,
    labShort: projectShortName(settings) || "Lab",
    letter: b.letter,
    hardware: b.hardware,
    kit: b.kit,
    room: b.room,
    bookingMode: b.bookingMode,
    seats: b.seats,
    teammateCount: b.teammates.length,
    manageUrl: `${env.siteUrl()}${base}/book/turn/${b.turnId}`,
  });
  const googleCalHref = googleCalendarUrl(calEvent);
  const outlookCalHref = outlookCalendarUrl(calEvent);
  const manageReturn = `${base}/book/turn/${b.turnId}`;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <BackLink href={`${base}/me`} label="Back to My bookings" />

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <span className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-xl bg-accent text-accent-fg">
            <span className="text-[10px] font-semibold uppercase leading-none tracking-wider">Group</span>
            <span className="font-display text-3xl font-extrabold leading-none">{b.letter ?? "?"}</span>
          </span>
          <div>
            <p className="eyebrow">
              {live ? "In progress · " : ""}
              {b.isTeammate ? "Team booking (listed teammate)" : "Manage booking"}
            </p>
            <h1 className="text-2xl font-extrabold sm:text-3xl">{when}</h1>
            <p className="muted">{b.hardware} ({b.kit}){b.room ? ` · ${b.room}` : ""}</p>
          </div>
        </div>
        {!ended && (
          <AddToCalendar
            className="ml-auto shrink-0"
            googleUrl={googleCalHref}
            outlookUrl={outlookCalHref}
            icsHref={`${base}/me/booking/${b.id}/ics`}
          />
        )}
      </header>

      <Flash ok={sp.ok} error={sp.error} />

      {/* Card 1: Booking status + optional Number of people (multi-seat benches only) */}
      <section className={section} aria-labelledby="who">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="who" className="text-lg font-semibold">Group {b.letter}</h2>
          {group && !isSingleUnit && (
            <span aria-hidden="true" className="flex gap-1">
              {Array.from({ length: group.total }, (_, i) => (
                <span key={i} className="inline-block h-5 w-5 rounded border-[1.5px]"
                  style={{ borderColor: i < group.taken ? "var(--accent)" : "var(--line-strong)", background: i < group.taken ? "var(--accent)" : "var(--seat-empty)" }} />
              ))}
            </span>
          )}
        </div>
        <p className="text-sm">
          {b.isTeammate ? (
            <>You are listed as a teammate on <b>Group {b.letter}</b>. Your team holds this {b.hardware.toLowerCase()} exclusively for this turn — no need to book another slot.</>
          ) : isTeamUnit ? (
            <>You reserved <b>Group {b.letter}</b> exclusively for your team ({b.teammates.length + 1} of up to {b.maxTeamSize} people listed).</>
          ) : isSingleUnit ? (
            <>You reserved <b>Group {b.letter}</b> ({b.hardware.toLowerCase()}, {b.kit}) for this turn.</>
          ) : (
            <>
              You booked for <b>{b.seats} {b.seats === 1 ? "person (just you)" : "people"}</b>.
              {others > 0 ? ` ${others} other ${others === 1 ? "classmate has" : "classmates have"} booked group ${b.letter} too.` : ""}
              {group ? ` ${group.free} ${group.free === 1 ? "place is" : "places are"} still free.` : ""}
            </>
          )}
        </p>
        {others > 0 && !isSingleUnit && (
          <p className="muted text-xs">
            You&apos;re sharing Group {b.letter} with {others} {others === 1 ? "classmate" : "classmates"} — meet them at bench {b.letter} in the room, or ask the tutor/coordinator if you need to coordinate beforehand. Student emails stay private.
          </p>
        )}
        {!ended && !env.sendBookingConfirmations() && (
          <p className="muted text-xs">
            Your booking is active immediately — no instant confirmation email is sent. Want a reminder right before your turn? Add it straight to{" "}
            <a className="link" href={googleCalHref} target="_blank" rel="noopener noreferrer">Google Calendar</a>,{" "}
            <a className="link" href={outlookCalHref} target="_blank" rel="noopener noreferrer">Outlook</a>, or{" "}
            <a className="link" href={`${base}/me/booking/${b.id}/ics`}>download .ics</a>.
          </p>
        )}
        {!ended && env.sendBookingConfirmations() && (
          <p className="muted text-xs">
            Want a reminder right before your turn? Add it straight to{" "}
            <a className="link" href={googleCalHref} target="_blank" rel="noopener noreferrer">Google Calendar</a>,{" "}
            <a className="link" href={outlookCalHref} target="_blank" rel="noopener noreferrer">Outlook</a>, or{" "}
            <a className="link" href={`${base}/me/booking/${b.id}/ics`}>download .ics</a>.
          </p>
        )}

        {showSeatEditor && (
          <form action={updateBooking} className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
            <input type="hidden" name="bookingId" value={b.id} />
            <input type="hidden" name="return" value={manageReturn} />
            <div className="min-w-0 grow sm:max-w-xs">
              <label className="label text-xs" htmlFor="seats">Number of people</label>
              <select id="seats" name="seats" defaultValue={b.seats} className="field !min-h-10 !py-1 text-sm">
                {Array.from({ length: Math.max(maxSeats, 1) }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>{n === 1 ? "1 — just me" : `${n} — me and ${n - 1} teammate${n > 2 ? "s" : ""}`}</option>
                ))}
              </select>
            </div>
            <SubmitButton className="btn-secondary btn-sm" pendingLabel="Saving…">Save</SubmitButton>
          </form>
        )}
      </section>

      {/* Card 2a: Team members (for team_unit hardware, or legacy listed teammates if hardware mode changed) */}
      {(isTeamUnit || b.teammates.length > 0) && !ended && (
        <section className={section} aria-labelledby="team">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 id="team" className="text-lg font-semibold">Team members</h2>
              <p className="muted text-sm">
                {isTeamUnit ? (
                  <>Listed teammates see this turn in <b>My bookings</b>, receive reminders, and won&apos;t accidentally book a second slot.</>
                ) : (
                  <>Staff switched this hardware out of team mode. Teammates already listed below keep their booking visibility and reminders unless removed.</>
                )}
              </p>
            </div>
            {isTeamUnit && (
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
                {b.teammates.length + 1} / {b.maxTeamSize}
              </span>
            )}
          </div>

          <ul className="flex flex-col divide-y divide-line rounded-xl border border-line text-sm">
            <li className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
              <span className="min-w-0 break-all font-medium">
                {b.isTeammate ? (ownerEmail ?? "Primary booker (your teammate)") : `${user.email} (you)`}
              </span>
              <span className="shrink-0 rounded bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">Booker</span>
            </li>
            {b.teammates.map((m) => {
              const isMe = m.email === user.email.toLowerCase();
              return (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                  <span className="min-w-0 break-all">
                    {m.email}
                    {isMe ? <span className="muted"> (you)</span> : null}
                  </span>
                  {!b.isTeammate && (
                    <ConfirmForm
                      action={removeBookingTeammate}
                      fields={{ memberId: m.id, return: manageReturn }}
                      trigger="Remove"
                      triggerClassName="btn-secondary btn-sm shrink-0"
                      title="Remove teammate from booking?"
                      confirm="Remove teammate"
                      pending="Removing…"
                    >
                      <p>
                        Remove <b>{m.email}</b> from Group {b.letter} on {when}? This booking will no longer appear in their My bookings or reminders.
                      </p>
                    </ConfirmForm>
                  )}
                </li>
              );
            })}
          </ul>

          {isTeamUnit && !b.isTeammate && teamSpotsLeft > 0 && (
            <div className="flex flex-col gap-3 border-t border-line pt-3">
              <form action={addBookingTeammate} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="bookingId" value={b.id} />
                <input type="hidden" name="return" value={manageReturn} />
                <div className="min-w-0 flex-1">
                  <label className="label text-xs" htmlFor="add-teammate">Add teammate email</label>
                  <input
                    id="add-teammate"
                    name="email"
                    type="text"
                    required
                    placeholder="teammate@uni.edu (or comma-separated)"
                    className="field !min-h-10 !py-1.5 text-sm"
                  />
                </div>
                <SubmitButton className="btn btn-sm" pendingLabel="Adding…">Add teammate</SubmitButton>
              </form>

              {qrSvg && shareTeamUrl && (
                <div className="flex flex-wrap items-center gap-3">
                  <QrModal
                    svg={qrSvg}
                    title={`Join Group ${b.letter} team`}
                    subtitle="Scan or share the link so teammates attach themselves to this team booking."
                    shareUrl={shareTeamUrl}
                    shareText={`${projectShortName(settings)} lab: I booked group ${b.letter} (${b.hardware.toLowerCase()}) for our team on ${when}. Join this team booking so you get reminders and don't double-book: ${shareTeamUrl}`}
                    downloadName={`team-group-${(b.letter ?? "lab").toLowerCase()}-qr.svg`}
                    triggerLabel="Share join-team link / QR"
                    triggerClassName="btn-secondary btn-sm"
                  />
                  <span className="muted text-xs">Or let teammates scan to join without typing emails.</span>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Optional admin note for this hardware */}
      {b.hardwareNote && (
        <section className={section} aria-labelledby="hw-note">
          <h2 id="hw-note" className="text-lg font-semibold">Note for {b.hardware}</h2>
          <p className="whitespace-pre-line text-sm">{b.hardwareNote}</p>
        </section>
      )}

      {/* Card 2b: Share with teammates + QR code (multi-seat open benches only) */}
      {!ended && !isTeamUnit && (shareClaimUrl || canInviteMore) && (
        <section className={section} aria-labelledby="share">
          <div>
            <h2 id="share" className="text-lg font-semibold">Share with teammates</h2>
            <p className="muted text-sm">
              {shareClaimUrl
                ? <>You reserved <b>{b.seats} seats</b> in <b>group {b.letter}</b> ({b.hardware.toLowerCase()}). Share this link or QR code so teammates can claim one of your seats as their own.</>
                : <>Tell teammates <b>{when}, group {b.letter} ({b.hardware.toLowerCase()})</b> — share the link or let them scan the QR code to book a free seat in your group.</>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {qrSvg && qrTarget && (
              <QrModal
                svg={qrSvg}
                title={shareClaimUrl ? `Claim a seat in Group ${b.letter}` : `Join Group ${b.letter}`}
                subtitle={shareClaimUrl ? "Scan or share the link so a teammate can claim 1 seat as their own." : `Scan or share the link to open Group ${b.letter} (${b.hardware.toLowerCase()}) directly.`}
                shareUrl={qrTarget}
                shareText={
                  shareClaimUrl
                    ? `${projectShortName(settings)} lab: I booked ${b.seats} seats in group ${b.letter} (${b.hardware.toLowerCase()}) on ${when}. Claim your own seat here to manage it yourself: ${shareClaimUrl}`
                    : `${projectShortName(settings)} lab: ${when}, group ${b.letter} (${b.hardware.toLowerCase()}). Join the same group: ${joinUrl}`
                }
                downloadName={`group-${(b.letter ?? "lab").toLowerCase()}-qr.svg`}
                triggerLabel={shareClaimUrl ? "Share claim-a-seat link" : "Share join-group link"}
                triggerClassName="btn btn-sm"
              />
            )}
          </div>
          {shareClaimUrl && (
            <p className="muted text-xs">
              Claiming a seat is optional — if teammates don&apos;t click it, nothing expires and you keep all {b.seats} seats. Once claimed, they manage their own spot independently.
            </p>
          )}
        </section>
      )}

      {/* Card 3: Change booking (owner only) */}
      {!ended && !b.isTeammate && (
        <section className={section} aria-labelledby="change">
          <h2 id="change" className="text-lg font-semibold">Change booking</h2>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <p className="font-semibold text-sm">Time or group</p>
                <p className="text-sm">
                  <span className="muted">Currently: </span>
                  <b>{when} · Group {b.letter ?? "?"}</b>
                </p>
                <p className="muted text-xs">
                  Pick another time or letter on the schedule. Your current place is kept until the new one is booked
                  {isTeamUnit && b.teammates.length > 0 ? " (your listed teammates move with you when moving to another team-unit bench, and are emailed if anything changes)" : ""}.
                </p>
              </div>
              <Link className="btn-secondary btn-sm shrink-0" href={`${base}?move=${b.id}#day-${dayStr}`}>Pick new time or group</Link>
            </div>
            {freed && (
              <div className="flex flex-col gap-2 border-t border-line pt-4">
                <div className="flex flex-col gap-1">
                  <p className="font-semibold text-sm">Hardware (same time)</p>
                  <p className="text-sm">
                    <span className="muted">Currently: </span>
                    <b>{b.hardware}</b> <span className="muted">({b.kit})</span>
                  </p>
                  <p className="muted text-xs">Switch to another hardware unit at this time. You see the outcome before saving.</p>
                </div>
                <ChangeHardware
                  base={base}
                  bookingId={b.id}
                  turnId={b.turnId}
                  seats={b.seats}
                  sessionId={b.sessionId}
                  at={new Date(b.starts_at).toISOString()}
                  currentHardwareId={b.groupId}
                  currentLetter={b.letter}
                  hardware={freed.hardware}
                  groups={freed.groups}
                />
              </div>
            )}
            {!ended && unitGroup?.allow_unit_choice && others === 0 && changeableUnits.length > 1 && (
              <div className="flex flex-col gap-2 border-t border-line pt-4">
                <div className="flex flex-col gap-1">
                  <p className="font-semibold text-sm">Specific unit</p>
                  <p className="muted text-xs">No one else has joined this group yet, so you can switch to another unused unit without changing the time or group.</p>
                </div>
                <ChangeUnit
                  bookingId={b.id}
                  currentKitId={b.kitId}
                  currentLabel={b.kit}
                  units={changeableUnits}
                  returnTo={manageReturn}
                  action={changeBookingUnit}
                />
              </div>
            )}
          </div>
        </section>
      )}

      {/* Cancel / Leave team */}
      {!ended && b.isTeammate && b.memberId && (
        <section className={`${section} border-line-strong`} aria-labelledby="leave-team">
          <h2 id="leave-team" className="text-lg font-semibold">Not attending with this team?</h2>
          <p className="muted text-sm">
            Only the student who made this booking can move or cancel the unit. Leaving removes you from the team list without cancelling their booking.
          </p>
          <div>
            <ConfirmForm
              action={removeBookingTeammate}
              fields={{ memberId: b.memberId, selfLeave: "yes", return: `${base}/me` }}
              trigger="Leave team booking"
              title="Leave this team booking?"
              cancelLabel="Stay in team"
              confirm="Yes, leave team"
              pending="Leaving…"
            >
              <p>You will be removed from Group {b.letter} on {when}. Your teammate&apos;s booking remains active.</p>
            </ConfirmForm>
          </div>
        </section>
      )}

      {!ended && !b.isTeammate && (
        <section className={`${section} border-bad/40`} aria-labelledby="cancel">
          <h2 id="cancel" className="text-lg font-semibold">{live ? "Done early or can't stay?" : "Can't come?"}</h2>
          <p className="muted text-sm">
            {live
              ? `Finished with the ${b.hardware.toLowerCase()} early? Free the remaining time so walk-ins or waiting students can use it right away.`
              : isTeamUnit || b.teammates.length > 0
                ? `Free your team's ${b.hardware.toLowerCase()} so another team can use it.${b.teammates.length > 0 ? " Listed teammates and students on the waitlist will be notified." : " Students on the waitlist get an email."}`
                : `Free your ${b.seats > 1 ? `${b.seats} places` : "place"} so others can use the ${b.hardware.toLowerCase()}. Students on the waitlist get an email.`}
          </p>
          {showSeatEditor && b.seats > 1 && (
            <p className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn">
              <b>Only you can&apos;t come?</b> Change <b>Number of people</b> above from {b.seats} to {b.seats - 1} instead so your teammates keep their spots.
            </p>
          )}
          <div>
            <ConfirmForm
              action={cancelBooking}
              fields={{ bookingId: b.id, return: `${base}/me` }}
              trigger={live ? "Free remaining time" : isTeamUnit ? "Free team booking" : b.seats > 1 ? `Free my ${b.seats} places` : "Free my place"}
              title={live ? "Free remaining time?" : "Free this booking?"}
              cancelLabel="Keep my booking"
              confirm="Yes, free it"
              pending="Freeing…"
            >
              <p>You will release group {b.letter} on {when}. Someone else may take it right away.</p>
              {b.teammates.length > 0 && (
                <p>This cancels the turn for your whole team ({b.teammates.length + 1} people) and notifies your listed teammates by email.</p>
              )}
              {b.seats > 1 && (
                <p>
                  This frees all {b.seats} places you booked, including your teammates&apos;.
                  {showSeatEditor ? " To free only some, change the number of people instead." : ""}
                </p>
              )}
              {others > 0 && <p className="muted text-sm">The {others} other {others === 1 ? "person" : "people"} who booked group {b.letter} themselves keep their places.</p>}
            </ConfirmForm>
          </div>
        </section>
      )}
    </div>
  );
}
