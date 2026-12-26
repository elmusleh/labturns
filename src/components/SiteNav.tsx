"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { signInHref } from "@/lib/login";
import { pathInProject } from "@/lib/paths";
import { useViewportMenu } from "@/lib/use-viewport-menu";

/** Zero-layout-shift inline pending cue while a nav destination loads. */
function NavLinkContent({ icon, label }: { icon: IconName; label: string }) {
  const { pending } = useLinkStatus();
  return (
    <span className={`inline-flex items-center gap-1.5 ${pending ? "animate-pulse opacity-65" : ""}`}>
      <Icon name={icon} />
      {label}
    </span>
  );
}

type Item = { href: string; label: string; icon: IconName; match: (p: string) => boolean };

const navBtn =
  "inline-flex min-h-10 sm:min-h-9 items-center gap-2 rounded-xl px-2.5 text-sm font-semibold no-underline transition whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const idle = "text-fg hover:bg-accent-soft/60 hover:text-accent";
const active = "bg-accent-soft text-accent";
const triggerIdle =
  "border border-line-strong bg-surface-muted text-fg shadow-[var(--shadow-xs)] hover:border-accent hover:bg-accent-soft/60 hover:text-accent group-open:border-accent group-open:bg-surface";
const triggerActive =
  "border border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)] hover:border-accent";
const menuItem =
  "flex min-h-10 sm:min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-semibold no-underline transition";
const sectionLabel =
  "muted px-2.5 pb-0.5 pt-1 text-[11px] font-semibold uppercase tracking-wider";

/** Closes a <details> menu after navigation and on outside click or Escape. */
function useCloseOnNavigate(path: string) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [path]);
  useEffect(() => {
    const onEvent = (e: MouseEvent | KeyboardEvent) => {
      const d = ref.current;
      if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener("click", onEvent);
    document.addEventListener("keydown", onEvent);
    return () => {
      document.removeEventListener("click", onEvent);
      document.removeEventListener("keydown", onEvent);
    };
  }, []);
  return ref;
}

/**
 * Compact 1-row top-right navigation: identical on smartphone and desktop.
 * Shows Sign in when logged out, or a single Account dropdown with clearly labeled
 * lab-specific items (Schedule, My bookings, Guide, Lab contact, Admin) and global items (My account, Sign out).
 * Lab contact is this lab's staff; LabTurns' own contact is the footer's Contact (/contact).
 * Lab switching and "+ Create a lab" live in the top-left LabSwitcher; Guide is also linked from the lab header.
 */
export function SiteNav({
  base,
  labLabel,
  signedIn,
  email,
  isAdmin,
  teamsEnabled = false,
}: {
  base: string | null;
  labLabel: string | null;
  signedIn: boolean;
  email: string | null;
  isAdmin: boolean;
  teamsEnabled?: boolean;
}) {
  const full = usePathname();
  const inProject = base !== null;
  const path = inProject ? pathInProject(full, base.slice(1)) : full;
  const href = (p: string) => (!inProject ? p : p === "/" ? (base ?? "/") : `${base ?? ""}${p}`);
  const [menuOpen, setMenuOpen] = useState(false);
  const account = useCloseOnNavigate(full);
  const summaryRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuStyle = useViewportMenu(menuOpen, summaryRef, menuRef, "right");
  const signOutDialog = useRef<HTMLDialogElement>(null);

  const labItems: Item[] =
    signedIn && inProject
      ? [
          { href: "/", label: "Schedule", icon: "calendar", match: (p) => p === "/" || p.startsWith("/book") },
          { href: "/me", label: "My bookings", icon: "bookings", match: (p) => p.startsWith("/me") },
          ...(teamsEnabled
            ? [{ href: "/team", label: "My team", icon: "users" as const, match: (p: string) => p.startsWith("/team") }]
            : []),
          { href: "/guide", label: "Guide", icon: "help", match: (p) => p.startsWith("/guide") },
          { href: "/contact", label: "Lab contact", icon: "mail", match: (p) => p.startsWith("/contact") },
          ...(isAdmin
            ? [{ href: "/admin/bookings", label: "Admin", icon: "shield" as const, match: (p: string) => p.startsWith("/admin") }]
            : []),
        ]
      : [];

  const link = (i: Item) => (
    <Link
      key={i.href}
      href={href(i.href)}
      prefetch={false}
      aria-current={i.match(path) ? "page" : undefined}
      className={`${menuItem} ${i.match(path) ? active : idle}`}
    >
      <NavLinkContent icon={i.icon} label={i.label} />
    </Link>
  );

  const openSignOut = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.closest("details")?.removeAttribute("open");
    signOutDialog.current?.showModal();
  };

  const initial = email?.trim().charAt(0).toUpperCase() || null;
  const onAccountPage = full === "/account";
  const accountActive =
    onAccountPage ||
    (inProject &&
      (path.startsWith("/me") ||
        path.startsWith("/team") ||
        path.startsWith("/admin") ||
        path.startsWith("/guide") ||
        path.startsWith("/contact")));

  return (
    <>
      <nav aria-label="Main" className="flex items-center">
        {signedIn ? (
          <details
            ref={account}
            onToggle={(e) => setMenuOpen(e.currentTarget.open)}
            className="group relative"
          >
            <summary
              ref={summaryRef}
              aria-label="Account menu"
              className={`${navBtn} ${accountActive ? triggerActive : triggerIdle} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
            >
              {initial ? (
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-accent-border bg-accent-soft text-xs font-extrabold text-accent"
                >
                  {initial}
                </span>
              ) : (
                <Icon name="user" />
              )}
              <span className="hidden sm:inline">Account</span>
              <svg
                width={14}
                height={14}
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-3.5 w-3.5 text-muted transition-transform duration-200 ease-out group-open:rotate-180 group-open:text-accent"
              >
                <path d="M4 6l4 4 4-4" />
              </svg>
            </summary>

            <div
              ref={menuRef}
              style={menuStyle}
              className="z-50 flex w-64 max-w-[calc(100vw-1rem)] flex-col gap-0.5 rounded-xl border border-line-strong bg-surface p-2 shadow-xl"
            >
              {email && (
                <div className="mb-1 border-b border-line px-2.5 pb-2 pt-1">
                  <p className="muted text-[11px] font-semibold uppercase tracking-wider">Signed in as</p>
                  <p className="truncate text-xs font-medium text-fg" title={email}>{email}</p>
                </div>
              )}

              {labItems.length > 0 && (
                <>
                  <p className={sectionLabel}>{labLabel ?? "This lab"}</p>
                  {labItems.map(link)}
                  <div className="my-1.5 border-t border-line" />
                  <p className={sectionLabel}>Account</p>
                </>
              )}

              <Link
                href="/account"
                prefetch={false}
                aria-current={onAccountPage ? "page" : undefined}
                className={`${menuItem} ${onAccountPage ? active : idle}`}
              >
                <NavLinkContent icon="user" label="My account" />
              </Link>

              <button
                type="button"
                onClick={openSignOut}
                className={`${menuItem} w-full cursor-pointer text-left text-fg hover:bg-bad-bg hover:text-bad`}
              >
                <Icon name="logout" />
                Sign out
              </button>
            </div>
          </details>
        ) : (
          <div className="flex items-center gap-1.5">
            {inProject && (
              <Link
                href={href("/contact")}
                prefetch={false}
                aria-current={path.startsWith("/contact") ? "page" : undefined}
                className={`${navBtn} hidden sm:inline-flex ${path.startsWith("/contact") ? active : idle}`}
              >
                Lab contact
              </Link>
            )}
            <Link href={signInHref(full)} prefetch={false} className="btn btn-sm !gap-1.5">
              <Icon name="login" />
              Sign in
            </Link>
          </div>
        )}
      </nav>

      {signedIn && (
        <dialog
          ref={signOutDialog}
          aria-labelledby="signout-title"
          onClick={(e) => {
            if (e.target === signOutDialog.current) signOutDialog.current?.close();
          }}
          className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/40"
        >
          <form action="/auth/signout" method="post" className="flex flex-col gap-4 p-5">
            <input type="hidden" name="next" value={base ? `${base}?ok=signedout` : "/?ok=signedout"} />
            <h2 id="signout-title" className="text-xl font-semibold">Sign out?</h2>
            <p className="muted text-sm">You&apos;ll need a new sign-in email to book or manage your bookings on this device.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => signOutDialog.current?.close()} autoFocus>
                Stay signed in
              </button>
              <button type="submit" className="btn-danger">Sign out</button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
