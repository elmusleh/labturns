"use client";

import { useState } from "react";

/**
 * Compact clipboard-icon Paste button paired with an <input id={targetId}>.
 * Uses navigator.clipboard.readText() (HTTPS) and morphs to a checkmark on paste,
 * falling back gracefully by focusing the input if clipboard read is blocked.
 */
export function PasteButton({
  targetId,
  digitsOnly = false,
  className = "btn-secondary shrink-0 !w-11 !px-0",
}: {
  targetId: string;
  digitsOnly?: boolean;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "pasted" | "blocked">("idle");

  const paste = async () => {
    const input = document.getElementById(targetId) as HTMLInputElement | null;
    if (!input) return;
    try {
      const raw = await navigator.clipboard.readText();
      const cleaned = digitsOnly ? raw.replace(/\D+/g, "").slice(0, input.maxLength > 0 ? input.maxLength : 6) : raw.trim();
      if (!cleaned) {
        input.focus();
        return;
      }
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, cleaned);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
      setState("pasted");
      window.setTimeout(() => setState("idle"), 1800);
    } catch {
      input.focus();
      setState("blocked");
      window.setTimeout(() => setState("idle"), 2600);
    }
  };

  const title =
    state === "pasted"
      ? "Pasted"
      : state === "blocked"
        ? "Clipboard blocked — press Ctrl+V or long-press to paste"
        : "Paste from clipboard";

  return (
    <>
      <button
        type="button"
        onClick={paste}
        className={`${className}${state === "blocked" ? " !border-warn-border !text-warn" : ""}`}
        aria-label={title}
        title={title}
      >
        {state === "pasted" ? (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4 text-good"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        ) : (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4"
          >
            <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
            <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
          </svg>
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {state === "pasted" ? "Pasted from clipboard." : state === "blocked" ? "Clipboard blocked. Paste manually in the field." : ""}
      </span>
    </>
  );
}
