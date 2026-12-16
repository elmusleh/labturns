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
  const address = [operator.street, operator.postalCity, operator.country].filter(Boolean).join(", ");
  const back = base ? { href: base, label: "Back to schedule" } : { href: "/", label: "Back to Labs" };
  const myHref = base ? `${base}/me` : "/account";
  const myLabel = base ? "My bookings" : "Account";

  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <BackLink href={back.href} label={back.label} />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Legal</p>
        <h1 className="text-3xl font-extrabold">Privacy notice</h1>
        <p className="muted text-sm">Last updated: {LEGAL_LAST_UPDATED}</p>
      </header>
      <p>
        This notice explains what {PLATFORM_NAME} stores about you and why. Using this platform is voluntary: you can always
        attend sessions as a walk-in without an account.
      </p>

      <h2 className="text-xl font-semibold">Who is responsible (controller)</h2>
      <p>
        {PLATFORM_NAME} is an independent, non-commercial volunteer platform operated by <b>{operator.name}</b>
        {address ? ` (${address})` : ""} to help participants organise shared lab or equipment sessions across projects.
        It is <b>not</b> operated by or on behalf of any university, institution, or teaching staff.
      </p>
      <p>
        For privacy questions or data requests,{" "}
        {base ? (
          <>
            reach out via the <Link className="link" href="/contact">contact page</Link> (full controller details are
            in the <Link className="link" href="/impressum">legal notice</Link>).
          </>
        ) : (
          <>
            use the contact details in the <Link className="link" href="/impressum">legal notice</Link>, or the contact page of
            the lab you use.
          </>
        )}{" "}
        As a small personal volunteer project, no data protection officer is required or appointed.
      </p>

      <h2 className="text-xl font-semibold">What we store</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>Your email address, to sign you in (and verify domain eligibility when a lab restricts domains) and to send sign-in codes, reminders, and seat offers.</li>
        <li>Your bookings: lab, kit, time, number of seats, whether others may join, optional teammate email addresses listed on a team booking (or your lab team membership when a lab enables teams), and when you booked or cancelled.</li>
        <li>Waitlist entries and sessions you marked as &quot;done as walk-in&quot;.</li>
        <li>Which labs you opened while signed in, so they appear under &quot;Your labs&quot; on the home page (remove them there any time). Without signing in, your browser remembers them on your device only.</li>
        <li>A sign-in cookie that keeps you logged in. No tracking or analytics cookies.</li>
        <li>For abuse protection, a one-way hash of your email and network address with a counter, deleted within a day.</li>
        <li>
          For lab staff only: an optional job title and room. A staff member&apos;s email, title and room appear on the lab&apos;s
          contact page only if that person switches it on themselves, and disappear as soon as they switch it off.
        </li>
      </ul>
      <p>We do <b>not</b> store personal names, matriculation numbers, phone numbers, attendance, or grades (readable names shown on staff spreadsheets or table cards are formatted on the fly from email addresses and never stored). Any optional teammate or team email links are automatically deleted on the same retention schedule as bookings. Organisations requiring their own institutional data processing agreement can self-host the open-source LabTurns codebase.</p>

      <h2 className="text-xl font-semibold">Why (purpose and legal basis)</h2>
      <p>
        Only to organise access to limited shared lab hardware. The legal basis is providing the booking service you choose to use
        (Art. 6(1)(b) GDPR) and your voluntary consent (Art. 6(1)(a) GDPR). You can stop using the platform or withdraw consent at
        any time without any disadvantage; walk-in access always remains possible.
      </p>

      <h2 className="text-xl font-semibold">Who can see it &amp; service providers</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>Other participants see only how many seats are taken, never who booked.</li>
        <li>The operator and designated project administrators can see bookings with email addresses, to coordinate slots and help with problems.</li>
        <li>
          Service providers processing data on our behalf under data processing agreements (GDPR Art. 28):
          <b> Supabase</b> (database and authentication, hosted in Frankfurt, Germany),
          <b> Vercel</b> (website hosting, servers in Frankfurt, Germany, and cookieless, aggregated page-view and performance metrics with no cookies, cross-site tracking, or personal identifiers), and
          <b> Namecheap</b> (transactional email delivery for sign-in codes and reminders, Stellar hosting in the EU).
          These providers are US-based companies; any incidental third-country transfer is covered by the EU–US Data Privacy
          Framework and/or EU Standard Contractual Clauses (Art. 45, 46 GDPR).
        </li>
        {env.turnstileSiteKey() && (
          <li>
            <b>Cloudflare Turnstile</b> checks that a real person is signing in, to stop bots sending sign-in emails. It runs only
            on the sign-in page and processes technical data such as your IP address and browser details; it sets no tracking cookies.
          </li>
        )}
        <li>
          <b>Optional contact channels:</b> the contact page may include an optional link to message a coordinator on WhatsApp.
          No data is sent to WhatsApp unless you actively choose to open that link.
        </li>
      </ul>

      <h2 className="text-xl font-semibold">How long</h2>
      <p>
        Each lab configures automatic personal-data cleanup in one of two modes (you can see the exact schedule for a lab on
        its <Link className="link" href={myHref}>{myLabel}</Link> page):
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          <b>Semester mode{retention?.mode === "semester" ? " (active for this lab)" : ""}:</b> once the lab&apos;s
          configured data-deletion date passes, all personal data for that lab (bookings, teammate links, lab team rosters,
          waitlist entries, walk-in marks, and lab membership) is deleted automatically overnight and the lab is archived
          (or removed completely if a lab-deletion date is also set).
        </li>
        <li>
          <b>Rolling mode{retention?.mode === "rolling" ? ` (active for this lab — ${retention.days} days)` : ""}:</b>{" "}
          for ongoing labs, past bookings, expired waitlist entries, walk-in marks, and inactive lab memberships are deleted
          automatically overnight a configured number of days after each session ends, while the lab itself stays active.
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
