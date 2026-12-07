import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { CopyButton } from "@/components/CopyButton";
import { PLATFORM_NAME } from "@/lib/brand";
import { getOperator } from "@/lib/legal";

export const metadata: Metadata = { title: "Contact" };

/**
 * Site-wide contact for LabTurns itself (the operator): the platform, legal and privacy questions.
 * Not tied to any lab. Questions about a lab's sessions go to that lab's own "Lab contact" page.
 */
export default function PlatformContactPage() {
  const operator = getOperator();
  const email = operator.fallbackEmail;
  const phoneDigits = operator.phone.replace(/\D+/g, "");
  const whatsappHref = phoneDigits ? `https://wa.me/${phoneDigits}` : null;
  const telHref = operator.phone ? `tel:${operator.phone.replace(/\s+/g, "")}` : null;

  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <BackLink href="/" label="Back to Labs" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Contact</p>
        <h1 className="text-3xl font-extrabold">Contact {PLATFORM_NAME}</h1>
        <p className="muted">
          For questions about {PLATFORM_NAME} itself: the website, your account, privacy requests, or legal matters.
        </p>
      </header>

      <section className="card flex flex-col gap-2 border-accent/30 bg-accent-soft/40 text-sm" aria-labelledby="lab-q">
        <h2 id="lab-q" className="text-base font-semibold">A question about a lab&apos;s sessions or bookings?</h2>
        <p className="muted">
          Each lab has its own staff. Open the lab, then choose <b className="text-fg">Lab contact</b> in the Account menu, or
          use the contact link in that lab&apos;s guide.
        </p>
      </section>

      <section className="card flex flex-col gap-5" aria-labelledby="operator">
        <div>
          <h2 id="operator" className="text-xl font-semibold">Operator</h2>
          <p className="muted text-sm">{operator.name}</p>
        </div>

        {email ? (
          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold">Email</h3>
            <p className="font-mono text-sm select-all">{email}</p>
            <div className="flex flex-wrap gap-2">
              <a className="btn-secondary btn-sm" href={`mailto:${email}`}>Open email app</a>
              <CopyButton text={email} label="Copy email" />
            </div>
          </div>
        ) : (
          <p className="muted text-sm">See the <Link className="link" href="/impressum">legal notice</Link> for contact details.</p>
        )}

        {operator.phone && whatsappHref && telHref && (
          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <h3 className="text-sm font-semibold">WhatsApp &amp; phone</h3>
            <p className="font-mono text-sm select-all">{operator.phone}</p>
            <div className="flex flex-wrap gap-2">
              <a className="btn-secondary btn-sm" href={whatsappHref} target="_blank" rel="noreferrer">Message on WhatsApp</a>
              <a className="btn-secondary btn-sm" href={telHref}>Call</a>
              <CopyButton text={operator.phone} label="Copy number" />
            </div>
          </div>
        )}
      </section>

      <p className="muted text-sm">
        Legal details are in the <Link className="link" href="/impressum">legal notice</Link>; how data is handled is in the{" "}
        <Link className="link" href="/privacy">privacy notice</Link>.
      </p>
    </article>
  );
}
