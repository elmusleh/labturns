"use client";

import { useState, type ReactNode } from "react";

/**
 * Hardware card footer: keeps Edit and the Individual units toggle side-by-side in the action bar,
 * then renders the expanded Individual units list full-width across 100% of the card (no empty left column).
 */
export function HardwareUnitsPanel({
  editButton,
  unitCount,
  defaultOpen = false,
  children,
}: {
  editButton: ReactNode;
  unitCount: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="flex flex-col border-t border-line pt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {editButton}
        {unitCount > 0 && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="btn-secondary btn-sm inline-flex items-center gap-1.5"
          >
            <span>Individual units ({unitCount})</span>
            <span aria-hidden="true" className={`transition-transform ${open ? "rotate-180" : ""}`}>
              ▾
            </span>
          </button>
        )}
      </div>

      {open && unitCount > 0 && (
        <div className="mt-3 w-full border-t border-line/70 pt-3">
          {children}
        </div>
      )}
    </div>
  );
}
