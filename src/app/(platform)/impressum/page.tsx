import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { PLATFORM_NAME } from "@/lib/brand";
import { getOperator, LEGAL_LAST_UPDATED } from "@/lib/legal";
import { projectHref } from "@/lib/paths";
import { getProjectSlug } from "@/lib/project";
import { getPublicSettings } from "@/lib/public";

export const metadata: Metadata = { title: "Legal notice (Impressum)" };

/** Platform-level legal notice under German law (§ 18(2) MStV). Non-commercial volunteer project. */
export default async function ImpressumPage() {
  const [slug, s] = await Promise.all([getProjectSlug(), getPublicSettings()]);
  const operator = getOperator();
  // The operator's own address; a lab's coordinator is that lab's contact, not the platform's.
  const contactEmail = operator.fallbackEmail || s?.coordinator_email?.trim() || "";

  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <BackLink href="/" label="Back to Labs" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Legal</p>
        <h1 className="text-3xl font-extrabold">Legal notice (Impressum)</h1>
        <p className="muted text-sm">Information in accordance with § 18(2) MStV (Germany).</p>
        <p className="muted text-xs">Last updated: {LEGAL_LAST_UPDATED}</p>
      </header>

      <h2 className="text-xl font-semibold">Operator &amp; responsible person</h2>
      <p>
        {PLATFORM_NAME} is an independent, non-commercial volunteer project operated by a student to help organise access to
        shared lab sessions. It is <b>not</b> an official website of, affiliated with, operated by, or endorsed by any university,
        teaching staff, or commercial business.
      </p>
      <address className="not-italic leading-relaxed">
        <p className="font-semibold">{operator.name}</p>
        {operator.street && <p>{operator.street}</p>}
        {operator.postalCity && <p>{operator.postalCity}</p>}
        {operator.country && <p>{operator.country}</p>}
      </address>

      <h2 className="text-xl font-semibold">Contact</h2>
      <ul className="list-disc space-y-1 pl-5">
        {contactEmail && (
          <li>
            Email: <a className="link" href={`mailto:${contactEmail}`}>{contactEmail}</a>
          </li>
        )}
        {operator.phone && (
          <li>
            Telephone: <a className="link" href={`tel:${operator.phone.replace(/\s+/g, "")}`}>{operator.phone}</a>
          </li>
        )}
      </ul>
      <p className="muted text-sm">
        More ways to reach us, and which contact fits your question, are on the{" "}
        <Link className="link" href="/contact">contact page</Link>. Questions about a lab&apos;s sessions go to that lab&apos;s own
        Lab contact.
      </p>

      <h2 className="text-xl font-semibold">Editorial responsibility</h2>
      <p>
        Responsible for content pursuant to § 18(2) MStV: {operator.name}, address as stated above.
      </p>

      <h2 className="text-xl font-semibold">Privacy &amp; terms</h2>
      <p>
        Details on personal data processing are in the{" "}
        <Link className="link" href={projectHref(slug, "/privacy")}>privacy notice</Link>. Rules for using the platform are in the{" "}
        <Link className="link" href={projectHref(slug, "/terms")}>terms of use</Link>.
      </p>
    </article>
  );
}
