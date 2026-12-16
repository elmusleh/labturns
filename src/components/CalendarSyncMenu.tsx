"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { useViewportMenu } from "@/lib/use-viewport-menu";

/**
 * Single "Calendar" dropdown for `/[project]/me` that merges auto-sync subscribe (`webcal://`),
 * copying the HTTPS feed URL (for Google Calendar web), and downloading a one-time `.ics` file.
 * Uses viewport-aware positioning so it never clips off the screen edges on smartphones.
 */
export function CalendarSyncMenu({
  webcalHref,
  httpsFeedUrl,
  icsHref,
}: {
  webcalHref: string;
  httpsFeedUrl: string;
  icsHref: string;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuStyle = useViewportMenu(open, triggerRef, menuRef, "right");

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(httpsFeedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback: leave menu open if clipboard is unavailable.
    }
  }

  const itemClass =
    "flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm text-fg no-underline transition-colors hover:bg-surface-muted";

  return (
    <div ref={wrapRef} className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        className="btn-secondary btn-sm"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="calendar" className="h-4 w-4" />
        Calendar
        <span aria-hidden="true" className="text-xs opacity-70">▾</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Sync all bookings to calendar"
          style={menuStyle}
          className="z-50 w-64 rounded-xl border border-line-strong bg-surface p-1.5 shadow-xl"
        >
          <a role="menuitem" className={itemClass} href={webcalHref} onClick={() => setOpen(false)}>
            <span className="flex flex-col">
              <span className="font-medium">Subscribe (auto-sync)</span>
              <span className="muted text-xs">Apple Calendar &amp; Outlook</span>
            </span>
            <span className="muted text-xs">↗</span>
          </a>
          <button role="menuitem" type="button" className={itemClass} onClick={copyUrl}>
            <span className="flex flex-col">
              <span className="font-medium">{copied ? "Copied feed URL!" : "Copy feed URL"}</span>
              <span className="muted text-xs">For Google Calendar “From URL”</span>
            </span>
            <span className="muted text-xs">{copied ? "✓" : "Copy"}</span>
          </button>
          <a
            role="menuitem"
            className={`${itemClass} mt-1 border-t border-line/70 pt-2`}
            href={icsHref}
            onClick={() => setOpen(false)}
          >
            <span className="flex flex-col">
              <span className="font-medium">Download all (.ics)</span>
              <span className="muted text-xs">One-time file import</span>
            </span>
            <span className="muted text-xs">File</span>
          </a>
        </div>
      )}
    </div>
  );
}
