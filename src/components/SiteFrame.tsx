import Link from "next/link";
import { cookies } from "next/headers";
import { Suspense, type ReactNode } from "react";
import { LabSwitcher, type SwitcherLab } from "@/components/LabSwitcher";
import { LanguageToggle } from "@/components/LanguageToggle";
import { LogoMark } from "@/components/LogoMark";
import { SiteNav } from "@/components/SiteNav";
import { ThemeToggle, type ThemeChoice } from "@/components/ThemeToggle";
import { getUser } from "@/lib/auth";
import { PLATFORM_NAME, projectLabel, projectShortName } from "@/lib/brand";
import { LOCALE_COOKIE, parseLocale } from "@/lib/i18n";
import { getRepoUrl } from "@/lib/legal";
import { projectHref } from "@/lib/paths";
import { getPublicSettings } from "@/lib/public";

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

  return <LabSwitcher current={current} signedIn={Boolean(user)} />;
}

async function Nav({ slug }: { slug: string | null }) {
  const [s, user] = await Promise.all([slug ? getPublicSettings() : Promise.resolve(null), getUser()]);
  const matched = s && slug && s.project_slug === slug ? s : null;
  return (
    <SiteNav
      base={slug ? projectHref(slug) : null}
      labLabel={matched ? projectShortName(matched) : null}
      signedIn={Boolean(user)}
      email={user?.email ?? null}
      isAdmin={Boolean(user?.isAdmin)}
      teamsEnabled={Boolean(matched && matched.teams_mode !== "off")}
    />
  );
}

/** One quiet line: copyright, last deploy date, site-wide legal/contact links, and icon-only theme switcher. */
async function Footer({ slug }: { slug: string | null }) {
  const repoUrl = getRepoUrl();
  const jar = await cookies();
  const savedTheme = jar.get("labturns_theme")?.value;
  const initialTheme: ThemeChoice = savedTheme === "light" || savedTheme === "dark" ? savedTheme : "system";
  const initialLocale = parseLocale(jar.get(LOCALE_COOKIE)?.value);
  const base = slug ? projectHref(slug) : "";
  const link = "muted inline-flex min-h-10 items-center no-underline hover:text-accent hover:underline sm:min-h-0";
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
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 md:justify-end">
          <nav aria-label="Footer" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
            <Link className={link} href={base ? `${base}/privacy` : "/privacy"} prefetch={false}>Privacy</Link>
            <Link className={link} href={base ? `${base}/terms` : "/terms"} prefetch={false}>Terms</Link>
            <Link className={link} href="/impressum" prefetch={false}>Legal notice</Link>
            {base && <Link className={link} href={`${base}/contact`} prefetch={false}>Lab contact</Link>}
            <Link className={link} href="/contact" prefetch={false}>Contact</Link>
            {repoUrl && (
              <a className={link} href={repoUrl} target="_blank" rel="noreferrer">GitHub</a>
            )}
          </nav>
          <div className="flex items-center gap-2">
            <LanguageToggle initialLocale={initialLocale} />
            <ThemeToggle initialTheme={initialTheme} />
          </div>
        </div>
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
                <Link href={slug ? projectHref(slug) : "/"} prefetch={false} className="flex shrink-0 items-center gap-2 font-display text-sm font-extrabold no-underline">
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
