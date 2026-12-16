import type { Metadata } from "next";
import Link from "next/link";
import { EditAccessModal, InviteList } from "@/components/AccessControl";
import { AddStaffModal } from "@/components/AddStaffModal";
import { EditLabContactModal } from "@/components/EditLabContactModal";
import { EditStaffModal } from "@/components/EditStaffModal";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { PageHeader } from "@/components/PageHeader";
import { SubmitButton } from "@/components/SubmitButton";
import { ACCESS_MODES } from "@/lib/access";
import { requireAdmin } from "@/lib/auth";
import { deriveDisplayName } from "@/lib/display-name";
import { formatDomainList } from "@/lib/domain";
import { STAFF_TITLE_SUGGESTIONS } from "@/lib/staff";
import { projectPath, requireProject } from "@/lib/project";
import { hasActiveSupportAccess } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import { formatDay } from "@/lib/time";
import { addAdmin, addAllowlistEmails, clearAllowlist, grantSupportAccess, removeAdmin, removeAllowlistEmail, revokeSupportAccess, saveAccess, saveContact, setCoordinator, setMyContactVisibility, updateStaffProfile } from "../actions";

export const metadata: Metadata = { title: "People & access" };

export default async function StaffPage({ searchParams }: PageProps<"/[project]/admin/staff">) {
  const [me, sp, project, base] = await Promise.all([requireAdmin(), searchParams, requireProject(), projectPath()]);
  const supabase = await createClient();
  const [{ data: admins }, { data: invited }] = await Promise.all([
    supabase.from("project_staff").select("*").eq("project_id", project.id).order("added_at"),
    supabase.from("project_allowlist").select("email").eq("project_id", project.id).order("email").limit(2000),
  ]);
  const list = admins ?? [];
  const invitedEmails = (invited ?? []).map((r) => r.email);
  const accessInfo = ACCESS_MODES.find((m) => m.value === project.access_mode) ?? ACCESS_MODES[0]!;
  const myEmail = me.email.toLowerCase();
  const coordinator = project.coordinator_email?.toLowerCase() ?? null;
  const coordinatorIsStaff = Boolean(coordinator && list.some((a) => a.email === coordinator));
  const supportActive = hasActiveSupportAccess(project);
  const supportUntilLabel =
    supportActive && project.support_access_until ? formatDay(project.support_access_until, project.timezone) : null;
  // Titles already used in this lab first, then common ones.
  const titleSuggestions = [...new Set([...list.map((a) => a.title).filter((t): t is string => Boolean(t)), ...STAFF_TITLE_SUGGESTIONS])];

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="People & access"
        description="Manage staff, the student-facing lab contact page, and who can book this lab."
      />

      <Flash ok={sp.ok} error={sp.error} />

      <section className="card flex flex-col gap-4" aria-labelledby="s-staff">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="s-staff" className="text-xl font-semibold">Staff</h2>
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">{list.length}</span>
            </div>
            <p className="muted mt-1 text-sm">
              Staff have full admin access to this lab (you can add, edit, or remove staff here as long as at least one remains). Each person decides whether they appear on the public Lab contact page.
            </p>
          </div>
          <div className="no-print">
            <AddStaffModal action={addAdmin} allowedDomains={project.allowed_domains} titleSuggestions={titleSuggestions} />
          </div>
        </div>
        <ul className="card flex flex-col divide-y divide-line !py-1">
          {list.map((a) => {
            const isMe = a.email === myEmail;
            const displayName = deriveDisplayName(a.email);
            return (
              <li key={a.email} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <div>
                    <span className="font-semibold text-fg">
                      {displayName || a.email}
                      {isMe && <span className="muted ml-1.5 text-xs font-normal">(you)</span>}
                    </span>
                    {displayName && <span className="muted block break-all text-xs">{a.email}</span>}
                  </div>
                  <span className="flex flex-wrap items-center gap-1.5 text-xs">
                    {a.title ? (
                      <span className="rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 font-semibold text-accent">{a.title}</span>
                    ) : (
                      <span className="muted">No title</span>
                    )}
                    {a.room && <span className="muted">· {a.room}</span>}
                    {a.email === coordinator && (
                      <span className="rounded bg-accent px-2 py-0.5 font-semibold text-accent-fg">Coordinator</span>
                    )}
                    {a.show_on_contact && (
                      <span className="rounded bg-good-bg px-2 py-0.5 font-semibold text-good">On Lab contact</span>
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isMe && (
                    <form action={setMyContactVisibility}>
                      <input type="hidden" name="show" value={a.show_on_contact ? "no" : "yes"} />
                      <SubmitButton className="btn-secondary btn-sm" pendingLabel="Saving…">
                        {a.show_on_contact ? "Hide me from Lab contact" : "Show me on Lab contact"}
                      </SubmitButton>
                    </form>
                  )}
                  {a.email !== coordinator && (
                    <form action={setCoordinator}>
                      <input type="hidden" name="email" value={a.email} />
                      <SubmitButton className="btn-secondary btn-sm" pendingLabel="Saving…">Make coordinator</SubmitButton>
                    </form>
                  )}
                  <EditStaffModal
                    action={updateStaffProfile}
                    email={a.email}
                    title={a.title}
                    room={a.room}
                    titleSuggestions={titleSuggestions}
                    dangerAction={
                      list.length > 1 ? (
                        <Confirm label="Remove staff" title="Remove staff access?">
                          <p><b>{a.email}</b> will no longer be able to open this lab&apos;s admin pages.</p>
                          <form action={removeAdmin}>
                            <input type="hidden" name="email" value={a.email} />
                            <button className="btn-danger" type="submit">Remove access</button>
                          </form>
                        </Confirm>
                      ) : undefined
                    }
                  />
                </div>
              </li>
            );
          })}
        </ul>
        {list.length <= 1 && (
          <p className="muted text-xs">
            Only one staff member is listed. Add another before removing access.
          </p>
        )}
      </section>

      <section className="card flex flex-col gap-4" aria-labelledby="s-contact">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="s-contact" className="text-xl font-semibold">Lab contact</h2>
            <p className="muted mt-1 text-sm">
              What students see on the Lab contact page. Choosing a Coordinator only sets the contact email and Reply-To address — it does not add or remove admin access.
            </p>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            <Link className="btn-secondary btn-sm" href={`${base}/contact`}>View page</Link>
            <EditLabContactModal
              action={saveContact}
              coordinatorEmail={project.coordinator_email}
              contactNote={project.contact_note}
              staff={list.map((a) => ({ email: a.email, title: a.title }))}
            />
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="muted font-semibold">Coordinator</dt>
          <dd className="min-w-0 break-all">
            {project.coordinator_email ?? <span className="muted">Not set: use Make coordinator on a staff row</span>}
            {project.coordinator_email && !coordinatorIsStaff && (
              <span className="mt-1 block text-xs font-semibold text-warn">
                Not one of this lab&apos;s staff. Use Make coordinator on a staff row, or Edit to change it.
              </span>
            )}
          </dd>
          <dt className="muted font-semibold">Note</dt>
          <dd className="min-w-0 whitespace-pre-line">{project.contact_note ?? <span className="muted">None</span>}</dd>
          <dt className="muted font-semibold">Listed staff</dt>
          <dd>
            {list.filter((a) => a.show_on_contact).length > 0 ? (
              list.filter((a) => a.show_on_contact).map((a) => a.title ?? a.email).join(", ")
            ) : (
              <span className="muted">Nobody yet</span>
            )}
          </dd>
        </dl>
      </section>

      <section id="access" className="card flex scroll-mt-36 flex-col gap-4 sm:scroll-mt-28" aria-labelledby="s-access">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="s-access" className="text-xl font-semibold">Booking access</h2>
            <p className="muted mt-1 text-sm">Usually set once per lab. Staff can always book and manage it.</p>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            <EditAccessModal
              action={saveAccess}
              accessMode={project.access_mode}
              allowedDomains={project.allowed_domains}
              privateSchedule={project.private_schedule}
              invitedCount={invitedEmails.length}
            />
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="muted font-semibold">Access</dt>
          <dd>
            <span className="font-semibold">{accessInfo.title}</span>
            <span className="muted block text-xs">{accessInfo.subtitle}</span>
          </dd>
          {project.access_mode === "domains" && (
            <>
              <dt className="muted font-semibold">Domains</dt>
              <dd className="min-w-0 break-all font-mono text-xs">{formatDomainList(project.allowed_domains) || "None"}</dd>
            </>
          )}
          {project.access_mode === "invite_only" && (
            <>
              <dt className="muted font-semibold">Schedule</dt>
              <dd>{project.private_schedule ? "Hidden from people who aren't invited" : "Visible to anyone with the link"}</dd>
              <dt className="muted font-semibold">Invited</dt>
              <dd className="tabular-nums">{invitedEmails.length === 1 ? "1 person" : `${invitedEmails.length} people`}</dd>
            </>
          )}
        </dl>
        {(project.access_mode === "invite_only" || invitedEmails.length > 0) && (
          <InviteList
            emails={invitedEmails}
            active={project.access_mode === "invite_only"}
            addAction={addAllowlistEmails}
            removeAction={removeAllowlistEmail}
            clearAction={clearAllowlist}
          />
        )}
      </section>

      <section id="support-access" className="card flex scroll-mt-36 flex-col gap-3 sm:scroll-mt-28" aria-labelledby="s-support-access">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="s-support-access" className="text-xl font-semibold">Platform operator support access</h2>
            <p className="muted mt-1 text-sm">
              {supportActive && supportUntilLabel ? (
                <>
                  Temporary support access is <b className="text-fg">active until {supportUntilLabel}</b>. The platform operator can inspect this lab to help troubleshoot, and you can revoke access anytime.
                </>
              ) : (
                <>
                  <b className="text-fg">Off (default)</b> — only the staff listed above can view this lab&apos;s bookings, teams, and settings. Enable temporary 7-day access only if you ask the platform operator for help.
                </>
              )}
            </p>
          </div>
          <div className="no-print shrink-0">
            {supportActive ? (
              <form action={revokeSupportAccess}>
                <SubmitButton className="btn-secondary btn-sm" pendingLabel="Revoking…">
                  Revoke access now
                </SubmitButton>
              </form>
            ) : (
              <form action={grantSupportAccess}>
                <SubmitButton className="btn-secondary btn-sm" pendingLabel="Enabling…">
                  Grant 7-day support access
                </SubmitButton>
              </form>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
