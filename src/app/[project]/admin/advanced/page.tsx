import type { Metadata } from "next";
import { deleteProject } from "@/app/(platform)/actions";
import { Flash } from "@/components/Flash";
import { PageHeader } from "@/components/PageHeader";
import { RetentionSettingsEditor } from "@/components/RetentionSettingsEditor";
import { SubmitButton } from "@/components/SubmitButton";
import { SupportReportForm } from "@/components/SupportReportForm";
import { TypedConfirmDialog } from "@/components/TypedConfirmDialog";
import { UnsavedChangesGuard } from "@/components/UnsavedChangesGuard";
import { requireAdmin } from "@/lib/auth";
import { projectPath, requireProject } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";
import { berlinDay, safeTimeZone } from "@/lib/time";
import { saveRetentionSettings, submitSupportReport } from "../actions";

export const metadata: Metadata = { title: "Advanced" };

/** Rarely used lab-wide lifecycle tools: data retention & auto-cleanup, exporting a reusable template, and permanently deleting the lab. */
export default async function AdvancedPage({ searchParams }: PageProps<"/[project]/admin/advanced">) {
  const [sp, project, base, supabase] = await Promise.all([
    searchParams,
    requireProject(),
    projectPath(),
    createClient(),
  ]);
  await requireAdmin();

  const nowIso = new Date().toISOString();
  const [{ data: s }, { data: latestSession }, { count: activeSeriesCount }] = await Promise.all([
    supabase
      .from("projects")
      .select("timezone, retention_mode, rolling_retention_days, last_regular_day, delete_after, delete_project_after, submission_date")
      .eq("id", project.id)
      .single(),
    supabase
      .from("sessions")
      .select("starts_at")
      .eq("project_id", project.id)
      .eq("cancelled", false)
      .gt("ends_at", nowIso)
      .order("starts_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("session_series")
      .select("id", { count: "exact", head: true })
      .eq("project_id", project.id)
      .eq("active", true),
  ]);

  const currentTz = safeTimeZone(s?.timezone ?? project.timezone);
  const latestUpcomingSessionDay = latestSession?.starts_at ? berlinDay(new Date(latestSession.starts_at), currentTz) : null;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Advanced"
        description="Lab-wide lifecycle tools you rarely need: automatic data retention, exporting a template for next term, or permanently deleting this lab."
      />

      <Flash ok={sp.ok} error={sp.error} />

      {s && (
        <section id="s-retention" className="card flex scroll-mt-36 flex-col gap-4 sm:scroll-mt-28" aria-labelledby="s-retention-h">
          <div>
            <h2 id="s-retention-h" className="text-xl font-semibold">Data retention</h2>
            <p className="muted text-sm">
              Choose how long booking data is kept and when this lab is archived. These settings affect automatic deletion, so they have their own save action.
            </p>
          </div>
          <UnsavedChangesGuard formId="retention-form" />
          <form id="retention-form" action={saveRetentionSettings} className="flex flex-col gap-4">
            <RetentionSettingsEditor
              initialMode={s.retention_mode === "rolling" ? "rolling" : "semester"}
              initialRollingDays={s.rolling_retention_days ?? 30}
              initialLastRegularDay={s.last_regular_day ?? ""}
              initialDeleteAfter={s.delete_after}
              initialDeleteProjectAfter={s.delete_project_after ?? ""}
              submissionDate={s.submission_date ?? null}
              latestUpcomingSessionDay={latestUpcomingSessionDay}
              activeSeriesCount={activeSeriesCount ?? 0}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              <p className="muted text-xs">Saves deletion and archiving dates.</p>
              <SubmitButton className="btn w-full sm:w-auto" pendingLabel="Saving…">Save</SubmitButton>
            </div>
          </form>
        </section>
      )}

      <section className="card flex flex-wrap items-center justify-between gap-4" aria-labelledby="s-template">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="s-template" className="text-xl font-semibold">Export lab template</h2>
          <p className="muted text-sm">
            Download this lab&apos;s structure (settings, hardware, sessions, recurring schedules, and guide) as a reusable{" "}
            <code className="font-mono text-fg">.json</code> file, then import it when you create next term&apos;s lab. Student
            emails, bookings, waitlists, and staff lists are never included.
          </p>
        </div>
        <a
          href={`${base}/admin/template`}
          download={`${project.project_slug}-template.json`}
          className="btn-secondary btn-sm shrink-0"
        >
          Export template (.json)
        </a>
      </section>

      <section id="s-support" className="card flex scroll-mt-36 flex-col gap-4 sm:scroll-mt-28" aria-labelledby="s-support-h">
        <div>
          <h2 id="s-support-h" className="text-xl font-semibold">Report a bug or contact support</h2>
          <p className="muted text-sm">
            Spotted a glitch or need help? Send a note directly to the platform operator — non-personal lab settings are attached automatically so you don&apos;t have to gather details by hand.
          </p>
        </div>
        <SupportReportForm
          action={submitSupportReport}
          contextSummary={`lab=${project.project_slug} · status=${project.status} · access=${project.access_mode} · teams=${project.teams_mode} · retention=${project.retention_mode} · tz=${currentTz}`}
        />
      </section>

      <section id="danger-zone" className="card flex scroll-mt-36 flex-wrap items-center justify-between gap-4 border-bad/40 sm:scroll-mt-28" aria-labelledby="s-danger">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="s-danger" className="text-xl font-semibold text-bad">Danger zone</h2>
          <p className="muted text-sm">
            Permanently deletes this lab, all its sessions, hardware, staff, and student bookings. This cannot be undone.
          </p>
        </div>
        <div className="shrink-0">
          <TypedConfirmDialog
            action={deleteProject}
            fields={{ projectId: project.id, returnTo: `${base}/admin/advanced` }}
            trigger="Permanently delete lab"
            title="Permanently delete this lab?"
            expected={project.project_slug}
            inputLabel="Type the lab code to confirm"
            confirm="Yes, permanently delete lab"
          >
            <p>
              This permanently deletes <b>{project.course_name}</b> (<code className="font-mono">{project.project_slug}</code>)
              along with all its sessions, hardware, staff, and student bookings.
            </p>
            <p className="muted">This action cannot be undone.</p>
          </TypedConfirmDialog>
        </div>
      </section>
    </div>
  );
}
