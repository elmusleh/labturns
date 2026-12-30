import type { Metadata } from "next";
import Link from "next/link";
import { CourseFormModal } from "@/components/CourseModals";
import { Flash } from "@/components/Flash";
import { Icon } from "@/components/Icon";
import { PageHeader } from "@/components/PageHeader";
import { ShareLabButton } from "@/components/ShareLabButton";
import { SubmitButton } from "@/components/SubmitButton";
import { TypedConfirmDialog } from "@/components/TypedConfirmDialog";
import { requireLabAdmin } from "@/lib/auth";
import { env } from "@/lib/env";
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";
import { listProjectCourses } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import { addCourse, convertToMultiCourse, deleteCourse, purgeCourse, updateCourse } from "../actions";

export const metadata: Metadata = { title: "Courses" };

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  open: { label: "Live", cls: "bg-good-bg text-good" },
  draft: { label: "Draft", cls: "bg-surface-muted text-muted" },
  closed: { label: "Paused", cls: "bg-warn-bg text-warn" },
  archived: { label: "Archived", cls: "bg-surface-muted text-muted" },
};

export default async function CoursesPage({ searchParams }: PageProps<"/[project]/admin/courses">) {
  await requireLabAdmin();
  const [sp, ctx, supabase] = await Promise.all([searchParams, requireRouteContext(), createClient()]);
  const { project } = ctx;
  const base = projectHref(ctx.slug);
  const courses = await listProjectCourses(project.id);
  const siteUrl = env.siteUrl();
  const nowIso = new Date().toISOString();

  // Live metrics per course
  const [{ data: sessions }, { data: bookings }, { data: invites }] =
    courses.length > 0
      ? await Promise.all([
          supabase
            .from("sessions")
            .select("id, course_ids")
            .eq("project_id", project.id)
            .eq("cancelled", false)
            .gt("ends_at", nowIso),
          supabase
            .from("bookings")
            .select("id, course_id, turns!inner(ends_at)")
            .eq("project_id", project.id)
            .eq("status", "active")
            .gt("turns.ends_at", nowIso),
          supabase.from("project_allowlist").select("course_id").eq("project_id", project.id),
        ])
      : [{ data: [] }, { data: [] }, { data: [] }];

  const upcomingSessionsFor = (courseId: string) =>
    (sessions ?? []).filter((s) => !s.course_ids || s.course_ids.includes(courseId)).length;
  const upcomingBookingsFor = (courseId: string) =>
    (bookings ?? []).filter((b) => b.course_id === courseId).length;
  const invitesFor = (courseId: string) =>
    (invites ?? []).filter((a) => a.course_id === courseId).length;

  const suggestedWorkspaceSlug = `${project.project_slug.slice(0, 32)}-lab`;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Courses"
        description="Run multiple courses on this physical lab's shared hardware. Each course gets its own student URL, access rules, bookings, and GDPR retention lifecycle while sharing the same robot & bench inventory."
        actions={
          courses.length > 0 ? <CourseFormModal action={addCourse} project={project} /> : undefined
        }
      />

      <Flash ok={sp.ok} error={sp.error} />

      {courses.length === 0 ? (
        <section className="card flex flex-col gap-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
              <Icon name="grid" className="h-5 w-5" />
            </span>
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-bold">Enable multiple courses in this lab</h2>
              <p className="muted text-sm">
                Right now <b>{project.course_name}</b> runs as a single-course lab. Upgrading turns it into a shared
                physical lab workspace and creates your first course on your exact existing URL (
                <code className="font-mono text-fg">/{project.project_slug}</code>) — zero broken QR codes and zero
                cancelled bookings.
              </p>
            </div>
          </div>

          <form action={convertToMultiCourse} className="flex flex-col gap-4 border-t border-line pt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label text-xs" htmlFor="ws-name">Physical lab workspace name</label>
                <input
                  id="ws-name"
                  name="workspace_name"
                  maxLength={200}
                  defaultValue="Robotics Lab"
                  placeholder="e.g. Robotics Lab — Campus Cham"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor="ws-slug">Workspace URL code (for staff)</label>
                <input
                  id="ws-slug"
                  name="workspace_slug"
                  required
                  maxLength={40}
                  defaultValue={suggestedWorkspaceSlug}
                  className="field !min-h-10 !py-1.5 font-mono text-sm"
                />
                <p className="muted mt-1 text-[11px]">
                  Your existing <code className="font-mono">/{project.project_slug}</code> stays live for students as Course 1.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.5fr_0.8fr]">
              <div>
                <label className="label text-xs" htmlFor="c1-name">First course name</label>
                <input
                  id="c1-name"
                  name="course_name"
                  maxLength={200}
                  defaultValue={project.course_name}
                  className="field !min-h-10 !py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor="c1-code">First course code</label>
                <input
                  id="c1-code"
                  name="course_code"
                  maxLength={24}
                  defaultValue={project.course_code}
                  className="field !min-h-10 !py-1.5 text-sm uppercase"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
              <p className="muted text-xs">
                After converting, you can add a second course (or merge another existing lab in{" "}
                <Link href={`${base}/admin/advanced#s-merge`} className="link">Admin → Advanced</Link>).
              </p>
              <SubmitButton className="btn btn-sm" pendingLabel="Upgrading…">
                Enable multi-course workspace
              </SubmitButton>
            </div>
          </form>
        </section>
      ) : (
        <ul className="flex flex-col gap-4">
          {courses.map((c) => {
            const st = STATUS_BADGE[c.status] ?? STATUS_BADGE.open;
            const sessCount = upcomingSessionsFor(c.id);
            const bkCount = upcomingBookingsFor(c.id);
            const invCount = invitesFor(c.id);
            const effectiveAccess = c.access_mode ?? project.access_mode;
            const effectiveDeleteAfter = c.delete_after ?? project.delete_after;

            return (
              <li key={c.id} className="card flex flex-col gap-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {c.code && (
                        <span className="rounded-full border border-accent/35 bg-accent-soft/80 px-2.5 py-0.5 text-xs font-bold text-accent">
                          {c.code}
                        </span>
                      )}
                      <h2 className="text-lg font-bold">{c.name}</h2>
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${st.cls}`}>{st.label}</span>
                      {c.purged_at && (
                        <span className="rounded bg-surface-muted px-2 py-0.5 text-xs font-medium text-muted">
                          PII purged
                        </span>
                      )}
                    </div>
                    <p className="muted text-xs">
                      <code className="font-mono text-fg">/{c.slug}</code>
                      {(c.term_label || project.term_label) ? ` · ${c.term_label || project.term_label}` : ""}
                      {(c.lecturer_name || project.lecturer_name) ? ` · ${c.lecturer_name || project.lecturer_name}` : ""}
                      {` · Access: ${effectiveAccess.replace("_", " ")}`}
                      {` · Delete data after ${effectiveDeleteAfter}`}
                    </p>
                    {c.description && <p className="muted text-sm">{c.description}</p>}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <ShareLabButton
                      slug={c.slug}
                      name={c.code ? `${c.code} · ${c.name}` : c.name}
                      term={c.term_label || project.term_label || null}
                      status={c.status}
                      siteUrl={siteUrl}
                    />
                    <Link href={projectHref(c.slug)} className="btn-secondary btn-sm">
                      Student view
                    </Link>
                    <CourseFormModal action={updateCourse} project={project} course={c} />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-xs">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                    <Link href={`${base}/admin/sessions?course=${c.slug}`} className="link font-medium">
                      {sessCount} upcoming {sessCount === 1 ? "session" : "sessions"}
                    </Link>
                    <Link href={`${base}/admin/bookings?course=${c.slug}`} className="link font-medium">
                      {bkCount} upcoming {bkCount === 1 ? "booking" : "bookings"}
                    </Link>
                    {effectiveAccess === "invite_only" && (
                      <Link href={`${base}/admin/staff?course=${c.slug}#access`} className="link font-medium">
                        {invCount} invited {invCount === 1 ? "email" : "emails"}
                      </Link>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <TypedConfirmDialog
                      action={purgeCourse}
                      fields={{ course_id: c.id }}
                      trigger="Purge & archive"
                      title={`Purge personal data for ${c.code || c.name}?`}
                      expected={c.slug}
                      inputLabel="Type the course URL code to confirm"
                      confirm="Purge course data & archive"
                      triggerClassName="btn-secondary btn-sm"
                    >
                      <p>
                        Permanently deletes all bookings, teammates, waitlists, teams, and invited emails belonging to{" "}
                        <b>{c.name}</b> (<code className="font-mono">{c.slug}</code>) and archives the course.
                      </p>
                      <p className="muted">
                        Shared physical hardware and all other courses in <b>{project.course_name}</b> remain completely untouched.
                      </p>
                    </TypedConfirmDialog>

                    {courses.length > 1 && bkCount === 0 && (
                      <TypedConfirmDialog
                        action={deleteCourse}
                        fields={{ course_id: c.id }}
                        trigger="Delete"
                        title={`Delete ${c.code || c.name}?`}
                        expected={c.slug}
                        inputLabel="Type the course URL code to confirm"
                        confirm="Delete course"
                        triggerClassName="btn-danger btn-sm"
                      >
                        <p>
                          Permanently removes course <b>{c.name}</b> (<code className="font-mono">{c.slug}</code>) from this lab.
                        </p>
                      </TypedConfirmDialog>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
