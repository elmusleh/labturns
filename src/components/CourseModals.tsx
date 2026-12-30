"use client";

import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";
import type { Course, Project } from "@/lib/public";

function slugifyCourse(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

type CourseFormModalProps = {
  action: (formData: FormData) => Promise<void>;
  project: Pick<
    Project,
    | "term_label"
    | "lecturer_name"
    | "coordinator_email"
    | "access_mode"
    | "allowed_domains"
    | "teams_mode"
    | "teams_max_size"
    | "retention_mode"
    | "delete_after"
    | "max_upcoming_bookings"
    | "max_bookings_per_hardware"
    | "booking_window_days"
  >;
  course?: Course | null;
  triggerLabel?: string;
  triggerClassName?: string;
};

/**
 * Add or Edit an internal course inside a multi-course physical lab workspace.
 * Every course has its own top-level URL slug, branding, optional access/team/limit/retention overrides.
 */
export function CourseFormModal({
  action,
  project,
  course = null,
  triggerLabel,
  triggerClassName,
}: CourseFormModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const uid = useId();
  const isEdit = Boolean(course);

  const [name, setName] = useState(course?.name ?? "");
  const [code, setCode] = useState(course?.code ?? "");
  const [slug, setSlug] = useState(course?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(isEdit);
  const [status, setStatus] = useState<string>(course?.status ?? "open");
  const [termLabel, setTermLabel] = useState(course?.term_label ?? "");
  const [lecturer, setLecturer] = useState(course?.lecturer_name ?? "");
  const [coordinator, setCoordinator] = useState(course?.coordinator_email ?? "");
  const [description, setDescription] = useState(course?.description ?? "");
  const [accessMode, setAccessMode] = useState<string>(course?.access_mode ?? "inherit");
  const [allowedDomains, setAllowedDomains] = useState((course?.allowed_domains ?? []).join(", "));
  const [privateSchedule, setPrivateSchedule] = useState(Boolean(course?.private_schedule));
  const [teamsMode, setTeamsMode] = useState<string>(course?.teams_mode ?? "inherit");
  const [teamsMaxSize, setTeamsMaxSize] = useState(course?.teams_max_size ? String(course.teams_max_size) : "");
  const [teamsLockOnBook, setTeamsLockOnBook] = useState(Boolean(course?.teams_lock_on_book));
  const [maxUpcoming, setMaxUpcoming] = useState(course?.max_upcoming_bookings ? String(course.max_upcoming_bookings) : "");
  const [maxPerHw, setMaxPerHw] = useState(course?.max_bookings_per_hardware ? String(course.max_bookings_per_hardware) : "");
  const [windowDays, setWindowDays] = useState(course?.booking_window_days ? String(course.booking_window_days) : "");
  const [expectedStudents, setExpectedStudents] = useState(course?.expected_students ? String(course.expected_students) : "");
  const [retentionMode, setRetentionMode] = useState<string>(course?.retention_mode ?? "inherit");
  const [deleteAfter, setDeleteAfter] = useState(course?.delete_after ?? "");

  const open = () => {
    setName(course?.name ?? "");
    setCode(course?.code ?? "");
    setSlug(course?.slug ?? "");
    setSlugTouched(isEdit);
    setStatus(course?.status ?? "open");
    setTermLabel(course?.term_label ?? "");
    setLecturer(course?.lecturer_name ?? "");
    setCoordinator(course?.coordinator_email ?? "");
    setDescription(course?.description ?? "");
    setAccessMode(course?.access_mode ?? "inherit");
    setAllowedDomains((course?.allowed_domains ?? []).join(", "));
    setPrivateSchedule(Boolean(course?.private_schedule));
    setTeamsMode(course?.teams_mode ?? "inherit");
    setTeamsMaxSize(course?.teams_max_size ? String(course.teams_max_size) : "");
    setTeamsLockOnBook(Boolean(course?.teams_lock_on_book));
    setMaxUpcoming(course?.max_upcoming_bookings ? String(course.max_upcoming_bookings) : "");
    setMaxPerHw(course?.max_bookings_per_hardware ? String(course.max_bookings_per_hardware) : "");
    setWindowDays(course?.booking_window_days ? String(course.booking_window_days) : "");
    setExpectedStudents(course?.expected_students ? String(course.expected_students) : "");
    setRetentionMode(course?.retention_mode ?? "inherit");
    setDeleteAfter(course?.delete_after ?? "");
    dialog.current?.showModal();
    window.requestAnimationFrame(() => nameRef.current?.focus());
  };

  const handleCodeOrName = (nextName: string, nextCode: string) => {
    if (!slugTouched) {
      const base = nextCode.trim() ? `${nextCode}-${project.term_label || "lab"}` : nextName;
      setSlug(slugifyCourse(base));
    }
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const field = "field !min-h-10 !py-1.5 text-sm";

  return (
    <>
      <button
        type="button"
        onClick={open}
        className={triggerClassName ?? (isEdit ? "btn-secondary btn-sm" : "btn btn-sm")}
      >
        <Icon name={isEdit ? "edit" : "plus"} className="h-3.5 w-3.5" />
        {triggerLabel ?? (isEdit ? "Edit course" : "Add course")}
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-title`}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(42rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <form action={handleAction} className="flex max-h-[92vh] flex-col">
          {course && <input type="hidden" name="course_id" value={course.id} />}

          <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-muted/35 px-5 py-3.5">
            <div className="min-w-0">
              <p className="eyebrow">Course</p>
              <h2 id={`${uid}-title`} className="text-lg font-extrabold">
                {isEdit ? `Edit ${course!.code || course!.name}` : "Add a course to this lab"}
              </h2>
              <p className="muted mt-0.5 text-xs">
                Students get a clean top-level URL (<code className="font-mono">/{slug || "course-code"}</code>) and only see this course&apos;s sessions and hardware.
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-9 !w-9 !px-0 shrink-0"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.5fr_0.8fr]">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-name`}>Course name</label>
                <input
                  ref={nameRef}
                  id={`${uid}-name`}
                  name="name"
                  required
                  maxLength={200}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    handleCodeOrName(e.target.value, code);
                  }}
                  placeholder="e.g. Autonomous Systems"
                  className={field}
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-code`}>Short code</label>
                <input
                  id={`${uid}-code`}
                  name="code"
                  maxLength={24}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    handleCodeOrName(name, e.target.value);
                  }}
                  placeholder="e.g. AUTSYS"
                  className={`${field} uppercase`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.5fr_0.8fr]">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-slug`}>Student URL code</label>
                <input
                  id={`${uid}-slug`}
                  name="slug"
                  required
                  maxLength={40}
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value.toLowerCase());
                  }}
                  placeholder="e.g. autsys-ws26-27"
                  className={`${field} font-mono`}
                />
                <p className="muted mt-1 text-[11px]">
                  3–40 lowercase letters, numbers, and hyphens. Old slugs redirect automatically if renamed.
                </p>
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-status`}>Status</label>
                <select id={`${uid}-status`} name="status" value={status} onChange={(e) => setStatus(e.target.value)} className={field}>
                  <option value="open">Live (open)</option>
                  <option value="draft">Draft (hidden)</option>
                  <option value="closed">Paused (read-only)</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-term`}>Term (optional override)</label>
                <input
                  id={`${uid}-term`}
                  name="term_label"
                  maxLength={60}
                  value={termLabel}
                  onChange={(e) => setTermLabel(e.target.value)}
                  placeholder={project.term_label || "Inherit lab term"}
                  className={field}
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-lecturer`}>Lecturer (optional)</label>
                <input
                  id={`${uid}-lecturer`}
                  name="lecturer_name"
                  maxLength={120}
                  value={lecturer}
                  onChange={(e) => setLecturer(e.target.value)}
                  placeholder={project.lecturer_name || "Inherit lab default"}
                  className={field}
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-coord`}>Reply-To email (optional)</label>
                <input
                  id={`${uid}-coord`}
                  name="coordinator_email"
                  type="email"
                  maxLength={254}
                  value={coordinator}
                  onChange={(e) => setCoordinator(e.target.value)}
                  placeholder={project.coordinator_email || "Inherit lab default"}
                  className={field}
                />
              </div>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-desc`}>Short description (optional)</label>
              <textarea
                id={`${uid}-desc`}
                name="description"
                rows={2}
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Shown on the directory card and course schedule header"
                className="field !min-h-[4rem] !py-2 text-sm"
              />
            </div>

            {/* Access override */}
            <div className="flex flex-col gap-2.5 border-t border-line pt-3.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Student access</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-access`}>Who can book this course</label>
                  <select id={`${uid}-access`} name="access_mode" value={accessMode} onChange={(e) => setAccessMode(e.target.value)} className={field}>
                    <option value="inherit">Inherit lab default ({project.access_mode})</option>
                    <option value="open">Anyone with an email</option>
                    <option value="domains">Allowed email domains</option>
                    <option value="invite_only">Invited emails only</option>
                  </select>
                </div>
                {accessMode === "domains" && (
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-domains`}>Allowed domains</label>
                    <input
                      id={`${uid}-domains`}
                      name="allowed_domains"
                      value={allowedDomains}
                      onChange={(e) => setAllowedDomains(e.target.value)}
                      placeholder="stud.th-deg.de, th-deg.de"
                      className={field}
                    />
                  </div>
                )}
              </div>
              {accessMode === "invite_only" && (
                <label className="flex cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    name="private_schedule"
                    checked={privateSchedule}
                    onChange={(e) => setPrivateSchedule(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>Hide schedule from signed-out visitors (only invited students &amp; staff can view it)</span>
                </label>
              )}
            </div>

            {/* Booking limits & teams overrides */}
            <details className="rounded-xl border border-line bg-surface-muted/30 p-3.5">
              <summary className="cursor-pointer text-xs font-semibold text-fg">
                Per-course booking caps, teams &amp; retention overrides (optional)
              </summary>
              <div className="mt-3 flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-mu`}>Max upcoming</label>
                    <input
                      id={`${uid}-mu`}
                      name="max_upcoming_bookings"
                      type="number"
                      min={1}
                      max={50}
                      value={maxUpcoming}
                      onChange={(e) => setMaxUpcoming(e.target.value)}
                      placeholder={project.max_upcoming_bookings ? String(project.max_upcoming_bookings) : "Inherit"}
                      className={`${field} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-mh`}>Max / hardware</label>
                    <input
                      id={`${uid}-mh`}
                      name="max_bookings_per_hardware"
                      type="number"
                      min={1}
                      max={20}
                      value={maxPerHw}
                      onChange={(e) => setMaxPerHw(e.target.value)}
                      placeholder={project.max_bookings_per_hardware ? String(project.max_bookings_per_hardware) : "Inherit"}
                      className={`${field} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-bw`}>Window (days)</label>
                    <input
                      id={`${uid}-bw`}
                      name="booking_window_days"
                      type="number"
                      min={1}
                      max={180}
                      value={windowDays}
                      onChange={(e) => setWindowDays(e.target.value)}
                      placeholder={project.booking_window_days ? String(project.booking_window_days) : "Inherit"}
                      className={`${field} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-es`}>Class size</label>
                    <input
                      id={`${uid}-es`}
                      name="expected_students"
                      type="number"
                      min={1}
                      max={5000}
                      value={expectedStudents}
                      onChange={(e) => setExpectedStudents(e.target.value)}
                      placeholder="Optional"
                      className={`${field} tabular-nums`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-teams`}>Lab teams</label>
                    <select id={`${uid}-teams`} name="teams_mode" value={teamsMode} onChange={(e) => setTeamsMode(e.target.value)} className={field}>
                      <option value="inherit">Inherit lab default ({project.teams_mode})</option>
                      <option value="off">Off</option>
                      <option value="optional">Optional</option>
                      <option value="required">Required</option>
                    </select>
                  </div>
                  {teamsMode !== "inherit" && teamsMode !== "off" && (
                    <div>
                      <label className="label text-xs" htmlFor={`${uid}-ts`}>Max team size</label>
                      <input
                        id={`${uid}-ts`}
                        name="teams_max_size"
                        type="number"
                        min={2}
                        max={20}
                        value={teamsMaxSize}
                        onChange={(e) => setTeamsMaxSize(e.target.value)}
                        placeholder={String(project.teams_max_size)}
                        className={`${field} tabular-nums`}
                      />
                    </div>
                  )}
                </div>
                {teamsMode !== "inherit" && teamsMode !== "off" && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      name="teams_lock_on_book"
                      checked={teamsLockOnBook}
                      onChange={(e) => setTeamsLockOnBook(e.target.checked)}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <span>Lock teams automatically once they make a booking</span>
                  </label>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-ret`}>Retention mode</label>
                    <select id={`${uid}-ret`} name="retention_mode" value={retentionMode} onChange={(e) => setRetentionMode(e.target.value)} className={field}>
                      <option value="inherit">Inherit lab default ({project.retention_mode})</option>
                      <option value="semester">Semester (delete on date)</option>
                      <option value="rolling">Rolling</option>
                    </select>
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-del`}>Delete course data after</label>
                    <input
                      id={`${uid}-del`}
                      name="delete_after"
                      type="date"
                      value={deleteAfter}
                      onChange={(e) => setDeleteAfter(e.target.value)}
                      className={`${field} tabular-nums`}
                    />
                    <p className="muted mt-1 text-[11px]">Default: {project.delete_after}. Purges only this course&apos;s PII.</p>
                  </div>
                </div>
              </div>
            </details>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" disabled={!name.trim() || !slug.trim()} pendingLabel="Saving…">
              {isEdit ? "Save course" : "Add course"}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
