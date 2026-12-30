"use client";

import { useId, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";

type Props = {
  action: (formData: FormData) => void | Promise<void>;
  triggerLabel: string;
  triggerClassName?: string;
  title: string;
  description: string;
  confirmLabel: string;
  pendingLabel?: string;
  /** Number of active upcoming bookings that will be cancelled and emailed. */
  affectedBookings: number;
  hiddenFields: Record<string, string>;
  placeholder?: string;
};

/**
 * Confirmation dialog for session-level and hardware-level cancellations
 * (Cancel session, Delete session, Delete recurring schedule, Disable/Delete hardware).
 * Shows affected booking count and lets staff attach an optional custom message to student cancellation emails.
 */
export function StaffCancelActionModal({
  action,
  triggerLabel,
  triggerClassName = "btn-danger btn-sm",
  title,
  description,
  confirmLabel,
  pendingLabel = "Working…",
  affectedBookings,
  hiddenFields,
  placeholder = "e.g. Lab moved to Thursday — please book another slot on the schedule.",
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [note, setNote] = useState("");

  const open = () => {
    setNote("");
    ref.current?.showModal();
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      ref.current?.close();
    }
  };

  return (
    <>
      <button type="button" onClick={open} className={triggerClassName}>
        {triggerLabel}
      </button>

      <dialog
        ref={ref}
        aria-labelledby={`${uid}-title`}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[min(92vw,30rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-[2px]"
      >
        <form action={handleAction} className="flex max-h-[92vh] flex-col">
          {Object.entries(hiddenFields).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}

          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h3 id={`${uid}-title`} className="text-lg font-bold">{title}</h3>
              <p className="muted mt-0.5 text-xs">{description}</p>
            </div>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            {affectedBookings > 0 ? (
              <>
                <div className="rounded-lg border border-accent/35 bg-accent-soft/60 px-3 py-2.5 text-xs">
                  <p className="font-semibold text-fg">
                    Immediate cancellation emails will be sent ({affectedBookings}{" "}
                    {affectedBookings === 1 ? "active booking" : "active bookings"})
                  </p>
                  <p className="muted mt-1">
                    Every affected student and listed teammate receives an email with a link to pick another turn.
                  </p>
                </div>

                <div>
                  <label className="label text-xs" htmlFor={`${uid}-msg`}>
                    Additional message to students (optional)
                  </label>
                  <textarea
                    id={`${uid}-msg`}
                    name="staffMessage"
                    maxLength={400}
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={placeholder}
                    className="field !min-h-[4.75rem] !py-2 text-sm"
                  />
                  <p className="muted mt-1 text-xs">
                    Included only in the cancellation email to affected students. Never shown publicly or stored in the database.
                  </p>
                </div>
              </>
            ) : (
              <p className="muted text-xs">
                No active student bookings are affected, so no emails will be sent.
              </p>
            )}
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => ref.current?.close()}>
              Back
            </button>
            <SubmitButton className="btn-danger btn-sm" pendingLabel={pendingLabel}>
              {affectedBookings > 0 ? `${confirmLabel} & email` : confirmLabel}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
