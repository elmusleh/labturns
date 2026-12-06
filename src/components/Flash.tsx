"use client";

import { useEffect, useState } from "react";
import { messageFor, SUCCESS } from "@/lib/errors";

/**
 * Shows the result of the last action (?ok=… or ?error=…).
 * Cleans ok/error from the URL immediately so refreshing doesn't replay it,
 * auto-dismisses success notices after 5 s, and always offers a close button.
 */
export function Flash({ ok, error }: { ok?: string | string[]; error?: string | string[] }) {
  const okKey = Array.isArray(ok) ? ok[0] : ok;
  const errKey = Array.isArray(error) ? error[0] : error;
  const message = errKey ? messageFor(errKey) : okKey && SUCCESS[okKey] ? SUCCESS[okKey] : null;
  const isError = Boolean(errKey);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const sig = `${errKey ?? ""}|${okKey ?? ""}`;
  const visible = Boolean(message) && dismissedFor !== sig;

  useEffect(() => {
    if (!message) return;
    // Strip ?ok= and ?error= from the address bar without triggering a navigation.
    const url = new URL(window.location.href);
    if (url.searchParams.has("ok") || url.searchParams.has("error")) {
      url.searchParams.delete("ok");
      url.searchParams.delete("error");
      const next = url.pathname + (url.searchParams.toString() ? `?${url.searchParams.toString()}` : "") + url.hash;
      window.history.replaceState(null, "", next);
    }
    if (!isError) {
      const t = window.setTimeout(() => setDismissedFor(sig), 5000);
      return () => window.clearTimeout(t);
    }
  }, [message, isError, sig]);

  if (!visible || !message) return null;

  return (
    <div
      role={isError ? "alert" : "status"}
      className={`mb-2 flex items-start justify-between gap-3 rounded-md border px-4 py-3 ${
        isError ? "border-bad bg-bad-bg text-bad" : "border-good bg-good-bg text-good"
      }`}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={() => setDismissedFor(sig)}
        aria-label="Dismiss message"
        title="Dismiss"
        className={`-mr-1 -mt-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-lg font-bold leading-none opacity-75 transition hover:opacity-100 ${
          isError ? "hover:bg-bad/10" : "hover:bg-good/10"
        }`}
      >
        ×
      </button>
    </div>
  );
}
