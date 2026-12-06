"use client";

import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";
import { Icon } from "@/components/Icon";
import {
  DEMO_STORAGE_KEY,
  deleteDemoState,
  subscribeDemoState,
  type DemoState,
} from "@/lib/demo-sandbox";

function rawDemoSnapshot(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(DEMO_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Shows the active browser-local demo sandbox under Your labs when signed in. */
export function LocalDemoCard() {
  const raw = useSyncExternalStore(subscribeDemoState, rawDemoSnapshot, () => null);
  const demo: DemoState | null = useMemo(() => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as DemoState;
      return parsed && parsed.version === 1 ? parsed : null;
    } catch {
      return null;
    }
  }, [raw]);

  if (!demo) return null;
  const myCount = demo.bookings.filter((b) => b.owner === "me").length;

  return (
    <div className="card flex flex-col justify-between gap-4 border-accent/35 !p-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <Link href="/demo" className="min-w-0 no-underline hover:text-accent">
            <span className="block font-semibold">{demo.settings.courseName}</span>
            <span className="muted block text-xs">
              <span className="font-mono">demo</span> · Saved in this browser
            </span>
          </Link>
          <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
            Local demo
          </span>
        </div>
        <p className="muted flex items-center gap-1.5 text-sm">
          <Icon name="calendar" />
          {demo.sessions.filter((s) => !s.cancelled).length} active sessions
          {myCount > 0 && (
            <span className="ml-auto text-xs font-semibold text-good">
              {myCount} booked
            </span>
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
        <Link href="/demo" className="btn btn-sm">Open</Link>
        <Link href="/demo?role=admin" className="btn-secondary btn-sm">Admin</Link>
        <button
          type="button"
          onClick={() => deleteDemoState()}
          className="muted ml-auto text-xs underline-offset-2 hover:text-bad hover:underline"
        >
          Delete demo
        </button>
      </div>
    </div>
  );
}
