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
        <li>Anyone with a valid email address can sign in to browse, test, or create a lab. Each lab administrator decides whether their lab is open to any email address, restricted to specific organisation domains, or limited to an invite list.</li>
        <li>Each lab administrator is responsible for their own lab&apos;s schedule, rules, hardware loan terms, and participant communication. Institutions that require a formal data processing agreement (AVV / DPA) should self-host the open-source application.</li>
        <li>Each lab sets whether booking is voluntary (walk-ins welcome) or required. In all cases, on-site instructions from lab or teaching staff take precedence.</li>
        <li>Book only seats you intend to use, and cancel or free them if your plans change. Add teammates to a lab team or booking only with their agreement, and return any borrowed hardware according to the lab&apos;s instructions.</li>
        <li>Do not attempt to bypass booking or team limits, sign in as someone else, or disrupt the platform. Lab administrators may cancel bookings or remove team members that break these rules.</li>
      </ul>

      <h2 className="text-xl font-semibold">Availability &amp; liability</h2>
      <p>
        The platform is provided as is, free of charge, with no guarantee of uninterrupted availability. Sessions, hardware, and
        bookings may change — for example if equipment goes out of service or a session is cancelled; affected participants are
        notified by email. If the platform is unavailable during a session, check directly with lab staff on site.
      </p>
      <p>
        As a free volunteer service, liability is limited to intent and gross negligence (as well as mandatory statutory liability
        for injury to life, body, or health) to the extent permitted by law.
      </p>

      <h2 className="text-xl font-semibold">Data retention &amp; lab lifecycle</h2>
      <p>
        Only your email address and booking, team, waitlist, or hardware-loan data are stored. Each lab configures automatic
        cleanup in either <b>Semester mode</b> (all personal data deleted after a set date and the lab archived or deleted) or{" "}
        <b>Rolling mode</b> (past bookings, expired waitlists, and finished loans deleted a set number of days after they end while
        the lab stays active).{" "}
        {base ? (
          <>You can view the exact cleanup schedule for this lab on <Link className="link" href={`${base}/me`}>My bookings</Link>.</>
        ) : (
          <>You can view the exact cleanup schedule for any lab on its <b>My bookings</b> page.</>
        )}{" "}
        You can also delete your account and all your data immediately at any time from{" "}
        <Link className="link" href="/account#del-account">My account</Link>. Full details are in the{" "}
        <Link className="link" href={privacyHref}>privacy notice</Link>.
      </p>

      <h2 className="text-xl font-semibold">Changes</h2>
      <p className="muted">These terms apply across all labs on {PLATFORM_NAME} and may be updated when needed. The current version is always shown on this page.</p>
    </article>
  );
}
