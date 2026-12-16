"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { useViewportMenu } from "@/lib/use-viewport-menu";

/**
 * 1-click "Add to calendar" dropdown offering Google Calendar, Outlook / Office 365,
 * and an Apple Calendar / .ics download. Uses viewport-aware positioning so it never
 * clips off the screen edges on narrow smartphones.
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
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuStyle = useViewportMenu(open, triggerRef, menuRef, "left");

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

  const itemClass =
    "flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-fg no-underline transition-colors hover:bg-surface-muted";

  return (
    <div ref={wrapRef} className={`relative inline-block ${className}`}>
      <button
        ref={triggerRef}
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
          ref={menuRef}
          role="menu"
          aria-label="Choose calendar app"
          style={menuStyle}
          className="z-50 w-56 rounded-xl border border-line-strong bg-surface p-1.5 shadow-xl"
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
            className={`${itemClass} mt-1 border-t border-line/70 pt-2`}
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
