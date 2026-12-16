import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { CopyButton } from "@/components/CopyButton";
import { Icon, type IconName } from "@/components/Icon";
import { PLATFORM_NAME } from "@/lib/brand";
import { getOperator, getRepoUrl } from "@/lib/legal";

export const metadata: Metadata = { title: "Contact" };

/**
 * Site-wide contact for LabTurns itself (the operator): the website as a whole, accounts, privacy and
 * legal questions. Not tied to any lab. Details come from the OPERATOR_* environment variables, so no
 * personal data lives in the public code. A lab's sessions are that lab's "Lab contact".
 */
export default function PlatformContactPage() {
  const operator = getOperator();
  const repoUrl = getRepoUrl();
  const email = operator.fallbackEmail;
  const phoneDigits = operator.phone.replace(/\D+/g, "");
  const whatsappHref = phoneDigits ? `https://wa.me/${phoneDigits}` : null;
  const telHref = operator.phone ? `tel:${operator.phone.replace(/\s+/g, "")}` : null;
  const hasPhone = Boolean(operator.phone && whatsappHref && telHref);

  const routes: {
    icon: IconName;
    title: string;
    text: string;
    actions: { label: string; href: string; external?: boolean }[];
  }[] = [
    {
      icon: "calendar",
      title: "A lab's sessions or bookings",
      text: `Each lab has its own staff. Open the lab and choose Lab contact in the menu or footer. ${PLATFORM_NAME} can't change a lab's bookings.`,
      actions: [{ label: "Find your lab", href: "/" }],
    },
    {
      icon: "user",
      title: "Your data or account",
      text: "Write from the address you sign in with and say what you need: a copy, a correction, or deletion. Or manage it yourself.",
      actions: [{ label: "Open My account", href: "/account" }],
    },
    {
      icon: "help",
      title: "A website problem or an idea",
      text: repoUrl
        ? "Open a GitHub issue for bugs or feature ideas so they are easy to track, or email us with the page address and a screenshot."
        : "Email us with the page address and a screenshot so we can look into it.",
      actions: [
        ...(repoUrl ? [{ label: "Report on GitHub", href: `${repoUrl}/issues/new`, external: true }] : []),
        ...(email ? [{ label: "Email us", href: `mailto:${email}` }] : []),
      ],
    },
  ];

  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <BackLink href="/" label="Back to Labs" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Contact</p>
        <h1 className="text-3xl font-extrabold">Get in touch</h1>
        <p className="muted">
          Questions about {PLATFORM_NAME} as a whole: the website, your account, privacy, or legal matters.
        </p>
      </header>

      <section className="card flex flex-col gap-5" aria-labelledby="site-contact">
        <div>
          <h2 id="site-contact" className="text-xl font-semibold">Website contact</h2>
          <p className="muted text-sm">
            {PLATFORM_NAME} is an independent volunteer project run by {operator.name}. For a specific lab, use that lab&apos;s Lab contact.
          </p>
        </div>

        {hasPhone && (
          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-sm font-semibold">WhatsApp &amp; phone (fastest)</h3>
              <p className="muted text-xs">A short message or voice note on WhatsApp usually gets the quickest reply.</p>
            </div>
            <p className="font-mono text-sm select-all">{operator.phone}</p>
            <div className="flex flex-wrap gap-2">
              <a className="btn btn-sm" href={whatsappHref!} target="_blank" rel="noreferrer">Message on WhatsApp</a>
              <a className="btn-secondary btn-sm" href={telHref!}>Call</a>
              <CopyButton text={operator.phone} label="Copy number" />
            </div>
          </div>
        )}

        <div className={`flex flex-col gap-3${hasPhone ? " border-t border-line pt-4" : ""}`}>
          <h3 className="text-sm font-semibold">Email</h3>
          {email ? (
            <>
              <p className="break-all font-mono text-sm select-all">{email}</p>
              <div className="flex flex-wrap gap-2">
                <a className="btn-secondary btn-sm" href={`mailto:${email}`}>Open email app</a>
                <CopyButton text={email} label="Copy email" />
              </div>
            </>
          ) : (
            <p className="muted text-sm">
              See the <Link className="link" href="/impressum">legal notice</Link>.
              {process.env.NODE_ENV === "development" && " (Local preview: set the OPERATOR_* values in .env.local to show them here.)"}
            </p>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="which">
        <h2 id="which" className="text-xl font-semibold">Which contact is right for you?</h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {routes.map((r) => (
            <li key={r.title} className="card flex flex-col gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent">
                <Icon name={r.icon} className="h-5 w-5" />
              </span>
              <div className="flex flex-1 flex-col gap-1">
                <h3 className="font-semibold leading-snug">{r.title}</h3>
                <p className="muted text-sm">{r.text}</p>
              </div>
              {r.actions.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  {r.actions.map((a) =>
                    a.external ? (
                      <a
                        key={a.label}
                        className="link text-sm font-semibold"
                        href={a.href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {a.label} →
                      </a>
                    ) : (
                      <Link key={a.label} className="link text-sm font-semibold" href={a.href}>
                        {a.label} →
                      </Link>
                    ),
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}
