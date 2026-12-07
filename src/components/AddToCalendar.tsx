"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";

/**
 * 1-click "Add to calendar" dropdown offering Google Calendar, Outlook / Office 365,
 * and an Apple Calendar / .ics download so students don't have to import files manually.
 */
export function AddToCalendar({
  googleUrl,
  outlookUrl,
  icsHref,
  className = "",
}: {
  googleUrl: string;
  outlookUrl: string;
  icsHref: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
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

  const itemClass =
    "flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-fg no-underline transition-colors hover:bg-surface-muted";

  return (
    <div ref={ref} className={`relative inline-block ${className}`}>
      <button
        type="button"
        className="btn-secondary btn-sm"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="calendar" className="h-4 w-4" />
        Add to calendar
        <span aria-hidden="true" className="text-xs opacity-70">▾</span>
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Choose calendar app"
          className="absolute right-0 z-30 mt-1.5 w-56 rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow-md)]"
        >
          <a
            role="menuitem"
            className={itemClass}
            href={googleUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
          >
            <span className="font-medium">Google Calendar</span>
            <span className="muted text-xs">1-click ↗</span>
          </a>
          <a
            role="menuitem"
            className={itemClass}
            href={outlookUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
          >
            <span className="font-medium">Outlook / Office 365</span>
            <span className="muted text-xs">1-click ↗</span>
          </a>
          <a
            role="menuitem"
            className={`${itemClass} border-t border-line/70 mt-1 pt-2`}
            href={icsHref}
            onClick={() => setOpen(false)}
          >
            <span className="font-medium">Apple / Other (.ics)</span>
            <span className="muted text-xs">File</span>
          </a>
        </div>
      )}
    </div>
  );
}
