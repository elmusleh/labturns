import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { CopyButton } from "@/components/CopyButton";
import { PLATFORM_NAME } from "@/lib/brand";
import { getOperator } from "@/lib/legal";

export const metadata: Metadata = { title: "Contact" };

/**
 * Site-wide contact for LabTurns itself (the operator): the platform, privacy and legal questions.
 * Not tied to any lab. Details come from the OPERATOR_* environment variables, so no personal
 * data lives in the public code. Questions about a lab's sessions go to that lab's "Lab contact".
 */
export default function PlatformContactPage() {
  const operator = getOperator();
  const email = operator.fallbackEmail;
  const phoneDigits = operator.phone.replace(/\D+/g, "");
  const whatsappHref = phoneDigits ? `https://wa.me/${phoneDigits}` : null;
  const telHref = operator.phone ? `tel:${operator.phone.replace(/\s+/g, "")}` : null;
  const address = [operator.street, operator.postalCity, operator.country].filter(Boolean);
  const configured = Boolean(email || operator.phone || address.length);

  return (
    <article className="flex max-w-3xl flex-col gap-8">
      <BackLink href="/" label="Back to Labs" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Contact</p>
        <h1 className="text-3xl font-extrabold">Contact {PLATFORM_NAME}</h1>
        <p className="muted">
          For questions about {PLATFORM_NAME} itself: the website, your account, privacy requests, or legal matters.{" "}
          {PLATFORM_NAME} is run by {operator.name} as an independent volunteer project.
        </p>
      </header>

      {configured ? (
        <section aria-labelledby="reach" className="flex flex-col gap-4">
          <h2 id="reach" className="sr-only">How to reach us</h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-5 border-y border-line py-5 sm:grid-cols-2">
            {email && (
              <div className="flex flex-col gap-1.5">
                <dt className="text-sm font-semibold">Email</dt>
                <dd className="flex flex-col items-start gap-2">
                  <a className="link break-all" href={`mailto:${email}`}>{email}</a>
                  <CopyButton text={email} label="Copy email" />
                </dd>
              </div>
            )}
            {operator.phone && whatsappHref && telHref && (
              <div className="flex flex-col gap-1.5">
                <dt className="text-sm font-semibold">WhatsApp &amp; phone</dt>
                <dd className="flex flex-col items-start gap-2">
                  <a className="link tabular-nums" href={telHref}>{operator.phone}</a>
                  <a className="btn-secondary btn-sm" href={whatsappHref} target="_blank" rel="noreferrer">Message on WhatsApp</a>
                </dd>
              </div>
            )}
            {address.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <dt className="text-sm font-semibold">Postal address</dt>
                <dd className="muted text-sm">
                  {operator.name}
                  {address.map((line) => (
                    <span key={line} className="block">{line}</span>
                  ))}
                </dd>
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <dt className="text-sm font-semibold">Availability</dt>
              <dd className="muted text-sm">A volunteer project: replies usually within a few days, often sooner.</dd>
            </div>
          </dl>
        </section>
      ) : (
        <p className="card muted text-sm">
          Contact details are in the <Link className="link" href="/impressum">legal notice</Link>.
          {process.env.NODE_ENV === "development" && " (Local preview: set the OPERATOR_* values in .env.local to show them here.)"}
        </p>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="which">
        <h2 id="which" className="text-xl font-semibold">Which contact is right for you?</h2>
        <ul className="flex flex-col gap-3 text-sm">
          <li className="card flex flex-col gap-1">
            <b>A lab&apos;s sessions, bookings or hardware</b>
            <span className="muted">
              Each lab has its own staff. Open the lab and choose <b className="text-fg">Lab contact</b> in the Account menu, or use the
              contact link in that lab&apos;s guide. {PLATFORM_NAME} can&apos;t change a lab&apos;s bookings.
            </span>
          </li>
          <li className="card flex flex-col gap-1">
            <b>Your data or account</b>
            <span className="muted">
              Write from the email address you sign in with and say what you need (a copy of your data, a correction, or deletion).
              You can also delete your account yourself under <Link className="link" href="/account">My account</Link>.
            </span>
          </li>
          <li className="card flex flex-col gap-1">
            <b>Something broken on the website, or an idea</b>
            <span className="muted">Tell us the page address and what you expected to happen. Screenshots help.</span>
          </li>
        </ul>
      </section>

      <p className="muted text-sm">
        Legal details are in the <Link className="link" href="/impressum">legal notice</Link>; how data is handled is in the{" "}
        <Link className="link" href="/privacy">privacy notice</Link>.
      </p>
    </article>
  );
}
