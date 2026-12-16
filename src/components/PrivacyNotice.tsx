import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { PLATFORM_NAME } from "@/lib/brand";
import { env } from "@/lib/env";
import { getOperator, LEGAL_LAST_UPDATED } from "@/lib/legal";

type Props = {
  /** The lab's base path (e.g. "/mro-m-1-f26") inside a lab; null for the site-wide notice at /privacy. */
  base: string | null;
  /** The lab's cleanup mode, to mark which one is active; null outside a lab. */
  retention: { mode: string; days: number } | null;
};

/** GDPR Art. 13 privacy notice, shared by the site-wide /privacy page and each lab's /[project]/privacy page. */
export function PrivacyNotice({ base, retention }: Props) {
  const operator = getOperator();
  const emailProvider = process.env.OPERATOR_EMAIL_PROVIDER?.trim() || "our configured transactional email provider (SMTP/Resend)";
  const address = [operator.street, operator.postalCity, operator.country].filter(Boolean).join(", ");
  const back = base ? { href: base, label: "Back to schedule" } : { href: "/", label: "Back to Labs" };

  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <BackLink href={back.href} label={back.label} />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Legal</p>
        <h1 className="text-3xl font-extrabold">Privacy notice</h1>
        <p className="muted text-sm">Last updated: {LEGAL_LAST_UPDATED}</p>
      </header>
      <p>
        This notice explains what {PLATFORM_NAME} stores about you and why. Whether booking is optional or required depends on
        each lab&apos;s own rules (shown on that lab&apos;s schedule and guide).
      </p>

      <h2 className="text-xl font-semibold">Who is responsible (controller)</h2>
      <p>
        {PLATFORM_NAME} is an independent, non-commercial volunteer platform operated by <b>{operator.name}</b>
        {address ? ` (${address})` : ""} to help participants organise shared lab or equipment sessions across projects.
        It is <b>not</b> operated by or on behalf of any university, institution, or teaching staff.
      </p>
      <p>
        For privacy questions or data requests, reach out via the{" "}
        <Link className="link" href="/contact">contact page</Link> (full controller details are in the{" "}
        <Link className="link" href="/impressum">legal notice</Link>).
        {base && (
          <>
            {" "}For questions about this lab&apos;s sessions or bookings, use its{" "}
            <Link className="link" href={`${base}/contact`}>Lab contact</Link> page.
          </>
        )}{" "}
        As a small personal volunteer project, no data protection officer is required or appointed.
      </p>

      <h2 className="text-xl font-semibold">What we store</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>Your email address, to sign you in (and verify domain or invite-list eligibility when a lab restricts access) and to send sign-in codes, reminders, cancellation/move notices, loan updates, and seat offers.</li>
        <li>Your bookings: lab, unit, time, number of seats, optional teammate email addresses listed on a team booking (or your lab team membership when a lab enables teams), and when you booked or cancelled.</li>
        <li>Waitlist entries (which hardware, minimum seats, and session/time you want to be alerted about).</li>
        <li>When a lab enables hardware borrowing or long-term reservations: your loan/reservation request and assignment details (email, unit, requested/due dates, optional bench/purpose note). If you delete your account while a unit is still checked out to you, your email is cleared and the active loan is anonymised as &ldquo;Deleted account&rdquo; until staff mark the unit returned.</li>
        <li>For invite-only labs: the email addresses pasted into the lab&apos;s invite list by its administrators (names are dropped on import).</li>
        <li>Which labs you opened while signed in, so they appear under &ldquo;Your labs&rdquo; on the home page (remove them there any time). Without signing in, your browser remembers them on your device only.</li>
        <li>Cookies and local preferences: an essential sign-in session cookie, temporary cookies during sign-in (remembering your email and destination while you enter the 6-digit code), and functional preference cookies/local storage (theme, language, schedule view, and admin table preferences). No advertising or cross-site tracking cookies.</li>
        <li>Optional signed calendar feed URLs (<code>webcal://</code> / <code>.ics</code>, valid for 180 days) so your calendar app can stay in sync with your upcoming turns.</li>
        <li>For abuse protection and reliability: a one-way hash of your email or network address with a counter (deleted within a day), and anonymous error beacons (page path and error digest only — no personal data) if a page fails to load.</li>
        <li>
          For lab staff only: an optional job title and room. A staff member&apos;s email, title and room appear on the lab&apos;s
          contact page only if that person switches it on themselves, and disappear as soon as they switch it off.
        </li>
      </ul>
      <p>We do <b>not</b> store personal names, matriculation numbers, phone numbers, attendance, or grades (readable names shown on staff spreadsheets, lab-day sheets, or table cards are formatted on the fly from email addresses and never stored; optional staff messages sent when cancelling or moving a booking are delivered by email only and not stored in the database). Organisations requiring their own institutional data processing agreement can self-host the open-source LabTurns codebase.</p>

      <h2 className="text-xl font-semibold">Why (purpose and legal basis)</h2>
      <p>
        Only to organise access to limited shared lab hardware and sessions. The legal basis is providing the booking service you
        choose to use (Art. 6(1)(b) GDPR) and your consent where applicable (Art. 6(1)(a) GDPR), plus legitimate interest in abuse
        prevention and platform stability (Art. 6(1)(f) GDPR). You can stop using the platform or delete your account at any time.
      </p>

      <h2 className="text-xl font-semibold">Who can see it &amp; service providers</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>Other participants outside your team see only seat counts and team numbers, never who booked or other students&apos; email addresses. Members of the same lab team (or shared team booking) can see each other&apos;s email addresses inside My team and on their shared booking.</li>
        <li>Designated administrators of a lab can see that lab&apos;s bookings, teams, loans, invite list, and email addresses (and export offline sheets or printable table cards) to coordinate slots and help with problems. By default, platform operators have zero admin access to labs where they are not explicitly listed as staff; temporary 7-day support access is granted only when a lab administrator opts in (via Support or People &amp; access), expires automatically, and can be revoked immediately by either side.</li>
        <li>
          Service providers processing data on our behalf under data processing agreements (GDPR Art. 28):
          <b> Supabase</b> (database and authentication, hosted in Frankfurt, Germany),
          <b> Vercel</b> (website hosting, servers in Frankfurt, Germany, and cookieless, aggregated page-view and performance metrics with no cookies, cross-site tracking, or personal identifiers), and{" "}
          <b>{emailProvider}</b> (transactional email delivery for sign-in codes and notifications).
          Where a provider is US-based, any incidental third-country transfer is covered by the EU–US Data Privacy Framework
          and/or EU Standard Contractual Clauses (Art. 45, 46 GDPR).
        </li>
        {env.turnstileSiteKey() && (
          <li>
            <b>Cloudflare Turnstile</b> checks that a real person is submitting protected forms (sign-in, creating a lab, and opening
            a lab by code after repeated invalid attempts) to stop automated abuse. It processes technical data such as your IP
            address and browser details and sets no tracking cookies.
          </li>
        )}
        <li>
          <b>Optional contact channels:</b> the platform contact page (or a lab&apos;s optional contact note) may include a link to
          message via WhatsApp. No data is sent to WhatsApp unless you actively choose to open that link.
        </li>
      </ul>

      <h2 className="text-xl font-semibold">How long</h2>
      <p>
        Each lab configures automatic personal-data cleanup in one of two modes (
        {base ? (
          <>you can see the exact schedule for this lab on its <Link className="link" href={`${base}/me`}>My bookings</Link> page</>
        ) : (
          <>you can see the exact schedule for any lab on that lab&apos;s <b>My bookings</b> page</>
        )}
        ):
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          <b>Semester mode{retention?.mode === "semester" ? " (active for this lab)" : ""}:</b> once the lab&apos;s
          configured data-deletion date passes, all personal data for that lab (bookings, teammate links, lab teams,
          waitlist entries, invite lists, hardware loans, and lab memberships) is deleted automatically overnight and the lab is
          archived (or removed completely if a lab-deletion date is also set).
        </li>
        <li>
          <b>Rolling mode{retention?.mode === "rolling" ? ` (active for this lab — ${retention.days} days)` : ""}:</b>{" "}
          for ongoing labs, past bookings, expired waitlist entries, returned/declined/stale hardware loans, and inactive lab
          memberships are deleted automatically overnight a configured number of days after each session or loan ends, while
          the lab itself, its active teams, invite list, active loans, and staff list stay active until removed or returned.
        </li>
      </ul>
      <p>
        In both modes, accounts with no remaining data across any lab are deleted automatically after 30 days of inactivity.
        You can also delete your account immediately at any time from{" "}
        <Link className="link" href="/account#del-account">My account</Link>.
      </p>

      <h2 className="text-xl font-semibold">Your rights</h2>
      <p>
        You can ask for access, correction, or deletion of your data, restrict or object to processing, request data portability,
        and withdraw consent at any time via the{" "}
        <Link className="link" href="/contact">contact page</Link>. You also
        have the right to lodge a complaint with a data protection supervisory authority, in particular the{" "}
        <a className="link" href={operator.supervisoryAuthorityUrl} target="_blank" rel="noreferrer">
          {operator.supervisoryAuthorityName}
        </a>.
      </p>
    </article>
  );
}
