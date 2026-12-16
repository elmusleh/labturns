"use client";

import { useId, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";

export type MoveOption = {
  turnId: string;
  label: string;
};

type Props = {
  action: (formData: FormData) => void | Promise<void>;
  bookingId: string;
  returnTo: string;
  summary: string;
  currentGroup: string;
  hardware: string;
  hasEmail: boolean;
  recipientEmails?: string[];
  options: MoveOption[];
};

/** Modal dialog for moving a booking to another group at the same time & hardware. */
export function AdminMoveBooking({
  action,
  bookingId,
  returnTo,
  summary,
  currentGroup,
  hardware,
  hasEmail,
  recipientEmails = [],
  options,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [note, setNote] = useState("");
  const willEmail = hasEmail || recipientEmails.length > 0;

  if (options.length === 0) return null;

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
        className="btn-secondary btn-sm whitespace-nowrap"
      >
        Move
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
            <div>
              <h3 id={`${uid}-title`} className="text-lg font-bold">Move to another group</h3>
              <p className="muted text-xs">
                Currently: <b>Group {currentGroup}</b> · {hardware}
              </p>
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

            <div>
              <label className="label text-xs" htmlFor={`move-target-${bookingId}`}>New group (same time &amp; hardware)</label>
              <select
                id={`move-target-${bookingId}`}
                name="targetTurnId"
                defaultValue={options[0]?.turnId}
                className="field !min-h-10 !py-1.5 text-sm"
              >
                {options.map((opt) => (
                  <option key={opt.turnId} value={opt.turnId}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {willEmail ? (
              <>
                <div className="rounded-lg border border-accent/35 bg-accent-soft/60 px-3 py-2 text-xs">
                  <p className="font-semibold text-fg">
                    Email notification will be sent immediately
                    {recipientEmails.length > 0 ? ` (${recipientEmails.length} ${recipientEmails.length === 1 ? "recipient" : "recipients"})` : ""}
                  </p>
                  <p className="muted mt-0.5 break-all">
                    {recipientEmails.length > 0 ? `To: ${recipientEmails.join(", ")}. ` : ""}
                    Includes their new group letter; if the old bench becomes empty it frees up automatically.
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
                    rows={2}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="e.g. Moved to balance benches in the room."
                    className="field !min-h-[4rem] !py-2 text-sm"
                  />
                  <p className="muted mt-1 text-xs">
                    Included only in the email to the affected student (and teammates). Not shown publicly or stored.
                  </p>
                </div>
              </>
            ) : (
              <p className="muted text-xs">
                No student email attached — no email will be sent. If the old bench becomes empty, it frees up automatically.
              </p>
            )}
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => ref.current?.close()}>
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" pendingLabel="Moving…">
              {willEmail ? "Move & email student" : "Move booking"}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
