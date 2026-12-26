"use client";

import { useId, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";

type Props = {
  action: (formData: FormData) => void | Promise<void>;
  bookingId: string;
  returnTo: string;
  summary: string;
  recipientEmails: string[];
  isPast?: boolean;
};

/**
 * Confirmation dialog for cancelling a booking in Admin → Bookings.
 * Shows exactly who will receive an immediate cancellation email and lets staff include
 * an optional custom message (sent only inside that email, never shown publicly or stored).
 */
export function AdminCancelBookingModal({
  action,
  bookingId,
  returnTo,
  summary,
  recipientEmails,
  isPast = false,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [note, setNote] = useState("");
  const hasRecipients = !isPast && recipientEmails.length > 0;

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
      <button
        type="button"
        onClick={open}
        aria-label="Cancel booking"
        title="Cancel booking"
        className="btn-danger !min-h-10 !w-10 !p-0 sm:!min-h-9 sm:!w-9"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-4 w-4"
        >
          <path d="M3 6h18" />
          <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          <path d="M10 11v6M14 11v6" />
        </svg>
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
          <input type="hidden" name="bookingId" value={bookingId} />
          <input type="hidden" name="return" value={returnTo} />

          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h3 id={`${uid}-title`} className="text-lg font-bold">Cancel this booking?</h3>
              <p className="muted mt-0.5 text-xs">Frees the bench and alerts anyone on the waitlist.</p>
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
            <p className="rounded-lg bg-surface-muted px-3 py-2 text-sm">{summary}</p>

            {hasRecipients ? (
              <>
                <div className="rounded-lg border border-accent/35 bg-accent-soft/60 px-3 py-2.5 text-xs">
                  <p className="font-semibold text-fg">
                    Email notification will be sent immediately ({recipientEmails.length}{" "}
                    {recipientEmails.length === 1 ? "recipient" : "recipients"})
                  </p>
                  <p className="muted mt-1 break-all">
                    To: {recipientEmails.join(", ")} — includes a link to pick another turn.
                  </p>
                </div>

                <div>
                  <label className="label text-xs" htmlFor={`${uid}-msg`}>
                    Additional message to student (optional)
                  </label>
                  <textarea
                    id={`${uid}-msg`}
                    name="staffMessage"
                    maxLength={400}
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="e.g. Kit 2 needs recalibration — please book Thursday's session instead."
                    className="field !min-h-[4.75rem] !py-2 text-sm"
                  />
                  <p className="muted mt-1 text-xs">
                    Included only in the cancellation email to the affected {recipientEmails.length === 1 ? "student" : "student and teammates"}. Not shown publicly or stored in the database.
                  </p>
                </div>
              </>
            ) : isPast ? (
              <p className="muted text-xs">
                This session has already ended, so removing this record will not send a cancellation email.
              </p>
            ) : (
              <p className="muted text-xs">
                No student email is attached to this staff reservation, so no email will be sent. The freed seat will alert anyone on the waitlist.
              </p>
            )}
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => ref.current?.close()}>
              Keep booking
            </button>
            <SubmitButton className="btn-danger btn-sm" pendingLabel="Cancelling…">
              {hasRecipients ? "Cancel & email student" : "Yes, cancel booking"}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
