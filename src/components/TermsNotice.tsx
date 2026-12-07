import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { PLATFORM_NAME } from "@/lib/brand";
import { getOperator, LEGAL_LAST_UPDATED } from "@/lib/legal";

/**
 * Shared Terms of use body used both at the site-wide `/terms` route and inside a lab at `/[project]/terms`.
 */
export function TermsNotice({ base }: { base: string | null }) {
  const operator = getOperator();
  const backHref = base ?? "/";
  const backLabel = base ? "Back to schedule" : "Back to Labs";
  const meHref = base ? `${base}/me` : "/account";
  const meLabel = base ? "My bookings" : "My account";
  const privacyHref = base ? `${base}/privacy` : "/privacy";

  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <BackLink href={backHref} label={backLabel} />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Legal</p>
        <h1 className="text-3xl font-extrabold">Terms of use</h1>
        <p className="muted text-sm">Last updated: {LEGAL_LAST_UPDATED}</p>
      </header>

      <h2 className="text-xl font-semibold">Who runs this platform</h2>
      <p>
        {PLATFORM_NAME} is an independent, free, non-commercial volunteer platform operated by {operator.name} (
        <Link className="link" href="/impressum">legal notice</Link>) to help participants coordinate access to shared lab or
        equipment sessions across projects. It is <b>not</b> affiliated with, operated by, or endorsed by any university,
        institution, or teaching staff. Questions can be sent via the{" "}
        <Link className="link" href="/contact">contact page</Link>.
      </p>

      <h2 className="text-xl font-semibold">Use of the platform</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>Anyone with a valid email address can sign in to browse, test, or create a lab. Each lab administrator decides whether their lab is open to any email address or restricted to specific organisation domains.</li>
        <li>Each lab administrator is responsible for their own lab&apos;s schedule, rules, and participant communication. Institutions that require a formal data processing agreement (AVV / DPA) should self-host the open-source application.</li>
        <li>Booking is completely voluntary and provides organisational priority only. Walk-in access remains possible, and on-site instructions from lab or teaching staff always take precedence.</li>
        <li>Book only seats you intend to use, and cancel or free them if your plans change. Book for teammates only with their agreement.</li>
        <li>Do not attempt to bypass booking limits, sign in as someone else, or disrupt the platform. Lab administrators may cancel bookings that break these rules.</li>
      </ul>

      <h2 className="text-xl font-semibold">Availability &amp; liability</h2>
      <p>
        The platform is provided as is, free of charge, with no guarantee of uninterrupted availability. Sessions, hardware, and
        bookings may change — for example if equipment goes out of service or a session is cancelled; affected participants are
        notified by email. If the platform is unavailable, simply walk in.
      </p>
      <p>
        As a free volunteer service, liability is limited to intent and gross negligence (as well as mandatory statutory liability
        for injury to life, body, or health) to the extent permitted by law.
      </p>

      <h2 className="text-xl font-semibold">Data retention &amp; lab lifecycle</h2>
      <p>
        Only your email address and booking data are stored. Each lab has its own automatic deletion schedule configured by
        its lab administrator — you can view the exact cleanup date and countdown for your lab on{" "}
        <Link className="link" href={meHref}>{meLabel}</Link>. Once that date passes, all personal data for the lab is
        deleted automatically and the lab is archived (or removed completely if a lab-deletion date is also set). You can
        also delete your account and all your data immediately at any time from{" "}
        <Link className="link" href="/account#del-account">My account</Link>. Full details are in the{" "}
        <Link className="link" href={privacyHref}>privacy notice</Link>.
      </p>

      <h2 className="text-xl font-semibold">Changes</h2>
      <p className="muted">These terms apply across all labs on {PLATFORM_NAME} and may be updated when needed. The current version is always shown on this page.</p>
    </article>
  );
}
