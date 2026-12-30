import type { Metadata } from "next";
import Link from "next/link";
import { Flash } from "@/components/Flash";
import { HumanCheckButton } from "@/components/HumanCheckButton";
import { Icon } from "@/components/Icon";
import { HeroPreview } from "@/components/home/HeroPreview";
import { LandingStory } from "@/components/home/LandingStory";
import { NextTurns, type NextTurn } from "@/components/home/NextTurns";
import { LabPager } from "@/components/LabPager";
import { PasteButton } from "@/components/PasteButton";
import { RecentProjects } from "@/components/RecentProjects";
import { ShareLabButton } from "@/components/ShareLabButton";
import { SubmitButton } from "@/components/SubmitButton";
import { getUser } from "@/lib/auth";
import { PLATFORM_NAME } from "@/lib/brand";
import { env } from "@/lib/env";
import { getRepoUrl } from "@/lib/legal";
import { projectHref } from "@/lib/paths";
import { listProjects, type ProjectListItem } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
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
 * Platform home (landing): a compact hero to open a lab by code, create one, or try the demo;
 * then "Your labs" (paged in place, 4 per page); then the LabTurns story for new visitors.
 * Platform admins & account settings live in /account; lab deletion lives in Admin → Settings.
 */
/** Request time, read once per render outside the component body. */
function requestTime(): number {
  return new Date().getTime();
}

export default async function PlatformHome({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const [user, projects] = await Promise.all([getUser(), listProjects()]);
  const admin = createAdminClient();
  const email = user?.email.toLowerCase() ?? "";

  type FlatBooking = {
    project_id: string;
    course_id?: string | null;
    seats: number;
    turn_id: string;
    starts_at: string;
    ends_at: string;
    letter: string | null;
    hardware_name: string;
    project_slug: string;
    course_code: string;
    course_name: string;
    timezone: string;
  };
  type DashboardPayload = {
    staff_project_ids: string[];
    staff_course_ids?: string[];
    member_project_ids: string[];
    member_course_ids?: string[];
    bookings: FlatBooking[];
  };

  let staffIds: string[] = [];
  let staffCourseIds: string[] = [];
  let memberIds: string[] = [];
  let memberCourseIds: string[] = [];
  let flatBookings: FlatBooking[] = [];

  if (user) {
    // Single Postgres RPC when migration 20261207000400+ is applied; falls back to 3 parallel queries otherwise.
    const { data: dash, error: dashErr } = await (
      admin as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: DashboardPayload | null; error: unknown }> }
    ).rpc("my_home_dashboard", { p_user_id: user.id, p_email: email });
    if (!dashErr && dash) {
      staffIds = dash.staff_project_ids ?? [];
      staffCourseIds = dash.staff_course_ids ?? [];
      memberIds = dash.member_project_ids ?? [];
      memberCourseIds = dash.member_course_ids ?? [];
      flatBookings = dash.bookings ?? [];
    } else {
      const [{ data: staffRows }, { data: memberRows }, { data: bookingRows }] = await Promise.all([
        admin.from("project_staff").select("project_id, course_id").eq("email", email),
        admin.from("project_members").select("project_id, course_id").eq("user_id", user.id),
        admin
          .from("bookings")
          .select(
            "project_id, course_id, seats, turn_id, turns!inner(starts_at, ends_at, letter, kits!inner(lab_groups!inner(name))), projects!inner(project_slug, course_code, course_name, timezone)",
          )
          .eq("user_id", user.id)
          .eq("status", "active"),
      ]);
      staffIds = (staffRows ?? []).filter((r) => !r.course_id).map((r) => r.project_id);
      staffCourseIds = (staffRows ?? []).map((r) => r.course_id).filter((id): id is string => Boolean(id));
      memberIds = (memberRows ?? []).filter((r) => !r.course_id).map((r) => r.project_id);
      memberCourseIds = (memberRows ?? []).map((r) => r.course_id).filter((id): id is string => Boolean(id));
      type LegacyBookingRow = {
        project_id: string;
        course_id: string | null;
        seats: number;
        turn_id: string;
        turns: { starts_at: string; ends_at: string; letter: string | null; kits: { lab_groups: { name: string } } };
        projects: { project_slug: string; course_code: string; course_name: string; timezone: string };
      };
      flatBookings = ((bookingRows ?? []) as unknown as LegacyBookingRow[])
        .filter((b) => Boolean(b.turns && b.projects))
        .map((b) => ({
          project_id: b.project_id,
          course_id: b.course_id,
          seats: b.seats,
          turn_id: b.turn_id,
          starts_at: b.turns.starts_at,
          ends_at: b.turns.ends_at,
          letter: b.turns.letter,
          hardware_name: b.turns.kits.lab_groups.name,
          project_slug: b.projects.project_slug,
          course_code: b.projects.course_code,
          course_name: b.projects.course_name,
          timezone: b.projects.timezone,
        }));
    }
  }
  const staffOf = new Set(staffIds);
  const staffCourseOf = new Set(staffCourseIds);
  const memberOf = new Set(memberIds);
  const memberCourseOf = new Set(memberCourseIds);
  const bookedProjectSet = new Set(flatBookings.filter((r) => !r.course_id).map((r) => r.project_id));
  const bookedCourseSet = new Set(flatBookings.map((r) => r.course_id).filter((id): id is string => Boolean(id)));

  // Upcoming turns across every lab, soonest first, for the "Your next turns" panel.
  const nowMs = requestTime();
  const nextTurns: NextTurn[] = flatBookings
    .filter((b) => Date.parse(b.ends_at) > nowMs)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .map((b) => {
      const hw = b.hardware_name;
      return {
        turnId: b.turn_id,
        startsAt: b.starts_at,
        endsAt: b.ends_at,
        hardware: hw.includes(" · ") ? hw.slice(0, hw.indexOf(" · ")) : hw,
        letter: b.letter,
        seats: b.seats,
        labSlug: b.project_slug,
        labLabel: b.course_code || b.course_name,
        timezone: b.timezone,
      };
    });
  const isLabAdminFor = (p: ProjectListItem) => staffOf.has(p.id);
  const isDirectStaff = (p: ProjectListItem) =>
    staffOf.has(p.id) || Boolean(p.course_id && staffCourseOf.has(p.course_id));
  const isMemberOfItem = (p: ProjectListItem) =>
    p.course_id ? memberCourseOf.has(p.course_id) : memberOf.has(p.id);
  const isBookedInItem = (p: ProjectListItem) =>
    p.course_id ? bookedCourseSet.has(p.course_id) : bookedProjectSet.has(p.id);

  // "Your labs" ONLY includes labs/courses the user explicitly administers (project_staff), joined, or has bookings in.
  const yourLabs = projects
    .filter((p) => p.status !== "archived")
    .filter((p) => isMemberOfItem(p) || isBookedInItem(p) || isDirectStaff(p))
    .filter((p) => p.status !== "draft" || isDirectStaff(p))
    .sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || a.course_name.localeCompare(b.course_name));

  const typedCode = typeof sp.code === "string" ? sp.code.slice(0, 60) : "";
  const { hits: openMisses } = await getOpenLabMissCount(await getClientIp());
  const openTurnstileSiteKey =
    openMisses >= OPEN_LAB_CHALLENGE_THRESHOLD && hasServerTurnstile() ? env.turnstileSiteKey() : undefined;

  const siteUrl = env.siteUrl().replace(/\/+$/, "");
  const repoUrl = getRepoUrl();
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
      ...(repoUrl ? { codeRepository: repoUrl } : {}),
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

  const newVisitor = !user || yourLabs.length === 0;
  const createHref = user ? "/new" : "/login?next=%2Fnew";

  const openForm = (
    <form id="open-project" action={openProjectByCode} className="flex min-w-0 grow flex-col gap-2">
      <label className="sr-only" htmlFor="code">Lab code or link</label>
      <div className="flex items-stretch gap-2">
        <input
          id="code"
          name="code"
          required
          maxLength={300}
          defaultValue={typedCode}
          className="field min-w-0 grow font-mono"
          placeholder="Lab code or link, e.g. rob-101-f26"
          aria-describedby="code-hint"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <PasteButton targetId="code" />
        {!openTurnstileSiteKey && (
          <SubmitButton pendingLabel="…" className="btn shrink-0 !w-11 !px-0" ariaLabel="Open lab" title="Open lab">
            <Icon name="arrowRight" className="h-5 w-5" />
          </SubmitButton>
        )}
      </div>
      {openTurnstileSiteKey && (
        <div className="flex flex-col gap-2">
          <HumanCheckButton
            siteKey={openTurnstileSiteKey}
            pendingLabel="Opening…"
            className="btn w-full sm:w-auto sm:self-start"
          >
            Open lab →
          </HumanCheckButton>
        </div>
      )}
      <p id="code-hint" className="muted text-xs">Have a lab code or link from your course? Paste it here.</p>
    </form>
  );

  const createActions = (
    <div className="flex flex-wrap gap-2">
      <Link href={createHref} className="btn">
        <Icon name="plus" />
        Create a lab
      </Link>
      <Link href="/demo" className="btn-secondary">Try the demo</Link>
    </div>
  );

  // Signed in: a compact card to open or create a lab. Signed out: the full landing hero.
  const hero = user ? (
    <section aria-labelledby="open-title" className="flex flex-col gap-3">
      {/* Same header pattern as the admin pages: title on the left, the create action on the right. */}
      <div className="flex flex-col gap-1">
        {/* No name here: LabTurns stores email addresses only. */}
        <p className="eyebrow">Welcome back</p>
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <h1 id="open-title" className="text-3xl font-extrabold">Open or create a lab</h1>
            <p className="muted mt-1">Join a lab with its code or link, or start your own.</p>
          </div>
          <Link href={createHref} className="btn shrink-0">
            <Icon name="plus" />
            Create a lab
          </Link>
        </div>
        <p className="muted mt-1.5 text-sm">
          New here? Type <code className="font-mono text-fg">demo</code> below, or{" "}
          <Link href="/demo" className="link font-semibold">open it directly →</Link>
        </p>
      </div>
      <div className="card !p-4">{openForm}</div>
    </section>
  ) : (
    <section aria-labelledby="hero-title" className="grid items-center gap-10 lg:grid-cols-[1.1fr_0.9fr]">
      <div className="flex flex-col gap-4">
        <p className="eyebrow">Open-source lab booking</p>
        <h1 id="hero-title" className="text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl">
          Fair turns on shared lab hardware.
        </h1>
        <p className="muted max-w-xl text-base sm:text-lg">
          Students book a time on a bench, teams share it, and nobody waits an hour for a free kit.
        </p>
        <div className="mt-1">{openForm}</div>
        {createActions}
        <p className="muted text-xs">Passwordless sign-in · Stores only your email and bookings · Open source (MIT)</p>
      </div>
      <div className="hidden lg:block">
        <HeroPreview />
      </div>
    </section>
  );

  const labCards = yourLabs.map((p) => {
    const manages = isDirectStaff(p);
    const labAdmin = isLabAdminFor(p);
    const hasBookings = isBookedInItem(p);
    const adminHref = labAdmin && p.parent_lab_slug
      ? projectHref(p.parent_lab_slug, "/admin")
      : projectHref(p.project_slug, "/admin");
    return (
      <li key={p.course_id ?? p.id} className="card flex h-full flex-col justify-between gap-4 !p-4">
        <div className="flex flex-col gap-2">
          <div className="flex items-start justify-between gap-2">
            <Link href={projectHref(p.project_slug)} className="min-w-0 no-underline hover:text-accent">
              <span className="block truncate font-semibold">{p.course_name}</span>
              <span className="muted block text-xs">
                <span className="font-mono">{p.project_slug}</span>
                {p.term_label ? ` · ${p.term_label}` : ""}
              </span>
            </Link>
            <div className="flex shrink-0 items-center gap-1.5">
              {manages && (
                <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                  {labAdmin && p.parent_lab_slug ? "Lab admin" : "Admin"}
                </span>
              )}
              {STATUS_BADGE[p.status] && (
                <span className="rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-semibold text-warn">
                  {STATUS_BADGE[p.status]}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
          <Link href={projectHref(p.project_slug)} className="btn btn-sm">Open</Link>
          {hasBookings && (
            <Link href={projectHref(p.project_slug, "/me")} className="btn-secondary btn-sm">My bookings</Link>
          )}
          {manages && (
            <Link href={adminHref} className="btn-secondary btn-sm">Admin</Link>
          )}
          <ShareLabButton
            slug={p.project_slug}
            name={p.course_name}
            term={p.term_label}
            status={p.status}
            siteUrl={env.siteUrl()}
            variant="icon"
          />
          {isMemberOfItem(p) && !manages && (
            <form action={removeMyProject} className="ml-auto">
              <input type="hidden" name="projectId" value={p.id} />
              <button type="submit" className="muted inline-flex min-h-10 cursor-pointer items-center px-2 text-xs underline-offset-2 hover:underline sm:min-h-0 sm:px-0">Remove</button>
            </form>
          )}
        </div>
      </li>
    );
  });

  const yourLabsSection = (
    <section id="your-labs" aria-labelledby="yours-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 id="yours-title" className="text-2xl font-extrabold">Your labs</h2>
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
            Labs you open, book in, or administer will appear here. Paste a lab code above,{" "}
            <Link href="/demo" className="link">try the demo</Link>, or{" "}
            <Link href="/new" className="link">create a lab</Link>.
          </p>
        </div>
      ) : (
        <LabPager label="Your labs">{labCards}</LabPager>
      )}
    </section>
  );

  return (
    <div className="flex flex-col gap-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <div className="flex flex-col gap-4">
        {hero}
        <Flash ok={sp.ok} error={sp.error} />
      </div>
      {yourLabsSection}
      {user && yourLabs.length > 0 && <NextTurns turns={nextTurns} />}
      {newVisitor && <LandingStory />}
    </div>
  );
}
