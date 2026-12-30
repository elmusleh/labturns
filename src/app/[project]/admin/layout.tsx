import Link from "next/link";
import { AdminNav } from "@/components/AdminNav";
import { SubmitButton } from "@/components/SubmitButton";
import { requireAdmin } from "@/lib/auth";
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";
import { hasActiveSupportAccess, listProjectCourses } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import { formatDay } from "@/lib/time";
import { revokeSupportAccess } from "./actions";

export default async function AdminLayout({ children }: LayoutProps<"/[project]/admin">) {
  const [me, ctx] = await Promise.all([requireAdmin(), requireRouteContext()]);
  const { project, effective, course } = ctx;
  const base = projectHref(ctx.slug);
  const workspaceBase = projectHref(project.project_slug);
  const courses = await listProjectCourses(project.id);
  const isMultiCourse = courses.length > 0;

  let isOperatorOnly = false;
  if (me.isPlatformAdmin) {
    const supabase = await createClient();
    const { count } = await supabase
      .from("project_staff")
      .select("email", { count: "exact", head: true })
      .eq("project_id", project.id)
      .eq("email", me.email.toLowerCase());
    isOperatorOnly = !count;
  }

  const supportActive = hasActiveSupportAccess(project);
  const supportUntilLabel =
    supportActive && project.support_access_until ? formatDay(project.support_access_until, project.timezone) : null;

  let scopeBadge: string | null = null;
  if (!me.isLabAdmin && me.staffCourseIds && me.staffCourseIds.length > 0) {
    const labels = courses
      .filter((c) => me.staffCourseIds!.includes(c.id))
      .map((c) => c.code || c.name);
    scopeBadge = `Course staff · ${labels.join(", ") || "Scoped"}`;
  }

  return (
    <div className="flex flex-col gap-6">
      <AdminNav
        base={base}
        flushTop={effective.status === "open"}
        isMultiCourse={isMultiCourse}
        isLabAdmin={me.isLabAdmin}
        scopeBadge={scopeBadge}
      />
      {me.isLabAdmin && course && (
        <div
          role="note"
          className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-strong/75 bg-surface-muted/50 px-4 py-2 text-xs"
        >
          <span>
            <b className="text-fg">Shared physical lab workspace:</b>{" "}
            <span className="muted">
              You opened Admin from <b className="text-fg">{course.code || course.name}</b>. Hardware, courses, and lab settings belong to{" "}
              <b className="text-fg">{project.course_name}</b>.
            </span>
          </span>
          <Link href={`${workspaceBase}/admin/bookings`} className="btn-secondary btn-sm">
            Open workspace admin
          </Link>
        </div>
      )}
      {isOperatorOnly && supportUntilLabel && (
        <div
          role="note"
          className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent-soft/50 px-4 py-2.5 text-xs"
        >
          <span>
            <b className="text-fg">Platform support access:</b>{" "}
            <span className="muted">
              Granted by this lab&apos;s staff until <b className="text-fg">{supportUntilLabel}</b>. You are not listed as staff of this lab.
            </span>
          </span>
          <form action={revokeSupportAccess}>
            <SubmitButton className="btn-secondary btn-sm" pendingLabel="Ending…">
              End support session
            </SubmitButton>
          </form>
        </div>
      )}
      {!isOperatorOnly && supportActive && supportUntilLabel && (
        <div
          role="note"
          className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn-border bg-warn-bg px-4 py-2.5 text-xs"
        >
          <span>
            <b className="text-warn">Platform operator support access is active</b>{" "}
            <span className="muted">
              until <b className="text-fg">{supportUntilLabel}</b>. Revoke anytime once your issue is resolved.
            </span>
          </span>
          <form action={revokeSupportAccess}>
            <SubmitButton className="btn-secondary btn-sm" pendingLabel="Revoking…">
              Revoke now
            </SubmitButton>
          </form>
        </div>
      )}
      {children}
    </div>
  );
}
