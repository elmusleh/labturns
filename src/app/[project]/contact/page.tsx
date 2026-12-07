import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { CopyButton } from "@/components/CopyButton";
import { getOperator } from "@/lib/legal";
import { projectPath } from "@/lib/project";
import { getPublicSettings } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Contact" };

/** Public contact page: coordinator email, phone/WhatsApp quick actions, and editable contact note. */
export default async function ContactPage() {
  const base = await projectPath();
  const s = await getPublicSettings();
  const operator = getOperator();
  const phoneDigits = operator.phone.replace(/\D+/g, "");
  const whatsappHref = phoneDigits ? `https://wa.me/${phoneDigits}` : null;
  const telHref = operator.phone ? `tel:${operator.phone.replace(/\s+/g, "")}` : null;
  // Only staff who chose to be listed, and only their email, title and room.
  const { data: staff } = s ? await (await createClient()).rpc("public_staff_contacts", { p_project_id: s.id }) : { data: [] };

  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <BackLink href={base} label="Back to schedule" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Contact</p>
        <h1 className="text-3xl font-extrabold">Get in touch</h1>
        <p className="muted">
          Questions about lab bookings, broken hardware, or schedule changes{s?.course_name ? ` for ${s.course_name}` : ""}.
        </p>
      </header>

      <section className="card flex flex-col gap-5" aria-labelledby="coord">
        <h2 id="coord" className="text-xl font-semibold">Project coordinator</h2>

        {operator.phone && whatsappHref && telHref && (
          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-sm font-semibold">WhatsApp &amp; phone (fastest for lab issues)</h3>
              <p className="muted text-xs">Send a quick message or voice note on WhatsApp if something breaks or isn&apos;t working during a session.</p>
            </div>
            <p className="font-mono text-sm select-all">{operator.phone}</p>
            <div className="flex flex-wrap gap-2">
              <a className="btn btn-sm" href={whatsappHref} target="_blank" rel="noreferrer">Message on WhatsApp</a>
              <a className="btn-secondary btn-sm" href={telHref}>Call</a>
              <CopyButton text={operator.phone} label="Copy number" />
            </div>
          </div>
        )}

        <div className={`flex flex-col gap-3${operator.phone ? " border-t border-line pt-4" : ""}`}>
          <h3 className="text-sm font-semibold">Email</h3>
          {s?.coordinator_email ? (
            <>
              <p className="font-mono text-sm select-all">{s.coordinator_email}</p>
              <div className="flex flex-wrap gap-2">
                <a className="btn-secondary btn-sm" href={`mailto:${s.coordinator_email}`}>Open email app</a>
                <CopyButton text={s.coordinator_email} label="Copy email" />
              </div>
            </>
          ) : (
            <p className="muted text-sm">No coordinator email has been configured yet.</p>
          )}
        </div>

        {s?.contact_note && (
          <div className="border-t border-line pt-4">
            <h3 className="text-sm font-semibold">Additional contact details</h3>
            <p className="mt-1 whitespace-pre-line text-sm">{s.contact_note}</p>
          </div>
        )}
      </section>

      {(staff ?? []).length > 0 && (
        <section className="card flex flex-col gap-3" aria-labelledby="staff">
          <div>
            <h2 id="staff" className="text-xl font-semibold">Lab staff</h2>
            <p className="muted text-sm">People who run this lab and agreed to be listed here.</p>
          </div>
          <ul className="flex flex-col divide-y divide-line">
            {(staff ?? []).map((m) => (
              <li key={m.email} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="font-semibold">{m.title ?? "Lab staff"}</p>
                  <p className="muted text-sm">
                    <a className="link break-all" href={`mailto:${m.email}`}>{m.email}</a>
                    {m.room ? ` · ${m.room}` : ""}
                  </p>
                </div>
                <CopyButton text={m.email} label="Copy email" />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card flex flex-col gap-2 text-sm" aria-labelledby="fallback">
        <h2 id="fallback" className="text-base font-semibold">Site not working during a session?</h2>
        <p className="muted">
          Booking is always voluntary — if anything goes wrong with the site, simply walk in to the lab room and use a free unit or join an open group.
        </p>
        <p>
          <Link className="link" href={`${base}/guide`}>Read the guide</Link> · <Link className="link" href={base}>Back to the schedule</Link>
        </p>
      </section>
    </article>
  );
}
