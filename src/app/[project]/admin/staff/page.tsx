import type { Metadata } from "next";
import { AddStaffModal } from "@/components/AddStaffModal";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { requireAdmin } from "@/lib/auth";
import { requireProject } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";
import { addAdmin, removeAdmin, saveContact } from "../actions";

export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage({ searchParams }: PageProps<"/[project]/admin/staff">) {
  const [me, sp, project] = await Promise.all([requireAdmin(), searchParams, requireProject()]);
  const supabase = await createClient();
  const { data: admins } = await supabase.from("project_staff").select("*").eq("project_id", project.id).order("added_at");
  const list = admins ?? [];
  const myEmail = me.email.toLowerCase();

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-extrabold">Staff &amp; contact</h1>
          <p className="muted mt-1 text-sm sm:text-base">
            Staff listed here can manage this lab&apos;s bookings, sessions, hardware, and settings and see participants&apos;
            emails (other labs are unaffected). Add a backup person so someone can act when you&apos;re away.
          </p>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <AddStaffModal action={addAdmin} allowedDomains={project.allowed_domains} />
        </div>
      </div>

      <Flash ok={sp.ok} error={sp.error} />

      <section className="flex flex-col gap-3" aria-labelledby="s-staff">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="s-staff" className="text-xl font-semibold">Staff</h2>
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">{list.length}</span>
        </div>
        <ul className="card flex flex-col divide-y divide-line !py-1">
          {list.map((a) => (
            <li key={a.email} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="min-w-0 break-all">
                {a.email}
                {a.email === myEmail && <span className="muted ml-1.5 text-xs font-semibold">(you)</span>}
              </span>
              {list.length > 1 ? (
                <Confirm label="Remove" title="Remove staff access?" className="btn-secondary btn-sm">
                  <p><b>{a.email}</b> will no longer be able to open this lab&apos;s admin pages.</p>
                  <form action={removeAdmin}>
                    <input type="hidden" name="email" value={a.email} />
                    <button className="btn-danger" type="submit">Remove access</button>
                  </form>
                </Confirm>
              ) : (
                <span className="muted text-xs">Last staff member: add another before removing</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card flex flex-col gap-4" aria-labelledby="s-contact">
        <div>
          <h2 id="s-contact" className="text-xl font-semibold">Coordinator contact</h2>
          <p className="muted text-sm">Shown to participants on the Contact and Privacy pages and in emails.</p>
        </div>
        <form action={saveContact} className="flex flex-col gap-4">
          <div>
            <label className="label" htmlFor="coordinator_email">Coordinator email</label>
            <input
              id="coordinator_email"
              name="coordinator_email"
              type="email"
              maxLength={254}
              defaultValue={project.coordinator_email ?? ""}
              className="field"
              autoCapitalize="none"
              spellCheck={false}
            />
          </div>
          <div>
            <label className="label" htmlFor="contact_note">Contact note (optional)</label>
            <textarea
              id="contact_note"
              name="contact_note"
              maxLength={500}
              rows={3}
              defaultValue={project.contact_note ?? ""}
              className="field"
              placeholder="e.g. office room, office hours, or a group chat link"
            />
            <p className="muted mt-1 text-sm">Stored in the database only, never in the code repository.</p>
          </div>
          <div>
            <SubmitButton className="btn w-full sm:w-auto" pendingLabel="Saving…">Save contact</SubmitButton>
          </div>
        </form>
      </section>
    </div>
  );
}
