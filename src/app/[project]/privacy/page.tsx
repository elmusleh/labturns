import type { Metadata } from "next";
import { PrivacyNotice } from "@/components/PrivacyNotice";
import { projectPath, requireProject } from "@/lib/project";

export const metadata: Metadata = { title: "Privacy" };

/** The privacy notice inside a lab: links point to this lab and its active cleanup mode is marked. */
export default async function PrivacyPage() {
  const [base, project] = await Promise.all([projectPath(), requireProject()]);
  return <PrivacyNotice base={base} retention={{ mode: project.retention_mode, days: project.rolling_retention_days }} />;
}
