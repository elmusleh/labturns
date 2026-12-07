import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { CopyButton } from "@/components/CopyButton";
import { projectPath } from "@/lib/project";
import { getPublicSettings } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { formatRange, formatShortDay } from "@/lib/time";

export const metadata: Metadata = { title: "Lab contact" };

/**
 * This lab's contact page: its coordinator email and contact note (both set on Admin → Staff & contact)
 * and the staff who chose to be listed. LabTurns' own operator contact is the site-wide /contact page.
 */
/** Request time, read once per render outside the component body. */
function requestIso(): string {
  return new Date().toISOString();
}

export default async function ContactPage() {
  const base = await projectPath();
  const s = await getPublicSettings();
  // Only staff who chose to be listed, and only their email, title and room.
  const { data: listed } = s ? await (await createClient()).rpc("public_staff_contacts", { p_project_id: s.id }) : { data: [] };
  // The coordinator already has their own card above.
  const staff = (listed ?? []).filter((m) => m.email !== s?.coordinator_email?.toLowerCase());
  // The next few sessions (already public on the schedule): when and where staff are around.
  const { data: nextSessions } = s
    ? await createAdminClient()
        .from("sessions")
        .select("id, starts_at, ends_at, room, title")
        .eq("project_id", s.id)
        .eq("cancelled", false)
        .gt("ends_at", requestIso())
        .order("starts_at")
        .limit(3)
    : { data: [] };

  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <BackLink href={base} label="Back to schedule" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Lab contact</p>
        <h1 className="text-3xl font-extrabold">Contact this lab</h1>
        <p className="muted">
          Questions about lab bookings, broken hardware, or schedule changes{s?.course_name ? ` for ${s.course_name}` : ""}
          {s?.institution_name ? ` at ${s.institution_name}` : ""}.
        </p>
      </header>

      <section className="card flex flex-col gap-5" aria-labelledby="coord">
        <h2 id="coord" className="text-xl font-semibold">Coordinator</h2>

        <div className="flex flex-col gap-3">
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
            <h3 className="text-sm font-semibold">More ways to reach the lab</h3>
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

      {(nextSessions ?? []).length > 0 && (
        <section className="card flex flex-col gap-3" aria-labelledby="when">
          <div>
            <h2 id="when" className="text-xl font-semibold">Next lab sessions</h2>
            <p className="muted text-sm">The easiest time to ask in person.</p>
          </div>
          <ul className="flex flex-col divide-y divide-line text-sm">
            {(nextSessions ?? []).map((x) => (
              <li key={x.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2">
                <span className="font-semibold tabular-nums">
                  {formatShortDay(x.starts_at, s?.timezone)} · {formatRange(x.starts_at, x.ends_at, s?.timezone)}
                  {x.title ? <span className="muted font-normal"> · {x.title}</span> : null}
                </span>
                <span className="muted">{x.room ?? "Room not set"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card flex flex-col gap-3 text-sm" aria-labelledby="tips">
        <h2 id="tips" className="text-xl font-semibold">Before you write</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Say which day, time and group letter you booked, so staff can find it quickly.</li>
          <li>For broken hardware, include the unit&apos;s label (for example Cart 2) and what happened.</li>
          <li>
            You can cancel, move or change your own bookings any time in{" "}
            <Link className="link" href={`${base}/me`}>My bookings</Link>; no need to write for that.
          </li>
        </ul>
        <p>
          <Link className="link" href={`${base}/guide`}>Read the guide</Link> · <Link className="link" href={base}>See the schedule</Link>
        </p>
      </section>

      <section className="card flex flex-col gap-2 text-sm" aria-labelledby="fallback">
        <h2 id="fallback" className="text-base font-semibold">Site not working during a session?</h2>
        <p className="muted">
          Booking is always voluntary — if anything goes wrong with the site, simply walk in to the lab room and use a free unit or join an open group.
        </p>
      </section>
    </article>
  );
}
