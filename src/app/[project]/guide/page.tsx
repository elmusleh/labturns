import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { BackLink } from "@/components/BackLink";
import { PrivateLabCard } from "@/components/LabAccessNotice";
import { getUser } from "@/lib/auth";
import { getLabAccess, getPublicSettings } from "@/lib/public";
import { sessionKindLabel, splitGroupName } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatRange, formatShortDay, formatWeekday } from "@/lib/time";
import { projectPath, requireProject } from "@/lib/project";

export const metadata: Metadata = { title: "Guide" };

type SessionPattern = {
  key: string;
  weekday: string;
  firstStart: string;
  count: number;
  kindLabel: string;
  time: string;
  room: string | null;
};

/** Summarizes distinct upcoming session patterns from actual scheduled sessions. */
function summarizeSessions(
  sessions: { starts_at: string; ends_at: string; kind: string; room: string | null }[],
  tz?: string | null,
): SessionPattern[] {
  const seen = new Map<string, SessionPattern>();
  for (const se of sessions) {
    const weekday = formatWeekday(se.starts_at, tz);
    const kindLabel = sessionKindLabel(se.kind);
    const time = formatRange(se.starts_at, se.ends_at, tz);
    const room = se.room?.trim() || null;
    const key = `${weekday}|${kindLabel.toLowerCase()}|${time}|${room ?? ""}`;
    const existing = seen.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      seen.set(key, { key, weekday, firstStart: se.starts_at, count: 1, kindLabel, time, room });
    }
  }
  return [...seen.values()];
}

function parseKeyPoints(raw: string | null | undefined): { title: string | null; body: string }[] {
  return (raw ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(":");
      if (idx > 0 && idx < 60) {
        return { title: line.slice(0, idx).trim(), body: line.slice(idx + 1).trim() };
      }
      return { title: null, body: line };
    });
}

/** Auto-links mentions of "Contact page" and "privacy notice" inside admin-authored FAQ answers. */
function renderFaqAnswer(text: string, base: string): ReactNode {
  const parts = text.split(/(Contact page|privacy notice)/gi);
  return parts.map((part, i) => {
    const lower = part.toLowerCase();
    if (lower === "contact page") return <Link key={i} className="link" href={`${base}/contact`}>{part}</Link>;
    if (lower === "privacy notice") return <Link key={i} className="link" href={`${base}/privacy`}>{part}</Link>;
    return part;
  });
}

/** Public guide: dynamic content driven by Admin (Settings, Hardware, Sessions) + /contact link. */
export default async function GuidePage() {
  const [base, project, user] = await Promise.all([projectPath(), requireProject(), getUser()]);
  const inviteOnly = project.access_mode === "invite_only";
  const access = inviteOnly && user ? await getLabAccess(project.id) : null;
  const invitedOk = !inviteOnly || Boolean(access && (access.staff || access.invited));
  if (inviteOnly && project.private_schedule && !invitedOk) {
    return <PrivateLabCard courseName={project.course_name} email={user?.email ?? null} returnTo={`${base}/guide`} />;
  }
  const admin = createAdminClient();
  const nowIso = new Date().toISOString();
  const [s, { data: hwRows }, { data: sessionRows }] = await Promise.all([
    getPublicSettings(),
    admin.from("lab_groups").select("id, name, sort, seats_per_turn, booking_mode, max_team_size, kits(id, available)").eq("project_id", project.id).order("sort"),
    admin
      .from("sessions")
      .select("starts_at, ends_at, kind, room")
      .eq("project_id", project.id)
      .eq("cancelled", false)
      .gt("ends_at", nowIso)
      .order("starts_at"),
  ]);

  const activeHw = (hwRows ?? [])
    .map((g) => {
      const units = ((g.kits as { available: boolean }[] | null) ?? []).filter((k) => k.available).length;
      const { name, labs } = splitGroupName(g.name);
      return {
        id: g.id,
        name,
        labs,
        units,
        seats: g.seats_per_turn,
        bookingMode: g.booking_mode === "team_unit" || g.booking_mode === "solo" ? g.booking_mode : g.seats_per_turn === 1 ? "solo" : "seats",
        maxTeamSize: g.max_team_size ?? 5,
      };
    })
    .filter((h) => h.units > 0);

  const sessionPatterns = summarizeSessions(sessionRows ?? [], project.timezone);
  const keyPoints = parseKeyPoints(s?.guide_key_points);
  const hasGoodToKnow =
    keyPoints.length > 0 ||
    Boolean(s?.max_upcoming_bookings) ||
    Boolean(s?.max_bookings_per_hardware) ||
    Boolean(s?.booking_window_days);

  return (
    <article className="flex max-w-3xl flex-col gap-6">
      <BackLink href={base} label="Back to schedule" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Guide</p>
        <h1 className="text-3xl font-extrabold">Booking the lab</h1>
        <p className="muted text-sm sm:text-base">
          {s?.guide_intro ?? "How to book hardware for your lab work, and the few rules that keep it fair."}
        </p>
      </header>

      {hasGoodToKnow && (
        <section aria-labelledby="key-points" className="card flex flex-col gap-2.5">
          <h2 id="key-points" className="text-lg font-semibold">Good to know</h2>
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            {keyPoints.map((p, i) => (
              <li key={i}>
                {p.title ? (
                  <>
                    <b>{p.title}:</b> <span className="muted">{p.body}</span>
                  </>
                ) : (
                  <span className="muted">{p.body}</span>
                )}
              </li>
            ))}
            {s?.max_upcoming_bookings && (
              <li>
                <b>Booking limit:</b>{" "}
                <span className="muted">
                  Up to {s.max_upcoming_bookings} upcoming {s.max_upcoming_bookings === 1 ? "booking" : "bookings"} at once (past sessions free up automatically).
                </span>
              </li>
            )}
            {s?.max_bookings_per_hardware && (
              <li>
                <b>Per-hardware limit:</b>{" "}
                <span className="muted">
                  Up to {s.max_bookings_per_hardware} upcoming {s.max_bookings_per_hardware === 1 ? "booking" : "bookings"} per hardware type at once (once finished, you can book that hardware again).
                </span>
              </li>
            )}
            {s?.booking_window_days && (
              <li>
                <b>Booking window:</b>{" "}
                <span className="muted">
                  Sessions open {s.booking_window_days} {s.booking_window_days === 1 ? "day" : "days"} in advance.
                </span>
              </li>
            )}
          </ul>
        </section>
      )}

      {s?.guide_extra_note && (
        <aside className="card border-accent/40 bg-accent-soft/45 flex flex-col gap-1.5" aria-labelledby="extra-note">
          <h2 id="extra-note" className="text-base font-semibold">Note from the coordinator</h2>
          <p className="whitespace-pre-line text-sm">{s.guide_extra_note}</p>
        </aside>
      )}

      {activeHw.length > 0 && (
        <section aria-labelledby="hardware" className="flex flex-col gap-3">
          <h2 id="hardware" className="text-xl font-semibold">Hardware in service</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {activeHw.map((h) => (
              <li key={h.id} className="card flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2">
                  <b className="text-base">{h.name}</b>
                  <span className="muted text-xs">
                    {h.units} {h.units === 1 ? "unit" : "units"} ·{" "}
                    {h.bookingMode === "team_unit"
                      ? `1 team (up to ${h.maxTeamSize}) per unit`
                      : h.bookingMode === "solo"
                        ? "1 person per unit"
                        : `${h.seats} per group · up to ${h.units * h.seats} people`}
                  </span>
                </div>
                {h.labs && <p className="muted text-sm">Used for: {h.labs}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="where" className="flex flex-col gap-3">
        <h2 id="where" className="text-xl font-semibold">Where and when</h2>
        {sessionPatterns.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {sessionPatterns.map((p) => (
              <li key={p.key}>
                <b>
                  {p.count > 1 ? `${p.weekday}s` : formatShortDay(p.firstStart, project.timezone)}
                  {p.kindLabel ? ` (${p.kindLabel})` : ""}:
                </b>{" "}
                {p.time}{p.room ? `, ${p.room}` : ""}.
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted text-sm">
            See the <Link className="link" href={base}>schedule</Link> for current session dates, times, and rooms.
          </p>
        )}
      </section>

      {(s?.guide_faqs.length ?? 0) > 0 && (
        <section aria-labelledby="faq" className="flex flex-col gap-3">
          <h2 id="faq" className="text-xl font-semibold">Questions</h2>
          {s!.guide_faqs.map((item, i) => (
            <details key={`${i}-${item.q}`} className="card">
              <summary className="cursor-pointer font-semibold">{item.q}</summary>
              <p className="muted mt-2 whitespace-pre-line">{renderFaqAnswer(item.a, base)}</p>
            </details>
          ))}
        </section>
      )}

      <section aria-labelledby="contact" className="card flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="contact" className="text-xl font-semibold">Problems or questions?</h2>
          <p className="muted text-sm">
            If the site doesn&apos;t work, or for sign-in issues and lab questions, reach out via the contact page.
          </p>
        </div>
        <Link className="btn-secondary btn-sm shrink-0" href={`${base}/contact`}>Open Contact page</Link>
      </section>
    </article>
  );
}
