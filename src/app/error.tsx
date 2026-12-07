"use client";

import { ErrorView } from "@/components/ErrorView";

/** Last-resort error boundary (a layout itself failed), so there is no header or footer here. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorView reset={reset} digest={error.digest} />;
}
