"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

/**
 * Edit one staff member's title and room, with optional destructive removal in the footer.
 * Email only, no names: the title and room are what students see (on the Contact page, if the
 * person chose to be listed) and what the session contact picker suggests.
 */
export function EditStaffModal({
  action,
  staffId,
  email,
  title,
  room,
  titleSuggestions,
  dangerAction,
}: {
  action: (formData: FormData) => Promise<void>;
  staffId?: string;
  email: string;
  title: string | null;
  room: string | null;
  titleSuggestions: string[];
  dangerAction?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const formId = `${uid}-form`;
  const headingId = `${uid}-heading`;
  const [formKey, setFormKey] = useState(0);
  const field = "field !min-h-10 !py-1.5 text-sm";

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn-secondary btn-sm"
        onClick={() => {
          setFormKey((k) => k + 1);
          dialog.current?.showModal();
        }}
      >
        <Icon name="edit" className="h-3.5 w-3.5" />
        Edit
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(30rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Edit staff</h2>
              <p className="muted mt-0.5 break-all text-xs">{email}</p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8">
              ×
            </button>
          </div>

          <form key={formKey} id={formId} action={handleAction} className="flex flex-col gap-3 overflow-y-auto px-5 py-4">
            {staffId && <input type="hidden" name="staff_id" value={staffId} />}
            <input type="hidden" name="email" value={email} />
            <div>
              <label className="label text-xs" htmlFor={`${uid}-title`}>Title (optional)</label>
              <input
                id={`${uid}-title`}
                name="title"
                maxLength={60}
                defaultValue={title ?? ""}
                list={`${uid}-titles`}
                placeholder="e.g. Lab assistant"
                className={field}
              />
              <datalist id={`${uid}-titles`}>
                {titleSuggestions.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="label text-xs" htmlFor={`${uid}-room`}>Room (optional)</label>
              <input id={`${uid}-room`} name="room" maxLength={80} defaultValue={room ?? ""} placeholder="e.g. B 1.23" className={field} />
            </div>
            <p className="muted text-xs">
              Students see the title and room next to this email when the person lists themselves on the Contact page, and when
              they&apos;re picked as a session contact.
            </p>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">{dangerAction}</div>
            <div className="ml-auto flex items-center gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <SubmitButton form={formId} className="btn btn-sm" pendingLabel="Saving…">
                Save
              </SubmitButton>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
