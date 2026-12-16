import type { Metadata } from "next";
import { Flash } from "@/components/Flash";
import { GuideFaqsEditor } from "@/components/GuideFaqsEditor";
import { SubmitButton } from "@/components/SubmitButton";
import { RetentionSettingsEditor } from "@/components/RetentionSettingsEditor";
import { ScheduleEndEditor } from "@/components/ScheduleEndEditor";
import { UnsavedChangesGuard } from "@/components/UnsavedChangesGuard";
import { suggestProjectSlug } from "@/lib/paths";
import { parseGuideFaqs } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import { berlinDay, COMMON_TIMEZONES, safeTimeZone } from "@/lib/time";
import { requireAdmin } from "@/lib/auth";
import { requireProject } from "@/lib/project";
import { saveBookingRules, saveGuideContent, saveLabBasics, saveRetentionSettings, saveScheduleContent } from "../actions";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: PageProps<"/[project]/admin/settings">) {
  const sp = await searchParams;
  const supabase = await createClient();
  const project = await requireProject();
  await requireAdmin();
  const nowIso = new Date().toISOString();
  const [{ data: s }, { data: latestSession }, { count: activeSeriesCount }] = await Promise.all([
    supabase.from("projects").select("*").eq("id", project.id).single(),
    supabase.from("sessions").select("starts_at").eq("project_id", project.id).eq("cancelled", false).gt("ends_at", nowIso).order("starts_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("session_series").select("id", { count: "exact", head: true }).eq("project_id", project.id).eq("active", true),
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
        <p className="muted">Configure this lab&apos;s identity, booking rules, data retention, and student-facing text. Access permissions are managed under Staff &amp; access.</p>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      <section className="card flex flex-col gap-4" aria-labelledby="s-basics">
        <div>
          <h2 id="s-basics" className="text-xl font-semibold">Lab basics</h2>
          <p className="muted text-sm">The lab&apos;s identity, status, and regional settings.</p>
        </div>
        <UnsavedChangesGuard formId="lab-basics-form" />
        <form id="lab-basics-form" action={saveLabBasics} className="flex flex-col gap-4">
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
              hint="Shown on this lab&apos;s Lab contact page. Leave empty to leave it out." />
            <Field id="term_label" label="Term / semester" defaultValue={s.term_label} required={false} maxLength={60}
              hint="Shown after the course name on the schedule. Leave empty to hide." />
            <Field id="course_code" label="Short code" defaultValue={s.course_code} required={false} maxLength={24}
              hint="Used in the top bar, calendar entries, and share texts." />
            <Field id="project_slug" label="Project URL code" defaultValue={s.project_slug} maxLength={40}
              pattern="[a-z0-9]+(-[a-z0-9]+)*" autoCapitalize="none" spellCheck={false}
              hint={`Course code + term, e.g. “${suggestProjectSlug(s.course_code || "rob-101", s.term_label || "Fall 2026")}”. Renaming keeps the old code as a redirect.`} />
            <div>
              <label className="label" htmlFor="timezone">Lab timezone</label>
              <select id="timezone" name="timezone" className="field" defaultValue={currentTz}>
                {timezoneOptions.map((tz) => <option key={tz.id} value={tz.id}>{tz.label}</option>)}
              </select>
              <p className="muted mt-1 text-sm">Used for session times, recurring schedules, emails, and exports.</p>
            </div>
          </div>
          <SaveRow text="Saves the lab identity and status." />
        </form>
      </section>

      <section className="card flex flex-col gap-4" aria-labelledby="s-booking">
        <div>
          <h2 id="s-booking" className="text-xl font-semibold">Booking rules</h2>
          <p className="muted text-sm">Limits and timing rules that control how students reserve turns.</p>
        </div>
        <UnsavedChangesGuard formId="booking-rules-form" />
        <form id="booking-rules-form" action={saveBookingRules} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="max_upcoming_bookings" label="Most upcoming bookings per student" type="number" min={1} max={50}
              defaultValue={s.max_upcoming_bookings ? String(s.max_upcoming_bookings) : ""} required={false}
              hint="Counts upcoming sessions only — finished sessions free up automatically. Leave empty for no limit." />
            <Field id="max_bookings_per_hardware" label="Most upcoming bookings per hardware type" type="number" min={1} max={20}
              defaultValue={s.max_bookings_per_hardware ? String(s.max_bookings_per_hardware) : ""} required={false}
              hint="Counts upcoming sessions only — once a session ends, students can book that hardware again. Leave empty for no cap." />
            <Field id="booking_window_days" label="Booking window (days in advance)" type="number" min={1} max={180}
              defaultValue={s.booking_window_days ? String(s.booking_window_days) : ""} required={false}
              hint="Leave empty to allow booking any future session." />
            <Field id="schedule_open_sessions_limit" label="Open sessions to keep ahead" type="number" min={1} max={50}
              defaultValue={s.schedule_open_sessions_limit ? String(s.schedule_open_sessions_limit) : ""} required={false}
              hint="Recurring schedules keep this many sessions with free spots generated ahead." />
            <Field id="expected_students" label="Expected total students (optional)" type="number" min={1} max={5000}
              defaultValue={s.expected_students ? String(s.expected_students) : ""} required={false}
              hint="Used for the Capacity forecast in Admin → Bookings (and optional shortage alerts). Adjust anytime for your class size." />
          </div>
          <div className="flex flex-col gap-2">
            <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
              <input type="checkbox" name="waitlist_enabled" defaultChecked={s.waitlist_enabled} />
              Enable “Notify me” waitlist alerts when spots open
            </label>
            <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
              <input type="checkbox" name="capacity_alerts_enabled" defaultChecked={s.capacity_alerts_enabled} />
              Email staff when remaining capacity falls short of expected students
            </label>
            <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
              <input type="checkbox" name="notify_teammates" defaultChecked={s.notify_teammates} />
              Email teammates automatically when added to a team booking
            </label>
          </div>
          <SaveRow text="Saves booking limits, class size, and notification behaviour." />
        </form>
      </section>

      <section className="card flex flex-col gap-4" aria-labelledby="s-retention">
        <div>
          <h2 id="s-retention" className="text-xl font-semibold">Data retention</h2>
          <p className="muted text-sm">Choose how long booking data is kept and when this lab is archived. These settings affect deletion, so they have their own save action.</p>
        </div>
        <UnsavedChangesGuard formId="retention-form" />
        <form id="retention-form" action={saveRetentionSettings} className="flex flex-col gap-4">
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
          <SaveRow text="Saves deletion and archiving dates." />
        </form>
      </section>

      <section className="card flex flex-col gap-4" aria-labelledby="s-schedule-content">
        <div>
          <h2 id="s-schedule-content" className="text-xl font-semibold">Student-facing pages</h2>
          <p className="muted text-sm">Edit the copy students see on the schedule page.</p>
        </div>
        <UnsavedChangesGuard formId="schedule-content-form" />
        <form id="schedule-content-form" action={saveScheduleContent} className="flex flex-col gap-4">
          <Field id="schedule_intro" label="Intro line under “Lab schedule”" defaultValue={s.schedule_intro} />
          <ScheduleEndEditor
            initialEnabled={s.schedule_end_enabled}
            initialEyebrow={s.schedule_end_eyebrow}
            initialTitle={s.schedule_end_title}
            initialDeadlineLabel={s.submission_label}
            initialDeadlineDate={s.submission_date ?? ""}
            initialNote={s.schedule_end_note}
          />
          <SaveRow text="Saves schedule copy and the end-of-schedule banner." />
        </form>
      </section>

      <section className="card flex flex-col gap-4" aria-labelledby="s-guide-content">
        <div>
          <h2 id="s-guide-content" className="text-xl font-semibold">Guide page</h2>
          <p className="muted text-sm">Edit the Guide copy. Hardware and session details update automatically from the other admin pages.</p>
        </div>
        <UnsavedChangesGuard formId="guide-content-form" />
        <form id="guide-content-form" action={saveGuideContent} className="flex flex-col gap-4">
          <Field id="guide_intro" label="Guide subtitle" defaultValue={s.guide_intro} />
          <div>
            <label className="label" htmlFor="guide_key_points">Key points (one per line)</label>
            <textarea id="guide_key_points" name="guide_key_points" maxLength={2000} rows={5} defaultValue={s.guide_key_points} className="field"
              placeholder="Title: Short explanation…" />
            <p className="muted mt-1 text-sm">Use “Title: text” to bold the title. Leave empty to hide this section.</p>
          </div>
          <div>
            <label className="label" htmlFor="guide_extra_note">Additional guide note (optional)</label>
            <textarea id="guide_extra_note" name="guide_extra_note" maxLength={1000} rows={3} defaultValue={s.guide_extra_note ?? ""} className="field"
              placeholder="Optional course-specific instructions, software links, or announcements shown on /guide…" />
          </div>
          <div className="border-t border-line pt-5">
            <h3 className="font-semibold">Questions (FAQ)</h3>
            <GuideFaqsEditor initial={parseGuideFaqs(s.guide_faqs)} />
          </div>
          <SaveRow text="Saves Guide copy and FAQs." />
        </form>
      </section>
    </div>
  );
}

function SaveRow({ text }: { text: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <p className="muted text-xs">{text}</p>
      <SubmitButton className="btn w-full sm:w-auto" pendingLabel="Saving…">Save</SubmitButton>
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
