"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Refreshes server-rendered seat counts when a student returns to this tab
 * after more than 3 minutes away, avoiding redundant SSR reloads on quick app switches.
 */
const FOCUS_REFRESH_AFTER_MS = 180_000;

export function AutoRefreshOnFocus() {
  const router = useRouter();
  const hiddenAt = useRef<number | null>(null);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
      } else if (hiddenAt.current && Date.now() - hiddenAt.current > FOCUS_REFRESH_AFTER_MS) {
        hiddenAt.current = null;
        router.refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [router]);

  return null;
}
