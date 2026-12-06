import type { Metadata } from "next";
import { deleteProject } from "@/app/(platform)/actions";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { TypedConfirmDialog } from "@/components/TypedConfirmDialog";
import { requireAdmin } from "@/lib/auth";
import { projectPath, requireProject } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";
import { addAdmin, removeAdmin } from "../actions";

export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage({ searchParams }: PageProps<"/[project]/admin/staff">) {
  const [me, sp, project, base] = await Promise.all([requireAdmin(), searchParams, requireProject(), projectPath()]);
  const supabase = await createClient();
  const { data: admins } = await supabase.from("project_staff").select("*").eq("project_id", project.id).order("added_at");
  const list = admins ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-extrabold">Staff &amp; access</h1>
        <p className="muted">
          Staff listed here can manage this lab&apos;s bookings, sessions, hardware, and settings and see participants&apos;
          emails (other labs are unaffected). Add a backup person so someone can act when you&apos;re away.
        </p>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      <ul className="flex flex-col gap-2">
        {list.map((a) => (
          <li key={a.email} className="card flex flex-wrap items-center justify-between gap-2">
            <span>{a.email}{a.email === me.email.toLowerCase() ? " (you)" : ""}</span>
            {list.length > 1 ? (
              <Confirm label="Remove" title="Remove staff access?">
                <p><b>{a.email}</b> will no longer be able to access the Admin panel.</p>
                <form action={removeAdmin}>
                  <input type="hidden" name="email" value={a.email} />
                  <button className="btn-danger" type="submit">Remove access</button>
                </form>
              </Confirm>
            ) : (
              <span className="muted text-xs">Last staff member — add another before removing</span>
            )}
          </li>
        ))}
      </ul>
      <form action={addAdmin} className="card flex flex-wrap items-end gap-2">
        <div className="grow">
          <label className="label" htmlFor="email">Student or staff email</label>
          <input id="email" name="email" type="email" required className="field" placeholder="name@th-deg.de or @stud.th-deg.de" />
        </div>
        <button type="submit" className="btn">Add staff</button>
      </form>

      <section id="danger-zone" className="card flex flex-col gap-3 border-bad/40" aria-labelledby="s-danger">
        <div>
          <h2 id="s-danger" className="text-xl font-semibold text-bad">Danger zone</h2>
          <p className="muted text-sm">
            Permanently deletes this lab, all its sessions, hardware, staff, and student bookings. This cannot be undone.
          </p>
        </div>
        <div>
          <TypedConfirmDialog
            action={deleteProject}
            fields={{ projectId: project.id, returnTo: `${base}/admin/staff` }}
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
