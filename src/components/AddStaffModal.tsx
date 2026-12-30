"use client";

import { useId, useRef, useState } from "react";
import type { CourseOption } from "@/components/CourseScopeAndQuotasField";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

type Props = {
  action: (formData: FormData) => Promise<void>;
  /** The lab's allowed email domains, used only to suggest an address format. */
  allowedDomains: string[];
  /** Suggested job titles (existing ones first). */
  titleSuggestions: string[];
  courses?: CourseOption[];
};

/**
 * Modal for giving one more person staff access to this lab (Lab Admin or GDPR-scoped Course Staff).
 * Email only: LabTurns stores email addresses, never names.
 */
export function AddStaffModal({ action, allowedDomains, titleSuggestions, courses = [] }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const [email, setEmail] = useState("");
  const [formKey, setFormKey] = useState(0);

  const placeholder = allowedDomains.length > 0 ? `name@${allowedDomains[0]}` : "name@example.org";

  const open = () => {
    setEmail("");
    setFormKey((k) => k + 1);
    dialog.current?.showModal();
    window.requestAnimationFrame(() => input.current?.focus());
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn btn-sm" onClick={open}>
        <Icon name="plus" />
        Add staff
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(30rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <form key={formKey} action={handleAction} className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Add staff</h2>
              <p className="muted mt-0.5 text-xs">
                They can manage this lab&apos;s bookings, sessions, hardware, and settings. Other labs are unaffected.
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-2 overflow-y-auto px-5 py-4">
            <label className="label text-xs" htmlFor={`${uid}-email`}>Email address</label>
            <input
              ref={input}
              id={`${uid}-email`}
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={placeholder}
              className="field !min-h-10 !py-1.5 text-sm"
            />
            <p className="muted text-xs">
              We email them a link to the admin pages. They sign in with this address, so no password or name is needed.
            </p>
            {courses.length > 0 && (
              <div className="mt-2">
                <label className="label text-xs" htmlFor={`${uid}-role`}>Access scope</label>
                <select id={`${uid}-role`} name="course_id" defaultValue="" className="field !min-h-10 !py-1.5 text-sm">
                  <option value="">Lab Admin — full control of all courses, hardware &amp; settings</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      Course Staff · {c.code || c.name} — GDPR-scoped to this course only
                    </option>
                  ))}
                </select>
                <p className="muted mt-1 text-[11px]">
                  Course Staff can only view bookings, teams, and invites for their assigned course.
                </p>
              </div>
            )}
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-title`}>Title (optional)</label>
                <input id={`${uid}-title`} name="title" maxLength={60} list={`${uid}-titles`} placeholder="e.g. Lab assistant"
                  className="field !min-h-10 !py-1.5 text-sm" />
                <datalist id={`${uid}-titles`}>
                  {titleSuggestions.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-room`}>Room (optional)</label>
                <input id={`${uid}-room`} name="room" maxLength={80} placeholder="e.g. B 1.23" className="field !min-h-10 !py-1.5 text-sm" />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" disabled={!email.trim()} pendingLabel="Adding…">
              Add staff
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
