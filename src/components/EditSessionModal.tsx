"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";

type Props = {
  action: (formData: FormData) => Promise<void>;
  sessionId: string;
  /** e.g. "Wed 9 Dec · 09:45–13:00", shown in the dialog header. */
  when: string;
  types: string[];
  knownRooms: string[];
  /** Staff suggested for the contact field ("Lab assistant · email"); any text still works. */
  contactSuggestions?: string[];
  initial: {
    title: string;
    kind: string;
    room: string;
    maxPeople: string;
    contact: string;
    note: string;
  };
  /** Cancel / Restore / Delete confirm buttons, shown bottom-left away from Save. */
  dangerActions?: ReactNode;
};

/**
 * Edit dialog for one session's details (title, type, room, room limit, contact, note).
 * The date and time are fixed once a session exists (students have booked its turns), so they
 * are shown but not editable; Duplicate creates a copy on another date instead.
 * Destructive actions live in the footer, bottom-left, apart from Save.
 */
export function EditSessionModal({ action, sessionId, when, types, knownRooms, contactSuggestions = [], initial, dangerActions }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const formId = `${uid}-form`;
  const headingId = `${uid}-heading`;
  const roomList = `${uid}-rooms`;
  const field = "field !min-h-10 !py-1.5 text-sm";
  const [formKey, setFormKey] = useState(0);

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={() => {
          setFormKey((k) => k + 1); // drop unsaved edits from a previous opening
          dialog.current?.showModal();
        }}>
        <Icon name="edit" className="h-3.5 w-3.5" />
        Edit
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(38rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Edit session</h2>
              <p className="muted mt-0.5 text-xs tabular-nums">
                {when} · to move it to another date, use <b className="text-fg">Duplicate</b> and delete this one.
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-8 !w-8 !px-0 shrink-0"
            >
              ×
            </button>
          </div>

          <form key={formKey} id={formId} action={handleAction} className="grid grid-cols-1 gap-3 overflow-y-auto px-5 py-4 sm:grid-cols-2">
            <input type="hidden" name="sessionId" value={sessionId} />
            <div>
              <label className="label text-xs" htmlFor={`${uid}-title`}>Title (optional)</label>
              <input id={`${uid}-title`} name="title" defaultValue={initial.title} maxLength={80} placeholder="e.g. Lab 3 · Controller tuning" className={field} />
            </div>
            <div>
              <label className="label text-xs" htmlFor={`${uid}-kind`}>Type</label>
              <select id={`${uid}-kind`} name="kind" defaultValue={initial.kind} className={field}>
                {types.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
                <option value="">No label</option>
              </select>
            </div>
            <div>
              <label className="label text-xs" htmlFor={`${uid}-room`}>Room (optional)</label>
              <input
                id={`${uid}-room`}
                name="room"
                defaultValue={initial.room}
                maxLength={80}
                list={knownRooms.length > 0 ? roomList : undefined}
                placeholder="e.g. B 1.23"
                className={field}
              />
              {knownRooms.length > 0 && (
                <datalist id={roomList}>
                  {knownRooms.map((r) => (
                    <option key={r} value={r} />
                  ))}
                </datalist>
              )}
            </div>
            <div>
              <label className="label text-xs" htmlFor={`${uid}-max`}>Room limit (people at once)</label>
              <input id={`${uid}-max`} name="max_people" type="number" min={1} max={500} defaultValue={initial.maxPeople} placeholder="No limit" className={`${field} tabular-nums`} />
            </div>
            <div className="sm:col-span-2">
              <label className="label text-xs" htmlFor={`${uid}-contact`}>Contact on the day (optional)</label>
              <input id={`${uid}-contact`} name="contact" defaultValue={initial.contact} maxLength={160}
                list={contactSuggestions.length > 0 ? `${uid}-contacts` : undefined}
                placeholder="Pick a staff member or type an email" className={field} />
              {contactSuggestions.length > 0 && (
                <datalist id={`${uid}-contacts`}>
                  {contactSuggestions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="label text-xs" htmlFor={`${uid}-note`}>Note for students (optional)</label>
              <textarea id={`${uid}-note`} name="note" defaultValue={initial.note} maxLength={500} rows={2} placeholder="Shown on the schedule for this session" className="field !min-h-[4.25rem] !py-2 text-sm" />
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">{dangerActions}</div>
            <div className="ml-auto flex items-center gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
                Close
              </button>
              <button type="submit" form={formId} className="btn btn-sm">
                Save changes
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
