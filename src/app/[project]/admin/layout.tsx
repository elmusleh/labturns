import { AdminNav } from "@/components/AdminNav";
import { requireAdmin } from "@/lib/auth";
import { projectPath, requireProject } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";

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

  return (
    <div className="flex flex-col gap-6">
      <AdminNav base={base} flushTop={project.status === "open"} />
      {isOperatorOnly && (
        <div
          role="note"
          className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-strong bg-surface-muted/60 px-4 py-2.5 text-xs"
        >
          <span>
            <b className="text-fg">Platform operator view:</b>{" "}
            <span className="muted">
              You have access because your account is a platform admin, not because you are listed as staff of this lab.
            </span>
          </span>
        </div>
      )}
      {children}
    </div>
  );
}
