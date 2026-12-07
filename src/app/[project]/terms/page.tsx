import type { Metadata } from "next";
import { TermsNotice } from "@/components/TermsNotice";
import { projectPath } from "@/lib/project";

export const metadata: Metadata = { title: "Terms of use" };

/** Lab-scoped terms of use (links back to this lab's schedule, My bookings, and Privacy notice). */
export default async function TermsPage() {
  const base = await projectPath();
  return <TermsNotice base={base} />;
}
