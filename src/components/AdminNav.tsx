"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  ["/admin/bookings", "Bookings"],
  ["/admin/sessions", "Sessions"],
  ["/admin/hardware", "Hardware"],
  ["/admin/teams", "Teams"],
  ["/admin/settings", "Settings"],
  ["/admin/staff", "People & access"],
  ["/admin/advanced", "Advanced"],
] as const;

/** Zero-layout-shift inline pending state while a dynamic admin tab streams in. */
function TabLabel({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return <span className={pending ? "animate-pulse opacity-65" : undefined}>{label}</span>;
}

/** Sticky Admin tab bar with active-route highlight; scrolls horizontally on narrow phones. */
export function AdminNav({ base }: { base: string }) {
  const path = usePathname();
  return (
    <nav
      aria-label="Admin"
      className="no-print sticky top-14 z-20 -mx-4 flex gap-2 overflow-x-auto border-b border-line bg-bg/95 px-4 py-2 text-sm backdrop-blur"
    >
      {LINKS.map(([rel, label]) => {
        const href = `${base}${rel}`;
        const active = path === href || path.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            prefetch={false}
            aria-current={active ? "page" : undefined}
            className={`shrink-0 ${active ? "btn btn-sm" : "btn-secondary btn-sm"}`}
          >
            <TabLabel label={label} />
          </Link>
        );
      })}
    </nav>
  );
}
