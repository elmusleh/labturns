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
import { googleCalendarUrl, outlookCalendarUrl } from "@/lib/ics";
import { claimUrl } from "@/lib/notify";
import { getPublicSchedule, getPublicSettings } from "@/lib/public";
import { groupDays, withoutBooking } from "@/lib/schedule";
import { addDays, berlinDay, berlinMidnight, formatDay, formatRange } from "@/lib/time";
import { cancelBooking, updateBooking } from "../../actions";
import { changeBookingUnit } from "../../actions";
import { getMyBookings } from "../../data";
import { createClient } from "@/lib/supabase/server";
import { ChangeHardware } from "./ChangeHardware";
import { ChangeUnit } from "./ChangeUnit";
import { projectPath } from "@/lib/project";

export const metadata: Metadata = { title: "Manage booking" };

function requestTime(): number {
  return new Date().getTime();
}

/**
 * The one place to manage a booking — streamlined into 3 focused cards:
 * 1. Your booking (group, seats, calendar)
 * 2. Share with teammates (join link, claim-a-seat link, QR code)
 * 3. Change or cancel (time/group, hardware, optional hardware note, free/done early)
 */
export default async function ManagePage({ params, searchParams }: PageProps<"/[project]/book/turn/[id]">) {
  await requireUser();
  const [{ id }, sp, settings, base] = await Promise.all([params, searchParams, getPublicSettings(), projectPath()]);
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
  const rows = await getPublicSchedule(berlinMidnight(dayStr, tz), berlinMidnight(addDays(dayStr, 1), tz));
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
  const supabase = await createClient();
  const [{ data: unitGroup }, { data: unitRows }, { data: unitTurns }] = await Promise.all([
    supabase.from("lab_groups").select("allow_unit_choice").eq("id", b.groupId).maybeSingle(),
    supabase.from("kits").select("id, label, note, available").eq("lab_group_id", b.groupId).eq("available", true).order("label"),
    supabase.from("turns").select("kit_id, letter").eq("session_id", b.sessionId).eq("starts_at", b.starts_at),
  ]);
  const busyUnitIds = new Set((unitTurns ?? []).filter((row) => row.letter && row.kit_id !== b.kitId).map((row) => row.kit_id));
  const changeableUnits = (unitRows ?? []).filter((unit) => !busyUnitIds.has(unit.id));
  const when = `${formatDay(b.starts_at, tz)}, ${formatRange(b.starts_at, b.ends_at, tz)}`;
  const section = "card flex flex-col gap-4";

  const joinUrl = b.letter
    ? `${env.siteUrl()}${base}/book/time?s=${b.sessionId}&at=${encodeURIComponent(new Date(b.starts_at).toISOString())}&u=${b.letter}`
    : `${env.siteUrl()}${base}#day-${dayStr}`;
  const shareClaimUrl = b.seats > 1 && !ended ? claimUrl(b.id, b.ends_at) : null;
  const canInviteMore = !shareClaimUrl && Boolean(b.letter) && (group ? group.free > 0 : true);
  // QR points to the same link as the single share button (claim link for multi-seat bookings, join link for single-seat bookings with free spots).
  const qrTarget = shareClaimUrl ?? (canInviteMore ? joinUrl : null);
  const qrSvg = !ended && qrTarget
    ? await QRCode.toString(qrTarget, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#16212b", light: "#ffffff" } })
    : null;

  const calEvent = {
    start: b.starts_at,
    end: b.ends_at,
    summary: `${projectShortName(settings) || "Lab"}: Group ${b.letter ?? ""} · ${b.hardware} (${b.kit})`.trim(),
    location: b.room,
    description: `Booked for ${b.seats} ${b.seats === 1 ? "person" : "people"}. Manage booking: ${env.siteUrl()}${base}/book/turn/${b.turnId}`,
  };
  const googleCalHref = googleCalendarUrl(calEvent);
  const outlookCalHref = outlookCalendarUrl(calEvent);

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
            <p className="eyebrow">{live ? "In progress · Manage booking" : "Manage booking"}</p>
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

      {/* Card 1: Booking status + Number of people */}
      <section className={section} aria-labelledby="who">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="who" className="text-lg font-semibold">Group {b.letter}</h2>
          {group && (
            <span aria-hidden="true" className="flex gap-1">
              {Array.from({ length: group.total }, (_, i) => (
                <span key={i} className="inline-block h-5 w-5 rounded border-[1.5px]"
                  style={{ borderColor: i < group.taken ? "var(--accent)" : "var(--line-strong)", background: i < group.taken ? "var(--accent)" : "var(--seat-empty)" }} />
              ))}
            </span>
          )}
        </div>
        <p className="text-sm">
          You booked for <b>{b.seats} {b.seats === 1 ? "person (just you)" : "people"}</b>.
          {others > 0 ? ` ${others} other ${others === 1 ? "classmate has" : "classmates have"} booked group ${b.letter} too.` : ""}
          {group ? ` ${group.free} ${group.free === 1 ? "place is" : "places are"} still free.` : ""}
        </p>
        {others > 0 && (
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

        {!ended && (
          <form action={updateBooking} className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
            <input type="hidden" name="bookingId" value={b.id} />
            <input type="hidden" name="return" value={`${base}/book/turn/${b.turnId}`} />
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

      {/* Optional admin note for this hardware */}
      {b.hardwareNote && (
        <section className={section} aria-labelledby="hw-note">
          <h2 id="hw-note" className="text-lg font-semibold">Note for {b.hardware}</h2>
          <p className="whitespace-pre-line text-sm">{b.hardwareNote}</p>
        </section>
      )}

      {/* Card 2: Share with teammates + QR code (only shown when there is an actionable share link) */}
      {!ended && (shareClaimUrl || canInviteMore) && (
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

      {/* Card 3: Change booking (time/group + hardware combined) */}
      {!ended && (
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
                <p className="muted text-xs">Pick another time or letter on the schedule. Your current place is kept until the new one is booked.</p>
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
                  <p className="muted text-xs">Your group is private, so you can switch to another unused unit without changing the time or group.</p>
                </div>
                <ChangeUnit
                  bookingId={b.id}
                  currentKitId={b.kitId}
                  currentLabel={b.kit}
                  units={changeableUnits}
                  returnTo={`${base}/book/turn/${b.turnId}`}
                  action={changeBookingUnit}
                />
              </div>
            )}
          </div>
        </section>
      )}

      {/* Cancel / Done early */}
      {!ended && (
        <section className={`${section} border-bad/40`} aria-labelledby="cancel">
          <h2 id="cancel" className="text-lg font-semibold">{live ? "Done early or can't stay?" : "Can't come?"}</h2>
          <p className="muted text-sm">
            {live
              ? `Finished with the ${b.hardware.toLowerCase()} early? Free the remaining time so walk-ins or waiting students can use it right away.`
              : `Free your ${b.seats > 1 ? `${b.seats} places` : "place"} so others can use the ${b.hardware.toLowerCase()}. Students on the waitlist get an email.`}
          </p>
          {b.seats > 1 && (
            <p className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn">
              <b>Only you can&apos;t come?</b> Change <b>Number of people</b> above from {b.seats} to {b.seats - 1} instead so your teammates keep their spots.
            </p>
          )}
          <div>
            <ConfirmForm
              action={cancelBooking}
              fields={{ bookingId: b.id, return: `${base}/me` }}
              trigger={live ? "Free remaining time" : b.seats > 1 ? `Free my ${b.seats} places` : "Free my place"}
              title={live ? "Free remaining time?" : "Free this booking?"}
              cancelLabel="Keep my booking"
              confirm="Yes, free it"
              pending="Freeing…"
            >
              <p>You will release group {b.letter} on {when}. Someone else may take it right away.</p>
              {b.seats > 1 && <p>This frees all {b.seats} places you booked, including your teammates&apos;. To free only some, change the number of people instead.</p>}
              {others > 0 && <p className="muted text-sm">The {others} other {others === 1 ? "person" : "people"} who booked group {b.letter} themselves keep their places.</p>}
            </ConfirmForm>
          </div>
        </section>
      )}
    </div>
  );
}
