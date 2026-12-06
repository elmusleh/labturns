import type { Metadata } from "next";
import Link from "next/link";
import { Flash } from "@/components/Flash";
import { HumanCheckButton } from "@/components/HumanCheckButton";
import { Icon } from "@/components/Icon";
import { Pagination } from "@/components/Pagination";
import { PasteButton } from "@/components/PasteButton";
import { RecentProjects } from "@/components/RecentProjects";
import { ShareLabButton } from "@/components/ShareLabButton";
import { SubmitButton } from "@/components/SubmitButton";
import { getUser } from "@/lib/auth";
import { PLATFORM_NAME } from "@/lib/brand";
import { env } from "@/lib/env";
import { projectHref } from "@/lib/paths";
import { listProjects, type ProjectListItem } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatShortDay } from "@/lib/time";
import { getClientIp, getOpenLabMissCount, hasServerTurnstile, OPEN_LAB_CHALLENGE_THRESHOLD } from "@/lib/turnstile";
import { openProjectByCode, removeMyProject } from "./actions";

export const metadata: Metadata = {
  title: { absolute: `${PLATFORM_NAME} · Open-source university lab booking` },
  description:
    "Lightweight, open-source web app for university lab booking — shared hardware kits, equipment turns, or visit-only sessions. Passwordless email sign-in, team seat claiming, waitlists, and GDPR auto-cleanup.",
  alternates: { canonical: "/" },
  keywords: [
    "university lab booking",
    "shared hardware scheduling",
    "equipment reservation",
    "lab visit scheduling",
    "teaching lab scheduler",
    "open source lab booking",
    "GDPR lab scheduling",
  ],
  robots: { index: true, follow: true },
  openGraph: {
    title: `${PLATFORM_NAME} · Open-source university lab booking`,
    description:
      "Schedule shared university lab hardware, equipment turns, or visit-only sessions for teams and solo students — free, MIT-licensed, and privacy-minimal by design.",
    type: "website",
    url: "/",
  },
};

const STATUS_BADGE: Partial<Record<ProjectListItem["status"], string>> = {
  closed: "Paused",
  draft: "Draft",
};

/**
 * Platform home: one clean place to open a lab by code, create a new lab,
 * and access every lab you belong to or administer (single source of truth).
 * Platform admins & account settings live in /account; lab deletion lives in Admin → Settings.
 */
export default async function PlatformHome({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const [user, projects] = await Promise.all([getUser(), listProjects()]);
  const admin = createAdminClient();
  const email = user?.email.toLowerCase() ?? "";
  const none = Promise.resolve({ data: [] as { project_id: string }[] });
  const [{ data: staffRows }, { data: memberRows }, { data: bookingRows }] = await Promise.all([
    user ? admin.from("project_staff").select("project_id").eq("email", email) : none,
    user ? admin.from("project_members").select("project_id").eq("user_id", user.id) : none,
    user ? admin.from("bookings").select("project_id").eq("user_id", user.id).eq("status", "active") : none,
  ]);
  const staffOf = new Set((staffRows ?? []).map((r) => r.project_id));
  const memberOf = new Set((memberRows ?? []).map((r) => r.project_id));
  const bookedIn = new Set((bookingRows ?? []).map((r) => r.project_id));
  const canManage = (id: string) => Boolean(user?.isPlatformAdmin) || staffOf.has(id);

  // Single deduplicated list of active labs the user has opened, booked in, or administers.
  const yourLabs = projects
    .filter((p) => p.status !== "archived")
    .filter((p) => memberOf.has(p.id) || bookedIn.has(p.id) || canManage(p.id))
    .filter((p) => p.status !== "draft" || canManage(p.id))
    .sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || a.course_name.localeCompare(b.course_name));

  const PAGE_SIZE = 6;
  const totalPages = Math.max(1, Math.ceil(yourLabs.length / PAGE_SIZE));
  const rawPage = Number(typeof sp.page === "string" ? sp.page : "1");
  const currentPage = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, totalPages) : 1;
  const pagedLabs = yourLabs.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const typedCode = typeof sp.code === "string" ? sp.code.slice(0, 60) : "";
  const { hits: openMisses } = await getOpenLabMissCount(await getClientIp());
  const openTurnstileSiteKey =
    openMisses >= OPEN_LAB_CHALLENGE_THRESHOLD && hasServerTurnstile() ? env.turnstileSiteKey() : undefined;

  const siteUrl = env.siteUrl().replace(/\/+$/, "");
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: PLATFORM_NAME,
      applicationCategory: "EducationalApplication",
      operatingSystem: "Web",
      isAccessibleForFree: true,
      license: "https://opensource.org/licenses/MIT",
      url: `${siteUrl}/`,
      codeRepository: "https://github.com/elmusleh/labturns",
      description:
        "Open-source web application for scheduling shared university teaching-lab hardware and equipment turns with passwordless domain sign-in, team seat claiming, waitlists, and automatic GDPR data cleanup.",
      offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "What is LabTurns used for?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "LabTurns schedules shared university teaching-lab hardware, equipment turns, and visit-only sessions so students can see free capacity and reserve seats alone or as a team, supporting both voluntary and required lab booking policies.",
          },
        },
        {
          "@type": "Question",
          name: "How does LabTurns protect student privacy under GDPR?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "LabTurns stores only email addresses and booking slots—never names, matriculation numbers, or grades. Other students see only seat counts, and personal data purges automatically after the semester.",
          },
        },
        {
          "@type": "Question",
          name: "How is LabTurns different from NEMO, LibreBooking, or Moodle Scheduler?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Unlike heavy cleanroom suites (NEMO, OpenIRIS) or legacy PHP schedulers (LibreBooking), LabTurns runs on free tiers with passwordless domain OTP, team QR seat-claiming links, smart bench packing, and automatic post-semester data deletion.",
          },
        },
      ],
    },
  ];

  const returningWithLabs = Boolean(user && yourLabs.length > 0);

  const openOrCreateSection = (
    <section aria-labelledby="open-title" className="flex flex-col gap-4">
      {!returningWithLabs ? (
        <>
          <p className="eyebrow">Lab session booking</p>
          <h1 id="open-title" className="text-4xl font-extrabold tracking-tight sm:text-5xl">Open or create a lab</h1>
          <p className="muted max-w-2xl text-base sm:text-lg">
            Book shared lab hardware and visit slots for your course, or run your own lab schedule.
          </p>
        </>
      ) : (
        <div className="flex flex-col gap-1">
          <h2 id="open-title" className="text-2xl font-extrabold">Open or create a lab</h2>
          <p className="muted text-sm">
            Join another lab with its code or link, or start a new schedule.
          </p>
        </div>
      )}

      <div className="card flex flex-col gap-5">
        <form id="open-project" action={openProjectByCode} className="flex flex-col gap-2">
          <label className="label" htmlFor="code">Have a lab code or link?</label>
          <div className="flex items-stretch gap-2">
            <input
              id="code"
              name="code"
              required
              maxLength={300}
              defaultValue={typedCode}
              className="field min-w-0 grow font-mono"
              placeholder="rob-101-f26"
              aria-describedby="code-hint"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            <PasteButton targetId="code" />
            {openTurnstileSiteKey ? (
              <HumanCheckButton
                siteKey={openTurnstileSiteKey}
                pendingLabel="…"
                className="btn shrink-0 !w-11 !px-0"
                ariaLabel="Open lab"
                title="Open lab"
              >
                <Icon name="arrowRight" className="h-5 w-5" />
              </HumanCheckButton>
            ) : (
              <SubmitButton
                pendingLabel="…"
                className="btn shrink-0 !w-11 !px-0"
                ariaLabel="Open lab"
                title="Open lab"
              >
                <Icon name="arrowRight" className="h-5 w-5" />
              </SubmitButton>
            )}
          </div>
          <p id="code-hint" className="muted text-xs">
            No code? Type <code className="font-mono text-fg">demo</code> or{" "}
            <Link href="/demo" className="link">open a sandbox</Link>.
          </p>
        </form>

        <div className="flex items-center gap-3" aria-hidden="true">
          <span className="h-px flex-1 bg-line" />
          <span className="muted text-xs font-semibold uppercase tracking-wider">or</span>
          <span className="h-px flex-1 bg-line" />
        </div>

        <div className="flex flex-col items-center gap-2 text-center">
          <p className="muted text-xs">Running a course or workshop?</p>
          <Link href={user ? "/new" : "/login?next=%2Fnew"} className="btn w-full sm:w-auto sm:min-w-52">
            <Icon name="plus" />
            Create a lab
          </Link>
        </div>
      </div>

      {!returningWithLabs && (
        <p className="muted text-center text-xs">
          Passwordless sign-in · Stores only your email and bookings · Open source (MIT)
        </p>
      )}
    </section>
  );

  const yourLabsSection = (
    <section id="your-labs" aria-labelledby="yours-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {returningWithLabs ? (
            <h1 id="yours-title" className="text-3xl font-extrabold tracking-tight sm:text-4xl">Your labs</h1>
          ) : (
            <h2 id="yours-title" className="text-2xl font-extrabold">Your labs</h2>
          )}
          {user && (
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
              {yourLabs.length}
            </span>
          )}
        </div>
        {!user && <Link href="/login" className="link text-sm">Sign in to sync across devices</Link>}
      </div>

      {!user ? (
        <RecentProjects />
      ) : yourLabs.length === 0 ? (
        <div className="card flex flex-col items-start gap-2 border-dashed bg-surface-muted/40">
          <div className="flex items-center gap-2 text-sm font-semibold text-fg">
            <Icon name="calendar" className="h-4 w-4 text-muted" />
            No labs yet
          </div>
          <p className="muted text-sm">
            Labs you open, book in, or administer will appear here. Enter a lab code or link above,{" "}
            <Link href="/demo" className="link">launch a demo sandbox</Link>, or click{" "}
            <Link href="/new" className="link">Create a lab</Link> to start your own schedule.
          </p>
        </div>
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2">
            {pagedLabs.map((p) => {
              const manages = canManage(p.id);
              const hasBookings = bookedIn.has(p.id);
              return (
                <li key={p.id} className="card flex flex-col justify-between gap-4 !p-4">
                  <div className="flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={projectHref(p.project_slug)} className="min-w-0 no-underline hover:text-accent">
                        <span className="block font-semibold">{p.course_name}</span>
                        <span className="muted block text-xs">
                          <span className="font-mono">{p.project_slug}</span>
                          {p.term_label ? ` · ${p.term_label}` : ""}
                        </span>
                      </Link>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {manages && (
                          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                            Admin
                          </span>
                        )}
                        {STATUS_BADGE[p.status] && (
                          <span className="rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-semibold text-warn">
                            {STATUS_BADGE[p.status]}
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="muted flex items-center gap-1.5 text-sm">
                      <Icon name="calendar" />
                      {p.next_session_at ? <>Next session {formatShortDay(p.next_session_at)}</> : "No upcoming sessions"}
                      {hasBookings && <span className="ml-auto text-xs font-semibold text-good">Booked</span>}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
                    <Link href={projectHref(p.project_slug)} className="btn btn-sm">Open</Link>
                    {hasBookings && (
                      <Link href={projectHref(p.project_slug, "/me")} className="btn-secondary btn-sm">My bookings</Link>
                    )}
                    {manages && (
                      <Link href={projectHref(p.project_slug, "/admin")} className="btn-secondary btn-sm">Admin</Link>
                    )}
                    <ShareLabButton
                      slug={p.project_slug}
                      name={p.course_name}
                      term={p.term_label}
                      status={p.status}
                      siteUrl={env.siteUrl()}
                      variant="icon"
                    />
                    {memberOf.has(p.id) && !manages && (
                      <form action={removeMyProject} className="ml-auto">
                        <input type="hidden" name="projectId" value={p.id} />
                        <button type="submit" className="muted text-xs underline-offset-2 hover:underline">Remove</button>
                      </form>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <Pagination
            page={currentPage}
            totalPages={totalPages}
            hrefFor={(p) => (p === 1 ? "/#your-labs" : `/?page=${p}#your-labs`)}
            label="Your labs pages"
          />
        </>
      )}
    </section>
  );

  return (
    <div className="flex flex-col gap-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      {returningWithLabs ? (
        <>
          <Flash ok={sp.ok} error={sp.error} />
          {yourLabsSection}
          {openOrCreateSection}
        </>
      ) : (
        <>
          <div className="flex flex-col gap-4">
            {openOrCreateSection}
            <Flash ok={sp.ok} error={sp.error} />
          </div>
          {yourLabsSection}
        </>
      )}
    </div>
  );
}
