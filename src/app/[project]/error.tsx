"use client";

import { ErrorView } from "@/components/ErrorView";

/** Error boundary for the pages below this folder; the header and footer stay in place. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorView reset={reset} digest={error.digest} />;
}
