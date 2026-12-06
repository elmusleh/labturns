"use client";

import Link from "next/link";
import { useCallback, useSyncExternalStore } from "react";

const EMPTY: string[] = [];

function keyFor(slug: string) {
  return `labturns:dismissed-cancels:${slug}`;
}

function readDismissed(slug: string): string[] {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(keyFor(slug));
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : EMPTY;
  } catch {
    return EMPTY;
  }
}

const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; parsed: string[] }>();

function getSnapshot(slug: string): string[] {
  if (typeof window === "undefined") return EMPTY;
  const raw = window.localStorage.getItem(keyFor(slug));
  const hit = cache.get(slug);
  if (hit && hit.raw === raw) return hit.parsed;
  const parsed = readDismissed(slug);
  cache.set(slug, { raw, parsed });
  return parsed;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key?.startsWith("labturns:dismissed-cancels:")) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Dismissible alert shown on My bookings when staff cancelled one or more upcoming bookings.
 * Remembers dismissed booking IDs in localStorage so the alert stays gone once acknowledged,
 * while automatically reappearing if a *new* booking is cancelled later.
 */
export function StaffCancelledBanner({
  ids,
  projectSlug,
  base,
}: {
  ids: string[];
  projectSlug: string;
  base: string;
}) {
  const dismissed = useSyncExternalStore(
    subscribe,
    useCallback(() => getSnapshot(projectSlug), [projectSlug]),
    () => EMPTY,
  );

  const active = ids.filter((id) => !dismissed.includes(id));

  const dismiss = () => {
    try {
      const merged = [...new Set([...dismissed, ...ids])].slice(-50);
      window.localStorage.setItem(keyFor(projectSlug), JSON.stringify(merged));
    } catch {
      // Ignore storage errors (private mode / quota).
    }
    listeners.forEach((cb) => cb());
  };

  if (active.length === 0) return null;

  return (
    <div role="alert" className="card flex items-start justify-between gap-3 border-bad bg-bad-bg">
      <p className="text-sm">
        {active.length === 1 ? "One of your bookings was" : "Some of your bookings were"} cancelled by the coordinator,
        because a unit went out of service or a session was cancelled. Please{" "}
        <Link className="link" href={base}>pick another time</Link>.
      </p>
      <button
        type="button"
        onClick={dismiss}
        className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-lg font-bold leading-none text-bad opacity-75 transition hover:bg-bad/10 hover:opacity-100"
        aria-label="Dismiss cancellation notice"
        title="Dismiss"
      >
        ×
      </button>
    </div>
  );
}
