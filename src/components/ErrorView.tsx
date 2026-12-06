"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

/** Friendly fallback when a transient database or network error happens; links stay inside the project when there is one. */
export function ErrorView({ reset }: { reset: () => void }) {
  const { project } = useParams<{ project?: string }>();
  const base = project ? `/${project}` : "";
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4 px-4 py-8">
      <p className="eyebrow">Briefly unavailable</p>
      <h1 className="text-3xl font-extrabold">Something went wrong</h1>
      <p className="muted">
        The booking page may be briefly busy. Try again in a few seconds — or simply walk in to the lab room, since booking is always optional.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={reset} className="btn">Try again</button>
        <Link className="btn-secondary" href={base || "/"}>Back to schedule</Link>
        <Link className="btn-secondary" href={`${base}/contact`}>Contact</Link>
      </div>
    </div>
  );
}
