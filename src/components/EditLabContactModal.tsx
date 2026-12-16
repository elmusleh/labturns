"use client";

import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

const OTHER = "__other__";

/**
 * Edit what this lab's "Lab contact" page shows: the coordinator (picked from the lab's staff, or any
 * other address) and a free-text note such as office hours or a WhatsApp number.
 */
export function EditLabContactModal({
  action,
  coordinatorEmail,
  contactNote,
  staff,
}: {
  action: (formData: FormData) => Promise<void>;
  coordinatorEmail: string | null;
  contactNote: string | null;
  staff: { email: string; title: string | null }[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const isStaff = (e: string | null) => Boolean(e && staff.some((m) => m.email === e));
  const [choice, setChoice] = useState(isStaff(coordinatorEmail) ? coordinatorEmail! : coordinatorEmail ? OTHER : "");
  const [other, setOther] = useState(isStaff(coordinatorEmail) ? "" : coordinatorEmail ?? "");
  const [formKey, setFormKey] = useState(0);
  const field = "field !min-h-10 !py-1.5 text-sm";

  const open = () => {
    setChoice(isStaff(coordinatorEmail) ? coordinatorEmail! : coordinatorEmail ? OTHER : "");
    setOther(isStaff(coordinatorEmail) ? "" : coordinatorEmail ?? "");
    setFormKey((k) => k + 1);
    dialog.current?.showModal();
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const email = choice === OTHER ? other : choice;

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="edit" className="h-3.5 w-3.5" />
        Edit
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(32rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <form key={formKey} action={handleAction} className="flex max-h-[92vh] flex-col">
          <input type="hidden" name="coordinator_email" value={email} />
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Edit lab contact</h2>
              <p className="muted mt-0.5 text-xs">Shown on this lab&apos;s Lab contact page. Emails to students reply to the coordinator.</p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8">
              ×
            </button>
          </div>

          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <div>
              <label className="label text-xs" htmlFor={`${uid}-who`}>Coordinator</label>
              <select id={`${uid}-who`} value={choice} onChange={(e) => setChoice(e.target.value)} className={field}>
                <option value="">No coordinator email</option>
                {staff.map((m) => (
                  <option key={m.email} value={m.email}>
                    {m.title ? `${m.title} · ${m.email}` : m.email}
                  </option>
                ))}
                <option value={OTHER}>Custom contact email (no admin login, e.g. shared inbox)…</option>
              </select>
              <p className="muted mt-1 text-xs">
                Picking a Coordinator only sets the public contact and email Reply-To address; it does not grant or remove staff admin permissions.
              </p>
              {choice === OTHER && (
                <input
                  type="email"
                  required
                  maxLength={254}
                  value={other}
                  onChange={(e) => setOther(e.target.value)}
                  placeholder="name@example.org"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-label="Coordinator email"
                  className={`${field} mt-2`}
                />
              )}
            </div>
            <div>
              <label className="label text-xs" htmlFor={`${uid}-note`}>Note (optional)</label>
              <textarea
                id={`${uid}-note`}
                name="contact_note"
                maxLength={500}
                rows={3}
                defaultValue={contactNote ?? ""}
                placeholder="e.g. Office hours Tue 10–12 in B 1.23 · WhatsApp +49 …"
                className="field !min-h-[5rem] !py-2 text-sm"
              />
              <p className="muted mt-1 text-xs">Anything students should know to reach the lab: office hours, a phone or WhatsApp number, a group chat link.</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" pendingLabel="Saving…">Save</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
