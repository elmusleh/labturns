import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { LabSwitcher, type SwitcherLab } from "@/components/LabSwitcher";
import { LogoMark } from "@/components/LogoMark";
import { SiteNav } from "@/components/SiteNav";
import { getUser } from "@/lib/auth";
import { PLATFORM_NAME, projectLabel, projectShortName } from "@/lib/brand";
import { getRepoUrl } from "@/lib/legal";
import { projectHref } from "@/lib/paths";
import { getProjectSlug } from "@/lib/project";
import { getPublicSettings, listProjectsSummary } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";

const COPYRIGHT_YEAR = 2026;
const BUILD_DATE = process.env.NEXT_PUBLIC_BUILD_DATE;

/** Top-left split lab switcher across the whole site (shows active lab inside a lab, or "LabTurns" on platform pages). */
async function HeaderBrand({ slug }: { slug: string | null }) {
  const [s, user] = await Promise.all([slug ? getPublicSettings() : Promise.resolve(null), getUser()]);
  const matched = s && slug && s.project_slug === slug ? s : null;

  const current: SwitcherLab | null = matched
    ? {
        slug: matched.project_slug,
        shortLabel: projectShortName(matched),
        fullLabel: projectLabel(matched),
        courseName: matched.course_name,
      }
    : null;

  let labs: SwitcherLab[] = current ? [current] : [];
  if (user) {
    const allProjects = await listProjectsSummary();
    let staffOf = new Set<string>();
    let memberOf = new Set<string>();
    let bookedIn = new Set<string>();
    if (!user.isPlatformAdmin) {
      const admin = createAdminClient();
      const email = user.email.toLowerCase();
      const [{ data: staffRows }, { data: memberRows }, { data: bookingRows }] = await Promise.all([
        admin.from("project_staff").select("project_id").eq("email", email),
        admin.from("project_members").select("project_id").eq("user_id", user.id),
        admin.from("bookings").select("project_id").eq("user_id", user.id).eq("status", "active"),
      ]);
      staffOf = new Set((staffRows ?? []).map((r) => r.project_id));
      memberOf = new Set((memberRows ?? []).map((r) => r.project_id));
      bookedIn = new Set((bookingRows ?? []).map((r) => r.project_id));
    }
    const canManage = (id: string) => user.isPlatformAdmin || staffOf.has(id);

    const mine = allProjects
      .filter((p) => p.status !== "archived")
      .filter((p) => (matched && p.id === matched.id) || memberOf.has(p.id) || bookedIn.has(p.id) || canManage(p.id))
      .filter((p) => p.status !== "draft" || canManage(p.id))
      .sort(
        (a, b) =>
          Number(Boolean(matched && b.id === matched.id)) - Number(Boolean(matched && a.id === matched.id)) ||
          a.course_name.localeCompare(b.course_name),
      )
      .map((p) => ({
        slug: p.project_slug,
        shortLabel: projectShortName(p),
        fullLabel: projectLabel(p),
        courseName: p.course_name,
      }));
    if (mine.length > 0) labs = mine;
  }

  return <LabSwitcher current={current} labs={labs} signedIn={Boolean(user)} />;
}

async function Nav({ slug }: { slug: string | null }) {
  const user = await getUser();
  return (
    <SiteNav
      base={slug ? projectHref(slug) : null}
      signedIn={Boolean(user)}
      email={user?.email ?? null}
      isAdmin={Boolean(user?.isAdmin)}
    />
  );
}

/** One quiet line: copyright, last deploy date, and legal/contact links. */
async function Footer({ slug }: { slug: string | null }) {
  const legal = slug ?? (await getProjectSlug());
  const repoUrl = getRepoUrl();
  const link = "muted no-underline hover:text-accent hover:underline";
  return (
    <footer className="no-print mt-12 border-t border-line">
      <div className="mx-auto flex max-w-5xl flex-col-reverse items-center gap-x-6 gap-y-2.5 px-4 py-4 text-center text-xs md:flex-row md:justify-between md:text-left">
        <span className="muted">
          © {COPYRIGHT_YEAR} {PLATFORM_NAME}
          {BUILD_DATE && (
            <>
              {" · "}
              {repoUrl ? (
                <a className={link} href={`${repoUrl.replace(/\/+$/, "")}/blob/main/CHANGELOG.md`} target="_blank" rel="noreferrer">
                  Updated {BUILD_DATE}
                </a>
              ) : (
                `Updated ${BUILD_DATE}`
              )}
            </>
          )}
        </span>
        <nav aria-label="Footer" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 md:justify-end">
          <Link className={link} href={projectHref(legal, "/privacy")}>Privacy</Link>
          <Link className={link} href={projectHref(legal, "/terms")}>Terms</Link>
          <Link className={link} href="/impressum">Legal notice</Link>
          <Link className={link} href={projectHref(legal, "/contact")}>Contact</Link>
          {repoUrl && (
            <a className={link} href={repoUrl} target="_blank" rel="noreferrer">GitHub</a>
          )}
        </nav>
      </div>
    </footer>
  );
}

/**
 * Header, main column and footer. Inside a lab, the top-left shows a split lab switcher
 * (clicking the name goes to this lab's schedule; clicking the arrow switches labs or goes
 * to the LabTurns root page). On platform pages, the logo links to `/`.
 */
export function SiteFrame({ slug, children }: { slug: string | null; children: ReactNode }) {
  return (
    <>
      <header className="no-print sticky top-0 z-30 border-b border-line bg-surface/95 shadow-sm backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-3">
            <Suspense
              fallback={
                <Link href={slug ? projectHref(slug) : "/"} className="flex shrink-0 items-center gap-2 font-display text-sm font-extrabold no-underline">
                  <LogoMark className="h-6 w-6 shrink-0" />
                  <span>{PLATFORM_NAME}</span>
                </Link>
              }
            >
              <HeaderBrand slug={slug} />
            </Suspense>
          </div>
          <Suspense fallback={<span className="muted text-sm">…</span>}>
            <Nav slug={slug} />
          </Suspense>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        {children}
      </main>
      <Suspense fallback={null}>
        <Footer slug={slug} />
      </Suspense>
    </>
  );
}
