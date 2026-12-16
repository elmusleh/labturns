import { PLATFORM_NAME } from "@/lib/brand";
import type { Email } from "./send";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const FOOTER = `${PLATFORM_NAME} — voluntary lab booking; walk-in is always possible.`;

/**
 * Adds the project to an email at send time: "[MRO-M-1] Booked: …" in the subject
 * (easy to filter in Outlook) and "LabTurns · MRO-M-1 · Fall 2026/2027 — …" in the
 * footer. `code` is the short code, `label` the code plus term; empty = unchanged.
 */
export function withProject(email: Email, code: string, label: string, replyTo?: string | null): Email {
  const cleanReplyTo = email.replyTo?.trim() || replyTo?.trim() || undefined;
  const base = cleanReplyTo ? { ...email, replyTo: cleanReplyTo } : email;
  if (!code.trim()) return base;
  const footer = `${PLATFORM_NAME} · ${label} — voluntary lab booking; walk-in is always possible.`;
  return {
    ...base,
    subject: base.subject.startsWith(`[${code}]`) ? base.subject : `[${code}] ${base.subject}`,
    html: base.html.replace(esc(FOOTER), esc(footer)),
    text: base.text.replace(FOOTER, footer),
  };
}

function wrap(
  title: string,
  paragraphs: string[],
  action?: { label: string; url: string },
  secondary?: { label: string; url: string },
): { html: string; text: string } {
  const buttons = [
    action
      ? `<a href="${esc(action.url)}" style="display:inline-block;background:#4338ca;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600;margin-right:8px">${esc(action.label)}</a>`
      : "",
    secondary
      ? `<a href="${esc(secondary.url)}" style="display:inline-block;border:1px solid #d4d8e1;color:#16212b;padding:9px 14px;border-radius:8px;text-decoration:none;font-weight:600">${esc(secondary.label)}</a>`
      : "",
  ]
    .filter(Boolean)
    .join("");
  const html = `<!doctype html><html lang="en"><body style="font-family:Arial,Helvetica,sans-serif;color:#16212b;line-height:1.5;max-width:560px">
<h2 style="margin:0 0 12px">${esc(title)}</h2>
${paragraphs.map((p) => `<p>${esc(p)}</p>`).join("\n")}
${buttons ? `<p>${buttons}</p>` : ""}
<p style="color:#5a6873;font-size:13px">${esc(FOOTER)}</p>
</body></html>`;
  const text = [
    title,
    "",
    ...paragraphs,
    ...(action ? ["", `${action.label}: ${action.url}`] : []),
    ...(secondary ? [`${secondary.label}: ${secondary.url}`] : []),
    "",
    FOOTER,
  ].join("\n");
  return { html, text };
}

export type TurnInfo = { lab: string; kit: string; day: string; time: string; room?: string | null; note?: string | null };

const where = (t: TurnInfo) => `${t.lab} · ${t.kit} · ${t.day}, ${t.time}${t.room ? ` · ${t.room}` : ""}`;

export function bookingConfirmation(to: string, t: TurnInfo, manageUrl: string): Email {
  const { html, text } = wrap("Your lab turn is booked", [
    where(t),
    ...(t.note ? [`Hardware note: ${t.note}`] : []),
    "Running late or can't make it? Please free your seat using the button below so another student can take the spot.",
  ], { label: "View or free my seat", url: manageUrl });
  return { to, subject: `Booked: ${t.lab}, ${t.day} ${t.time}`, html, text };
}

export function reminder(to: string, t: TurnInfo, manageUrl: string, googleCalUrl?: string, isTeammate = false): Email {
  const { html, text } = wrap(
    "Reminder: your lab turn is tomorrow",
    [
      where(t),
      ...(t.note ? [`Hardware note: ${t.note}`] : []),
      isTeammate
        ? "You're listed as a teammate on this turn. Still coming? Nothing to do. Can't make it? Let your team know or open My bookings to leave the team booking."
        : "Still coming? Nothing to do. Running late or can't make it? Please free your seat with one click so another student can take the spot.",
    ],
    { label: isTeammate ? "View my bookings" : "Free my seat or check details", url: manageUrl },
    googleCalUrl ? { label: "Add to Google Calendar", url: googleCalUrl } : undefined,
  );
  return { to, subject: `Tomorrow: ${t.lab}, ${t.time}`, html, text };
}

export function waitlistOffer(
  to: string,
  lab: string,
  day: string,
  bookUrl: string,
  opts?: { time?: string; freeSeats?: number; reason?: "freed" | "new_session" | "kit_restored" },
): Email {
  const when = opts?.time ? `${day}, ${opts.time}` : day;
  const seats = opts?.freeSeats;
  const seatText = seats && seats > 1 ? `${seats} seats are` : "A seat is";
  const isNew = opts?.reason === "new_session";
  const isRestored = opts?.reason === "kit_restored";

  const heading = isNew ? "A new session just opened" : isRestored ? "More hardware is now available" : "A spot just opened";
  const body = isNew
    ? `A new session with ${lab} was just added on ${when} (${seatText} free). First to book gets it.`
    : isRestored
      ? `Extra ${lab} capacity is now available on ${when} (${seatText} free). First to book gets it.`
      : `${seatText} free again on ${lab} for ${when}. Everyone matching this alert got this email; the first to book gets it.`;
  const subject = isNew ? `New session: ${lab}, ${when}` : `Spot open: ${lab}, ${when}`;

  const { html, text } = wrap(heading, [body], { label: "Book now", url: bookUrl });
  return { to, subject, html, text };
}

export type StaffCancelReason = "kit_unavailable" | "session_cancelled" | "session_deleted" | "admin_cancelled";

export function bookingCancelledByStaff(
  to: string,
  t: TurnInfo,
  reason: StaffCancelReason,
  bookUrl: string,
  staffMessage?: string | null,
): Email {
  const why =
    reason === "kit_unavailable" ? "The hardware unit for your turn is out of service."
    : reason === "session_cancelled" ? "The lab session was cancelled."
    : reason === "session_deleted" ? "The lab session was removed from the schedule."
    : "Your booking was cancelled by the lab coordinator.";
  const extra = staffMessage?.trim();
  const { html, text } = wrap("Your lab turn was cancelled", [
    where(t),
    `${why} Sorry for the trouble. Please pick another turn, or walk in to a session.`,
    ...(extra ? [`Message from lab staff: ${extra}`] : []),
  ], { label: "Pick another turn", url: bookUrl });
  return { to, subject: `Cancelled: ${t.lab}, ${t.day} ${t.time}`, html, text };
}

export function bookingMovedByStaff(
  to: string,
  t: TurnInfo,
  oldLetter: string | null,
  manageUrl: string,
  staffMessage?: string | null,
  isTeammate = false,
): Email {
  const from = oldLetter ? ` from Group ${oldLetter}` : "";
  const extra = staffMessage?.trim();
  const { html, text } = wrap("Your lab group was updated", [
    where(t),
    `The lab coordinator moved your booking${from} to help balance groups in the room. Your time and hardware stay the same.`,
    ...(extra ? [`Message from lab staff: ${extra}`] : []),
    isTeammate
      ? "Open My bookings to see the updated details for your team turn."
      : "If this doesn't work for you, you can change or free your seat anytime.",
  ], { label: isTeammate ? "View my bookings" : "View my booking", url: manageUrl });
  return { to, subject: `Group updated: ${t.lab}, ${t.day} ${t.time}`, html, text };
}

export function setupAlert(to: string, problem: string, adminUrl: string): Email {
  const { html, text } = wrap("Sign-in needs attention", [
    problem,
    "Students may not be able to sign in until this is fixed. Run scripts/enable-turnstile.sh with the Secret key of the Turnstile widget in Cloudflare (docs/SELF_HOSTING.md).",
  ], { label: "Open the site", url: adminUrl });
  return { to, subject: `${PLATFORM_NAME}: sign-in needs attention`, html, text };
}

export function seatClaimed(to: string, t: TurnInfo, remainingSeats: number, manageUrl: string): Email {
  const { html, text } = wrap("A teammate claimed a seat from your booking", [
    where(t),
    `A teammate claimed 1 seat from your team booking. You now hold ${remainingSeats} ${remainingSeats === 1 ? "seat" : "seats"} in this group, and your teammate now manages their own spot independently.`,
    "Neither of you can cancel or change the other's booking.",
  ], { label: "View my booking", url: manageUrl });
  return { to, subject: `Seat claimed: ${t.lab}, ${t.day} ${t.time}`, html, text };
}

export function capacityWarning(to: string, lines: string[], settingsUrl: string, expectedStudents?: number | null): Email {
  const basis = expectedStudents
    ? `Based on your lab's configured class size of ${expectedStudents} expected ${expectedStudents === 1 ? "student" : "students"} (including upcoming recurring sessions). You can adjust this number or turn off capacity alerts anytime in Admin → Bookings → Booking settings.`
    : "Consider adding an extra session or adjusting the expected student count in Admin → Bookings → Booking settings.";
  const { html, text } = wrap("Capacity warning", [
    "Some hardware types may not have enough open slots left before the last regular lab day:",
    ...lines,
    basis,
  ], { label: "Review capacity settings", url: settingsUrl });
  return { to, subject: `${PLATFORM_NAME}: capacity warning`, html, text };
}

export function bookingRoomChanged(to: string, t: TurnInfo, oldRoom: string | null, manageUrl: string): Email {
  const detail =
    oldRoom && t.room
      ? `The lab coordinator moved this session from ${oldRoom} to ${t.room}. Your date, time, and hardware stay the same.`
      : t.room
        ? `The lab coordinator set the room for this session to ${t.room}. Your date, time, and hardware stay the same.`
        : `The lab coordinator cleared the room listing${oldRoom ? ` (was ${oldRoom})` : ""}. Please check the schedule before coming.`;
  const { html, text } = wrap("Your lab room was updated", [
    where(t),
    detail,
  ], { label: "View my booking", url: manageUrl });
  return { to, subject: `Room updated: ${t.lab}, ${t.day} ${t.time}`, html, text };
}

export function staffAdded(to: string, labTitle: string, addedBy: string | null, adminUrl: string): Email {
  const { html, text } = wrap("You were added as lab staff", [
    `${addedBy ? `${addedBy} added you` : "You were added"} as staff for ${labTitle}.`,
    "You can now manage sessions, hardware, bookings, and settings for this lab.",
  ], { label: "Open lab admin", url: adminUrl });
  return { to, subject: `You're now staff for ${labTitle}`, html, text };
}

export function quotaAlert(to: string, headline: string, lines: string[], accountUrl: string): Email {
  const { html, text } = wrap(headline, [
    ...lines,
    "To keep sign-in codes working, you can disable optional emails (SEND_BOOKING_CONFIRMATIONS=false), switch to a higher-quota SMTP/Resend plan, or temporarily set OPEN_SIGNUP=false until the daily window resets.",
  ], { label: "View platform status", url: accountUrl });
  return { to, subject: headline, html, text };
}

export function prePurgeWarning(
  to: string,
  deleteAfterLabel: string,
  daysLeft: number,
  activeSeriesCount: number,
  settingsUrl: string,
): Email {
  const when = daysLeft === 0 ? "after today (overnight)" : daysLeft === 1 ? "in 1 day" : `in ${daysLeft} days`;
  const lines = [
    `Personal data for this lab is scheduled to be purged automatically ${when} (after ${deleteAfterLabel}), and the lab will be archived.`,
    ...(activeSeriesCount > 0
      ? [`You currently have ${activeSeriesCount} active recurring ${activeSeriesCount === 1 ? "schedule" : "schedules"} capped at this date.`]
      : []),
    "If the lab is still running, open Admin → Advanced to extend 'Delete personal data after' or switch to Rolling retention mode.",
  ];
  const { html, text } = wrap("Upcoming automatic data cleanup", lines, {
    label: "Review retention settings",
    url: settingsUrl,
  });
  return { to, subject: `Action needed: data cleanup ${when} (${deleteAfterLabel})`, html, text };
}

export function teammateAdded(
  to: string,
  t: TurnInfo,
  bookerEmail: string | null,
  manageUrl: string,
  leaveUrl: string,
  googleCalUrl?: string,
): Email {
  const who = bookerEmail ? `${bookerEmail} booked a team turn and listed you as a teammate.` : "Your teammate booked a turn and listed you on the team.";
  const lines = [
    where(t),
    who,
    "You do NOT need to book another slot — this turn is already reserved for your team and now appears in your My bookings.",
    ...(t.note ? [`Note: ${t.note}`] : []),
    ...(googleCalUrl ? [`Add to Google Calendar: ${googleCalUrl}`] : []),
    `Added by mistake or not your team? Remove yourself in one click: ${leaveUrl}`,
  ];
  const { html, text } = wrap("You're listed on a team lab booking", lines, { label: "View team booking", url: manageUrl });
  return { to, subject: `Team booking: ${t.lab}, ${t.day} ${t.time}`, html, text };
}

export function teammateBookingChanged(
  to: string,
  t: TurnInfo,
  change: "cancelled" | "moved",
  targetUrl: string,
): Email {
  const heading = change === "moved" ? "Your team booking was moved" : "Your team booking was cancelled";
  const detail =
    change === "moved"
      ? "The team member who booked this turn moved it to a new time or hardware. Open the link below to see the updated details."
      : "The team member who booked this turn freed the slot. If your team still needs hardware, please book another time.";
  const { html, text } = wrap(heading, [where(t), detail], {
    label: change === "moved" ? "View updated booking" : "Open schedule",
    url: targetUrl,
  });
  return { to, subject: `${change === "moved" ? "Team booking moved" : "Team booking cancelled"}: ${t.lab}, ${t.day} ${t.time}`, html, text };
}

export function hardwareModeChanged(
  to: string,
  t: TurnInfo,
  newMode: "solo" | "team_unit" | "seats",
  seatsPerTurn: number,
  keptPrivate: boolean,
  manageUrl: string,
): Email {
  const detail =
    newMode === "team_unit"
      ? "Lab staff updated this hardware to 1 team per unit. You can now add teammates or share a team join link from your booking page so everyone receives reminders."
      : newMode === "solo"
        ? "Lab staff updated this hardware to 1 person per unit. Your existing reservation remains active as booked."
        : keptPrivate
          ? "Lab staff updated this hardware to a shared bench for future bookings. Your existing unit stays reserved privately for you."
          : `Lab staff updated this hardware to a shared bench (up to ${seatsPerTurn} seats per bench). Additional students may join remaining free seats on this bench.`;
  const { html, text } = wrap(
    "Your lab booking is still confirmed",
    [where(t), "Your booking is still confirmed — no action is required.", detail],
    { label: "View my booking", url: manageUrl },
  );
  return { to, subject: `Booking update: ${t.lab}, ${t.day} ${t.time}`, html, text };
}
