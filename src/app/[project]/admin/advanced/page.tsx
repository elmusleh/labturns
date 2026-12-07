import type { Metadata } from "next";
import { deleteProject } from "@/app/(platform)/actions";
import { Flash } from "@/components/Flash";
import { TypedConfirmDialog } from "@/components/TypedConfirmDialog";
import { projectPath, requireProject } from "@/lib/project";

export const metadata: Metadata = { title: "Advanced" };

/** Rarely used lab-wide tools: exporting a reusable template, and permanently deleting the lab. */
export default async function AdvancedPage({ searchParams }: PageProps<"/[project]/admin/advanced">) {
  const [sp, project, base] = await Promise.all([searchParams, requireProject(), projectPath()]);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-3xl font-extrabold">Advanced</h1>
        <p className="muted mt-1 text-sm sm:text-base">Lab-wide tools you rarely need: reuse this lab next term, or delete it.</p>
      </div>

      <Flash ok={sp.ok} error={sp.error} />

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

      <section id="danger-zone" className="card flex flex-wrap items-center justify-between gap-4 border-bad/40" aria-labelledby="s-danger">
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
