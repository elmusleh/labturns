import { AdminNav } from "@/components/AdminNav";
import { SubmitButton } from "@/components/SubmitButton";
import { requireAdmin } from "@/lib/auth";
import { projectPath, requireProject } from "@/lib/project";
import { hasActiveSupportAccess } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import { formatDay } from "@/lib/time";
import { revokeSupportAccess } from "./actions";

export default async function AdminLayout({ children }: LayoutProps<"/[project]/admin">) {
  const [me, base, project] = await Promise.all([requireAdmin(), projectPath(), requireProject()]);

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

  return (
    <div className="flex flex-col gap-6">
      <AdminNav base={base} flushTop={project.status === "open"} />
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
