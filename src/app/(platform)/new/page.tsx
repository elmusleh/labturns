import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { Flash } from "@/components/Flash";
import { NewProjectForm } from "@/components/NewProjectForm";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { listProjectsSummary } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasServerTurnstile } from "@/lib/turnstile";

export const metadata: Metadata = { title: "Create a lab" };

/** Create a lab (course run or shared equipment schedule). Any signed-in user. */
export default async function NewProjectPage({ searchParams }: PageProps<"/new">) {
  const user = await requireUser();
  const sp = await searchParams;
  const admin = createAdminClient();
  const [projects, { data: staffRows }] = await Promise.all([
    listProjectsSummary(),
    admin.from("project_staff").select("project_id").eq("email", user.email.toLowerCase()),
  ]);
  const staffOf = new Set((staffRows ?? []).map((r) => r.project_id));
  const copyable = projects.filter((p) => user.isPlatformAdmin || staffOf.has(p.id));
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const from = str("from") || str("copy_from");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <BackLink href="/" label="Back to Labs" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">New lab</p>
        <h1 className="text-3xl font-extrabold">Create a lab</h1>
        <p className="muted text-sm">
          A lab has its own schedule, hardware, rules, staff, and bookings. It starts as a <b>Draft</b> that only you and its
          staff can see — finish setup in Settings and open it when ready.
        </p>
      </header>
      <Flash error={sp.error} />
      <NewProjectForm
        sources={copyable.map((p) => ({
          id: p.id,
          label: `${p.course_code || p.project_slug}${p.term_label ? ` · ${p.term_label}` : ""} — ${p.course_name}`,
        }))}
        turnstileSiteKey={hasServerTurnstile() ? env.turnstileSiteKey() : undefined}
        initial={{
          course_name: str("course_name"),
          course_code: str("course_code"),
          term_label: str("term_label"),
          project_slug: str("project_slug"),
          copy_from: copyable.some((p) => p.id === from) ? from : "",
        }}
      />
      <p className="muted text-center text-sm">
        Just exploring LabTurns?{" "}
        <Link href="/demo" className="link font-semibold">
          Open a ready-to-use Sandbox lab →
        </Link>{" "}
        (pre-filled with sample hardware, visits, and sessions — auto-deletes after 7 days).
      </p>
    </div>
  );
}
