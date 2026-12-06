"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { pathInProject } from "@/lib/paths";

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
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold no-underline transition whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const idle = "text-fg hover:bg-accent-soft/60 hover:text-accent";
const active = "bg-accent-soft text-accent";
const triggerIdle =
  "border border-line bg-surface-muted text-fg shadow-[var(--shadow-xs)] hover:border-line-strong hover:bg-accent-soft/60 hover:text-accent group-open:border-line-strong group-open:bg-surface";
const triggerActive =
  "border border-accent/40 bg-accent-soft text-accent shadow-[var(--shadow-xs)] hover:border-accent";
const menuItem = "flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold no-underline hover:bg-accent-soft hover:text-accent";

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
 * Top bar: inside a lab shows Schedule and Guide; Account menu shows your signed-in
 * email, lab-specific links (My bookings, Admin, Schedule sheet), platform links
 * (Create a lab, Account & settings), and Sign out.
 */
export function SiteNav({
  base,
  signedIn,
  email,
  isAdmin,
}: {
  base: string | null;
  signedIn: boolean;
  email: string | null;
  isAdmin: boolean;
}) {
  const full = usePathname();
  const inProject = base !== null;
  const path = inProject ? pathInProject(full, base.slice(1)) : full;
  const href = (p: string) => (!inProject ? p : p === "/" ? (base ?? "/") : `${base ?? ""}${p}`);
  const MAIN: Item[] = inProject
    ? [
        { href: "/", label: "Schedule", icon: "calendar", match: (p) => p === "/" || p.startsWith("/book") },
        { href: "/guide", label: "Guide", icon: "help", match: (p) => p === "/guide" },
      ]
    : [];
  const account = useCloseOnNavigate(full);
  const phone = useCloseOnNavigate(full);
  const signOutDialog = useRef<HTMLDialogElement>(null);

  const projectAccountItems: Item[] =
    signedIn && inProject
      ? [
          { href: "/me", label: "My bookings", icon: "bookings", match: (p) => p.startsWith("/me") },
          ...(isAdmin
            ? [{ href: "/admin/bookings", label: "Admin", icon: "shield" as const, match: (p: string) => p.startsWith("/admin") }]
            : []),
        ]
      : [];
  const platformAccountItems: Item[] = signedIn
    ? [
        { href: "/new", label: "Create a lab", icon: "plus", match: (p) => p === "/new" },
        { href: "/account", label: "Account & settings", icon: "user", match: (p) => p === "/account" },
      ]
    : [];

  const link = (i: Item, cls: string) => (
    <Link key={i.href} href={href(i.href)} aria-current={i.match(path) ? "page" : undefined} className={`${cls} ${i.match(path) ? active : idle}`}>
      <NavLinkContent icon={i.icon} label={i.label} />
    </Link>
  );
  const platformLink = (i: Item, cls: string) => (
    <Link key={i.href} href={i.href} aria-current={i.match(full) ? "page" : undefined} className={`${cls} ${i.match(full) ? active : idle}`}>
      <NavLinkContent icon={i.icon} label={i.label} />
    </Link>
  );
  const openSignOut = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.closest("details")?.removeAttribute("open");
    signOutDialog.current?.showModal();
  };
  const signOut = (
    <button type="button" onClick={openSignOut} className={`${menuItem} w-full cursor-pointer text-left`}>
      <Icon name="logout" />
      Sign out
    </button>
  );
  const signIn = (
    <Link href="/login" className="btn btn-sm !gap-1.5">
      <Icon name="login" />
      Sign in
    </Link>
  );
  const accountActive = projectAccountItems.some((i) => i.match(path)) || platformAccountItems.some((i) => i.match(full));
  const hasMobileMenu = MAIN.length > 0 || signedIn;

  return (
    <>
      <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
        {MAIN.map((i) => link(i, navBtn))}
        {MAIN.length > 0 && <span className="mx-1 h-6 w-px bg-line" aria-hidden="true" />}
        {signedIn ? (
          <details ref={account} className="group relative">
            <summary className={`${navBtn} ${accountActive ? triggerActive : triggerIdle} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
              <Icon name="user" />
              Account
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
            <div className="absolute right-0 mt-2 flex w-64 flex-col gap-1 rounded-xl border border-line bg-surface p-2 shadow-lg">
              {email && (
                <div className="border-b border-line px-3 pb-2 pt-1">
                  <p className="muted text-[11px] font-semibold uppercase tracking-wider">Signed in as</p>
                  <p className="truncate text-xs font-medium text-fg" title={email}>{email}</p>
                </div>
              )}
              {projectAccountItems.map((i) => link(i, menuItem))}
              {projectAccountItems.length > 0 && <div className="my-1 border-t border-line" />}
              {platformAccountItems.map((i) => platformLink(i, menuItem))}
              <div className="mt-1 border-t border-line pt-1">{signOut}</div>
            </div>
          </details>
        ) : (
          signIn
        )}
      </nav>

      <div className="flex items-center gap-2 md:hidden">
        {!signedIn && signIn}
        {hasMobileMenu && (
          <details ref={phone} className="group relative">
            <summary className={`${navBtn} ${triggerIdle} cursor-pointer list-none [&::-webkit-details-marker]:hidden`} aria-label="Menu">
              <Icon name="menu" />
              Menu
            </summary>
            <nav aria-label="Main" className="absolute right-0 mt-2 flex w-64 flex-col gap-1 rounded-xl border border-line bg-surface p-2 shadow-lg">
              {email && (
                <div className="border-b border-line px-3 pb-2 pt-1">
                  <p className="muted text-[11px] font-semibold uppercase tracking-wider">Signed in as</p>
                  <p className="truncate text-xs font-medium text-fg" title={email}>{email}</p>
                </div>
              )}
              {MAIN.map((i) => link(i, menuItem))}
              {signedIn && (
                <div className={`${MAIN.length > 0 ? "mt-1 border-t border-line pt-1" : ""} flex flex-col gap-1`}>
                  {projectAccountItems.map((i) => link(i, menuItem))}
                  {projectAccountItems.length > 0 && <div className="my-1 border-t border-line" />}
                  {platformAccountItems.map((i) => platformLink(i, menuItem))}
                  <div className="mt-1 border-t border-line pt-1">{signOut}</div>
                </div>
              )}
            </nav>
          </details>
        )}
      </div>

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
