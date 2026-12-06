"use client";

import Link from "next/link";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Icon } from "@/components/Icon";
import { deleteDemoState } from "@/lib/demo-sandbox";

export type RecentProject = { slug: string; name: string; label: string };
const KEY = "labturns:recent-projects";
const MAX = 6;

const CHANGED = "labturns:recent-projects-changed";

function raw(): string {
  try {
    return localStorage.getItem(KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function parse(text: string): RecentProject[] {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v.filter((p) => p && typeof p.slug === "string" && typeof p.name === "string").slice(0, MAX) : [];
  } catch {
    return [];
  }
}

const read = () => parse(raw());

function write(items: RecentProject[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    /* private mode or blocked storage: nothing to remember */
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** Notes the project being viewed in this browser (for visitors who aren't signed in). Renders nothing. */
export function RememberProjectOnDevice({ project }: { project: RecentProject }) {
  const { slug, name, label } = project;
  useEffect(() => {
    write([{ slug, name, label }, ...read().filter((p) => p.slug !== slug)].slice(0, MAX));
  }, [slug, name, label]);
  return null;
}

/** "Recently opened on this device", for the home page when not signed in. */
export function RecentProjects() {
  // null on the server and during hydration; the browser's list afterwards.
  const text = useSyncExternalStore(subscribe, raw, () => null);
  const items = useMemo(() => (text === null ? null : parse(text)), [text]);
  if (items === null || items.length === 0) {
    return (
      <div className="card flex flex-col items-start gap-2 border-dashed bg-surface-muted/40">
        <div className="flex items-center gap-2 text-sm font-semibold text-fg">
          <Icon name="calendar" className="h-4 w-4 text-muted" />
          No labs opened yet
        </div>
        <p className="muted text-sm">
          Labs you open on this device will appear here for quick access. Enter a lab code or link above, or{" "}
          <Link href="/login" className="link">sign in</Link> to sync your labs across devices.
        </p>
      </div>
    );
  }
  const forget = (slug: string) => {
    if (slug === "demo") {
      deleteDemoState();
      return;
    }
    write(items.filter((p) => p.slug !== slug));
  };
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {items.map((p) => (
        <li key={p.slug} className="card flex items-center justify-between gap-3 !p-4">
          <Link href={`/${p.slug}`} className="min-w-0 no-underline hover:text-accent">
            <span className="block truncate font-semibold">{p.name}</span>
            <span className="muted block truncate text-sm">{p.label}</span>
          </Link>
          <button
            type="button"
            onClick={() => forget(p.slug)}
            className="btn-secondary btn-sm shrink-0"
            aria-label={p.slug === "demo" ? "Delete local demo from this browser" : `Remove ${p.name} from this device`}
          >
            {p.slug === "demo" ? "Delete" : "Remove"}
          </button>
        </li>
      ))}
    </ul>
  );
}
