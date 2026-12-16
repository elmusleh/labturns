"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useEffect } from "react";

/** Friendly fallback when a transient database or network error happens; links stay inside the project when there is one. */
export function ErrorView({ reset, digest }: { reset: () => void; digest?: string }) {
  const { project } = useParams<{ project?: string }>();
  const pathname = usePathname();
  const base = project ? `/${project}` : "";

  useEffect(() => {
    const body = JSON.stringify({ path: pathname || "/", digest });
    if (typeof navigator !== "undefined" && navigator.sendBeacon) {
      navigator.sendBeacon("/api/error-report", new Blob([body], { type: "application/json" }));
    } else {
      fetch("/api/error-report", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
    }
  }, [pathname, digest]);

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4 px-4 py-8">
      <p className="eyebrow">Briefly unavailable</p>
      <h1 className="text-3xl font-extrabold">Something went wrong</h1>
      <p className="muted">
        This page may be briefly busy. Try again in a few seconds, or contact your lab coordinator if the problem continues.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={reset} className="btn">Try again</button>
        <Link className="btn-secondary" href={base || "/"}>{base ? "Back to schedule" : "Back to Labs"}</Link>
        <Link className="btn-secondary" href={`${base}/contact`}>Contact</Link>
      </div>
    </div>
  );
}
