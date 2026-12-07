import type { Metadata } from "next";
import { AddStaffModal } from "@/components/AddStaffModal";
import { EditStaffModal } from "@/components/EditStaffModal";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { requireAdmin } from "@/lib/auth";
import { STAFF_TITLE_SUGGESTIONS } from "@/lib/staff";
import { requireProject } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";
import { addAdmin, removeAdmin, saveContact, setMyContactVisibility, updateStaffProfile } from "../actions";

export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage({ searchParams }: PageProps<"/[project]/admin/staff">) {
  const [me, sp, project] = await Promise.all([requireAdmin(), searchParams, requireProject()]);
  const supabase = await createClient();
  const { data: admins } = await supabase.from("project_staff").select("*").eq("project_id", project.id).order("added_at");
  const list = admins ?? [];
  const myEmail = me.email.toLowerCase();
  // Titles already used in this lab first, then common ones.
  const titleSuggestions = [...new Set([...list.map((a) => a.title).filter((t): t is string => Boolean(t)), ...STAFF_TITLE_SUGGESTIONS])];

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
          <AddStaffModal action={addAdmin} allowedDomains={project.allowed_domains} titleSuggestions={titleSuggestions} />
        </div>
      </div>

      <Flash ok={sp.ok} error={sp.error} />

      <section className="flex flex-col gap-3" aria-labelledby="s-staff">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="s-staff" className="text-xl font-semibold">Staff</h2>
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">{list.length}</span>
        </div>
        <p className="muted text-sm">
          Students only see a staff member&apos;s email, title and room, and only after that person chooses
          <b className="text-fg"> Show me on Contact</b> on their own row. Titles and rooms are also suggested when you pick a
          session contact.
        </p>
        <ul className="card flex flex-col divide-y divide-line !py-1">
          {list.map((a) => {
            const isMe = a.email === myEmail;
            return (
              <li key={a.email} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="break-all">
                    {a.email}
                    {isMe && <span className="muted ml-1.5 text-xs font-semibold">(you)</span>}
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 text-xs">
                    {a.title ? (
                      <span className="rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 font-semibold text-accent">{a.title}</span>
                    ) : (
                      <span className="muted">No title</span>
                    )}
                    {a.room && <span className="muted">· {a.room}</span>}
                    {a.show_on_contact && (
                      <span className="rounded bg-good-bg px-2 py-0.5 font-semibold text-good">On Contact page</span>
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isMe && (
                    <form action={setMyContactVisibility}>
                      <input type="hidden" name="show" value={a.show_on_contact ? "no" : "yes"} />
                      <SubmitButton className="btn-secondary btn-sm" pendingLabel="Saving…">
                        {a.show_on_contact ? "Hide me from Contact" : "Show me on Contact"}
                      </SubmitButton>
                    </form>
                  )}
                  <EditStaffModal action={updateStaffProfile} email={a.email} title={a.title} room={a.room} titleSuggestions={titleSuggestions} />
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
                </div>
              </li>
            );
          })}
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
              list="staff-emails"
            />
            <datalist id="staff-emails">
              {list.map((a) => (
                <option key={a.email} value={a.email}>{a.title ?? ""}</option>
              ))}
            </datalist>
            <p className="muted mt-1 text-sm">Pick a staff member or type any address.</p>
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
