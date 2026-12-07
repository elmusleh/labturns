import type { Metadata } from "next";
import Link from "next/link";
import { Flash } from "@/components/Flash";
import { GuideFaqsEditor } from "@/components/GuideFaqsEditor";
import { SubmitButton } from "@/components/SubmitButton";
import { RetentionSettingsEditor } from "@/components/RetentionSettingsEditor";
import { ScheduleEndEditor } from "@/components/ScheduleEndEditor";
import { UnsavedChangesGuard } from "@/components/UnsavedChangesGuard";
import { env } from "@/lib/env";
import { projectHref, suggestProjectSlug } from "@/lib/paths";
import { parseGuideFaqs } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import { berlinDay, COMMON_TIMEZONES, safeTimeZone } from "@/lib/time";
import { requireAdmin } from "@/lib/auth";
import { requireProject } from "@/lib/project";
import { saveSettings } from "../actions";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: PageProps<"/[project]/admin/settings">) {
  const sp = await searchParams;
  const supabase = await createClient();
  const project = await requireProject();
  await requireAdmin();
  const nowIso = new Date().toISOString();
  const [{ data: s }, { data: latestSession }, { count: activeSeriesCount }] = await Promise.all([
    supabase.from("projects").select("*").eq("id", project.id).single(),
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
  ]);
  if (!s) return <p>Settings row missing. Run the seed.</p>;
  const currentTz = safeTimeZone(s.timezone);
  const timezoneOptions = COMMON_TIMEZONES.some((z) => z.id === currentTz)
    ? COMMON_TIMEZONES
    : [{ id: currentTz, label: currentTz }, ...COMMON_TIMEZONES];
  const latestUpcomingSessionDay = latestSession?.starts_at ? berlinDay(new Date(latestSession.starts_at), currentTz) : null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-extrabold">Settings</h1>
        <p className="muted">How this lab runs and the text people see. Turn length, break and students per group are set under Sessions → Session settings and on each hardware type.</p>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      <UnsavedChangesGuard formId="settings-form" />
      <form id="settings-form" action={saveSettings} className="flex flex-col gap-6">
        <section className="card flex flex-col gap-4" aria-labelledby="s-course">
          <h2 id="s-course" className="text-xl font-semibold">Course &amp; booking defaults</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="status">Lab status</label>
              <select id="status" name="status" className="field" defaultValue={s.status}>
                <option value="draft">Draft — hidden, only this lab&apos;s admins see it</option>
                <option value="open">Live — open for booking</option>
                <option value="closed">Paused — schedule visible, bookings paused</option>
                {s.status === "archived" && <option value="archived">Archived — data purged</option>}
              </select>
              <p className="muted mt-1 text-sm">Participants can only book while the lab is Live.</p>
            </div>
            <div>
              <label className="label" htmlFor="description">Short description</label>
              <textarea id="description" name="description" className="field" rows={2} maxLength={500} defaultValue={s.description}
                placeholder="One or two sentences describing what this lab is about." />
            </div>
            <Field id="course_name" label="Course name" defaultValue={s.course_name} />
            <Field id="institution_name" label="University or institution (optional)" defaultValue={s.institution_name} required={false} maxLength={160}
              hint="Shown as “… at <name>” on this lab's Lab contact page. Leave empty to leave it out. e.g. “Deggendorf Institute of Technology”." />
            <Field id="term_label" label="Term / semester" defaultValue={s.term_label} required={false} maxLength={60}
              hint="Shown after the course name on the schedule, e.g. “Fall 2026/2027”. Leave empty to hide." />
            <Field id="course_code" label="Short code" defaultValue={s.course_code} required={false} maxLength={24}
              hint="Used in the top bar, calendar entries and share texts, e.g. “ROB-101”. Empty = course name." />
            <Field id="project_slug" label="Project URL code" defaultValue={s.project_slug} maxLength={40}
              pattern="[a-z0-9]+(-[a-z0-9]+)*" autoCapitalize="none" spellCheck={false}
              hint={`Course code + term, e.g. “${suggestProjectSlug(s.course_code || "rob-101", s.term_label || "Fall 2026")}”. Every page lives under ${env.siteUrl().replace(/^https?:\/\//, "")}/${s.project_slug}/… . Renaming keeps the old code as a redirect, but print new QR codes.`} />
            <div className="flex flex-col justify-center rounded-xl border border-line bg-surface-muted/40 px-4 py-3 text-sm">
              <p className="font-semibold text-fg">Who can book (domains &amp; invited students)</p>
              <p className="muted mt-0.5 text-xs">
                Manage open access, allowed university email domains, or an invited-only student list in{" "}
                <Link className="link font-semibold" href={`${projectHref(project.project_slug)}/admin/staff#access`}>
                  Staff &amp; access →
                </Link>
              </p>
            </div>
            <div>
              <label className="label" htmlFor="timezone">Lab timezone</label>
              <select id="timezone" name="timezone" className="field" defaultValue={currentTz}>
                {timezoneOptions.map((tz) => (
                  <option key={tz.id} value={tz.id}>{tz.label}</option>
                ))}
              </select>
              <p className="muted mt-1 text-sm">Used for session times, recurring schedules, emails, and exports.</p>
            </div>
            <Field id="max_upcoming_bookings" label="Most upcoming bookings per student" type="number" min={1} max={50}
              defaultValue={s.max_upcoming_bookings ? String(s.max_upcoming_bookings) : ""} required={false}
              hint="Leave empty for no limit. Overlapping bookings are never allowed." />
            <Field id="max_bookings_per_hardware" label="Most upcoming bookings per hardware type" type="number" min={1} max={20}
              defaultValue={s.max_bookings_per_hardware ? String(s.max_bookings_per_hardware) : ""} required={false}
              hint="Leave empty for no per-hardware cap. E.g. 1 prevents one student from holding multiple upcoming turns on the same scarce kit." />
            <Field id="booking_window_days" label="Booking window (days in advance)" type="number" min={1} max={180}
              defaultValue={s.booking_window_days ? String(s.booking_window_days) : ""} required={false}
              hint="Leave empty to allow booking any future session. E.g. 14 lets students book up to 2 weeks ahead." />
            <Field id="schedule_open_sessions_limit" label="Open sessions to keep ahead" type="number" min={1} max={50}
              defaultValue={s.schedule_open_sessions_limit ? String(s.schedule_open_sessions_limit) : ""} required={false}
              hint="Default 10. Rolling recurring schedules keep this many sessions with free spots generated ahead; when one fills up or passes, the next is added automatically. The schedule always shows every upcoming session." />
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input type="checkbox" name="waitlist_enabled" defaultChecked={s.waitlist_enabled} />
            Enable “Notify me” waitlist alerts when spots open
          </label>
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input type="checkbox" name="borrowing_enabled" defaultChecked={s.borrowing_enabled} className="mt-1" />
            <span>
              <span className="font-semibold">Enable hardware borrowing &amp; long-term in-lab reservations</span>
              <span className="muted mt-0.5 block text-xs">
                Lets staff lend units (take home) or reserve units in the lab for thesis/project students, and lets students submit requests for approval.
              </span>
            </span>
          </label>
        </section>

        <section id="s-schedule" className="card flex flex-col gap-4" aria-labelledby="s-schedule-heading">
          <h2 id="s-schedule-heading" className="text-xl font-semibold">Schedule text &amp; data retention</h2>
          <Field id="schedule_intro" label="Intro line under “Lab schedule”" defaultValue={s.schedule_intro} />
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
        </section>

        <section className="card flex flex-col gap-4" aria-labelledby="s-end">
          <div>
            <h2 id="s-end" className="text-xl font-semibold">End-of-schedule &amp; submission banner</h2>
            <p className="muted text-sm">Highlighted callout shown below the last session on the schedule page.</p>
          </div>
          <ScheduleEndEditor
            initialEnabled={s.schedule_end_enabled}
            initialEyebrow={s.schedule_end_eyebrow}
            initialTitle={s.schedule_end_title}
            initialDeadlineLabel={s.submission_label}
            initialDeadlineDate={s.submission_date ?? ""}
            initialNote={s.schedule_end_note}
          />
        </section>

        <section className="card flex flex-col gap-4" aria-labelledby="s-guide">
          <div>
            <h2 id="s-guide" className="text-xl font-semibold">Guide page text</h2>
            <p className="muted text-sm">Hardware list and session schedule on /guide update automatically from Admin.</p>
          </div>
          <Field id="guide_intro" label="Guide subtitle" defaultValue={s.guide_intro} />
          <div>
            <label className="label" htmlFor="guide_key_points">Key points (one per line)</label>
            <textarea
              id="guide_key_points"
              name="guide_key_points"
              maxLength={2000}
              rows={5}
              defaultValue={s.guide_key_points}
              className="field"
              placeholder="Title: Short explanation…"
            />
            <p className="muted mt-1 text-sm">Use “Title: text” to bold the title. Leave empty to hide this section.</p>
          </div>
          <div>
            <label className="label" htmlFor="guide_extra_note">Additional guide note (optional)</label>
            <textarea id="guide_extra_note" name="guide_extra_note" maxLength={1000} rows={3} defaultValue={s.guide_extra_note ?? ""} className="field"
              placeholder="Optional course-specific instructions, software links, or announcements shown on /guide…" />
          </div>
        </section>

        <section className="card flex flex-col gap-4" aria-labelledby="s-faq">
          <h2 id="s-faq" className="text-xl font-semibold">Questions (FAQ)</h2>
          <GuideFaqsEditor initial={parseGuideFaqs(s.guide_faqs)} />
        </section>

        <div className="no-print sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur">
          <p className="muted text-xs">Saves every section on this page. Coordinator contact is on the Staff page.</p>
          <SubmitButton className="btn w-full sm:w-auto" pendingLabel="Saving…">Save settings</SubmitButton>
        </div>
      </form>

    </div>
  );
}

function Field(props: {
  id: string; label: string; defaultValue: string; type?: string; min?: number; max?: number; step?: number; required?: boolean;
  maxLength?: number; pattern?: string; autoCapitalize?: string; spellCheck?: boolean; hint?: string;
}) {
  const { id, label, hint, required = true, ...rest } = props;
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} name={id} className="field" required={required} {...rest} />
      {hint && <p className="muted mt-1 text-sm">{hint}</p>}
    </div>
  );
}
