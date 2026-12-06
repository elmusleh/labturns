import type { Metadata } from "next";
import { Suspense } from "react";
import { PLATFORM_NAME } from "@/lib/brand";
import { DemoSandbox } from "./DemoSandbox";

export const metadata: Metadata = {
  title: `Interactive Demo · ${PLATFORM_NAME}`,
  description:
    "Try LabTurns in an isolated browser sandbox — book shared hardware or visit slots as a user, or switch to Admin to manage hardware, sessions, and settings with zero account or database writes.",
  robots: { index: true, follow: true },
};

export default function DemoPage() {
  return (
    <Suspense
      fallback={
        <div className="card py-8 text-sm text-muted">Loading interactive demo…</div>
      }
    >
      <DemoSandbox />
    </Suspense>
  );
}
