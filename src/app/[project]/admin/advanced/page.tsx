import type { Metadata } from "next";
import Link from "next/link";
import { deleteProject } from "@/app/(platform)/actions";
import { Flash } from "@/components/Flash";
import { MergeLabModal, type MergeableLabOption } from "@/components/MergeLabModal";
import { PageHeader } from "@/components/PageHeader";
import { RetentionSettingsEditor } from "@/components/RetentionSettingsEditor";
import { SubmitButton } from "@/components/SubmitButton";
import { SupportReportForm } from "@/components/SupportReportForm";
import { TypedConfirmDialog } from "@/components/TypedConfirmDialog";
import { UnsavedChangesGuard } from "@/components/UnsavedChangesGuard";
import { requireLabAdmin } from "@/lib/auth";
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";
import { listProjectCourses } from "@/lib/public";
import { splitGroupName } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { berlinDay, safeTimeZone } from "@/lib/time";
import { mergeLabAction, previewMergeLab, saveRetentionSettings, submitSupportReport } from "../actions";

export const metadata: Metadata = { title: "Advanced" };

/** Rarely used lab-wide lifecycle tools: multi-course & merging, data retention, template export, support, and deleting the lab. */
export default async function AdvancedPage({ searchParams }: PageProps<"/[project]/admin/advanced">) {
  const [sp, me, ctx, supabase] = await Promise.all([
    searchParams,
    requireLabAdmin(),
    requireRouteContext(),
    createClient(),
  ]);
  const { project } = ctx;
  const base = projectHref(ctx.slug);
  const courses = await listProjectCourses(project.id);

  const nowIso = new Date().toISOString();
  const [{ data: s }, { data: latestSession }, { count: activeSeriesCount }, { data: targetGroupRows }, { data: targetKitRows }] = await Promise.all([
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
    supabase.from("lab_groups").select("id, name, sort").eq("project_id", project.id).order("sort"),
    supabase.from("kits").select("lab_group_id").eq("project_id", project.id).eq("available", true),
  ]);

  const targetUnitsByGroup = new Map<string, number>();
  for (const k of targetKitRows ?? []) {
    targetUnitsByGroup.set(k.lab_group_id, (targetUnitsByGroup.get(k.lab_group_id) ?? 0) + 1);
  }
  const targetGroups = (targetGroupRows ?? []).map((g) => ({
    id: g.id,
    name: splitGroupName(g.name).name,
    units: targetUnitsByGroup.get(g.id) ?? 0,
  }));

  // Find other single-course non-archived labs where this user is Lab Admin so they can merge them cleanly in-app!
  const admin = createAdminClient();
  const { data: myAdminStaff } = await admin
    .from("project_staff")
    .select("project_id")
    .eq("email", me.email.toLowerCase())
    .is("course_id", null)
    .neq("project_id", project.id);
  const candidateIds = [...new Set((myAdminStaff ?? []).map((r) => r.project_id))];

  let mergeableLabs: MergeableLabOption[] = [];
  if (candidateIds.length > 0) {
    const [{ data: candProjs }, { data: candCourses }, { data: candGroups }, { data: candKits }] = await Promise.all([
      admin
        .from("projects")
        .select("id, project_slug, course_name, course_code, status")
        .in("id", candidateIds)
        .neq("status", "archived")
        .order("course_name"),
      admin.from("courses").select("project_id").in("project_id", candidateIds),
      admin.from("lab_groups").select("id, project_id, name, sort").in("project_id", candidateIds).order("sort"),
      admin.from("kits").select("project_id, lab_group_id").in("project_id", candidateIds).eq("available", true),
    ]);
    const multiCourseProjectIds = new Set((candCourses ?? []).map((c) => c.project_id));
    const unitsByCandGroup = new Map<string, number>();
    for (const k of candKits ?? []) {
      unitsByCandGroup.set(k.lab_group_id, (unitsByCandGroup.get(k.lab_group_id) ?? 0) + 1);
    }
    mergeableLabs = (candProjs ?? [])
      .filter((p) => !multiCourseProjectIds.has(p.id))
      .map((p) => ({
        id: p.id,
        slug: p.project_slug,
        name: p.course_name,
        code: p.course_code,
        groups: (candGroups ?? [])
          .filter((g) => g.project_id === p.id)
          .map((g) => ({
            id: g.id,
            name: splitGroupName(g.name).name,
            units: unitsByCandGroup.get(g.id) ?? 0,
          })),
      }));
  }

  const currentTz = safeTimeZone(s?.timezone ?? project.timezone);
  const latestUpcomingSessionDay = latestSession?.starts_at ? berlinDay(new Date(latestSession.starts_at), currentTz) : null;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Advanced"
        description="Lab-wide lifecycle tools you rarely need: multi-course workspaces, merging labs, automatic data retention, exporting a template, or permanently deleting this lab."
      />

      <Flash ok={sp.ok} error={sp.error} />

      <section id="s-merge" className="card flex scroll-mt-36 flex-col gap-4 sm:scroll-mt-28" aria-labelledby="s-merge-h">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 id="s-merge-h" className="text-xl font-semibold">Multi-course workspace &amp; lab merge</h2>
            <p className="muted text-sm">
              {courses.length > 0 ? (
                <>
                  This physical lab runs <b className="text-fg">{courses.length} {courses.length === 1 ? "course" : "courses"}</b> sharing
                  one hardware inventory. Add courses in <Link href={`${base}/admin/courses`} className="link">Admin → Courses</Link>,
                  or merge another existing single-course lab into this workspace with zero broken links and zero cancelled bookings.
                </>
              ) : (
                <>
                  Run multiple courses on the same physical robots or benches without duplicating hardware. Upgrade this lab into a
                  multi-course workspace or merge another existing lab directly into it — existing student URLs and bookings stay intact.
                </>
              )}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link href={`${base}/admin/courses`} className="btn-secondary btn-sm">
              {courses.length > 0 ? "Manage courses" : "Enable multi-course"}
            </Link>
            {mergeableLabs.length > 0 && (
              <MergeLabModal
                targetSlug={project.project_slug}
                targetName={project.course_name}
                targetNeedsConversion={courses.length === 0}
                targetTimezone={currentTz}
                targetGroups={targetGroups}
                mergeableLabs={mergeableLabs}
                previewAction={previewMergeLab}
                mergeAction={mergeLabAction}
              />
            )}
          </div>
        </div>
        {mergeableLabs.length === 0 && (
          <p className="muted text-xs">
            No other single-course labs where you are a Lab Admin are available to merge right now.
          </p>
        )}
      </section>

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
          contextSummary={`lab=${project.project_slug} · courses=${courses.length} · status=${project.status} · access=${project.access_mode} · teams=${project.teams_mode} · retention=${project.retention_mode} · tz=${currentTz}`}
        />
      </section>

      <section id="danger-zone" className="card flex scroll-mt-36 flex-wrap items-center justify-between gap-4 border-bad/40 sm:scroll-mt-28" aria-labelledby="s-danger">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="s-danger" className="text-xl font-semibold text-bad">Danger zone</h2>
          <p className="muted text-sm">
            Permanently deletes this lab, all its courses, sessions, hardware, staff, and student bookings. This cannot be undone.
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
              along with all its courses, sessions, hardware, staff, and student bookings.
            </p>
            <p className="muted">This action cannot be undone.</p>
          </TypedConfirmDialog>
        </div>
      </section>
    </div>
  );
}
