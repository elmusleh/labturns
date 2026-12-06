"use client";

import { useRef } from "react";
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
  options,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  if (options.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        className="btn-secondary btn-sm whitespace-nowrap"
      >
        Move
      </button>
      <dialog
        ref={ref}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
        className="m-auto w-[min(92vw,28rem)] rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/50"
      >
        <form action={action} className="flex flex-col gap-4 p-5">
          <input type="hidden" name="bookingId" value={bookingId} />
          <input type="hidden" name="return" value={returnTo} />

          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold">Move to another group</h3>
              <p className="muted text-xs">
                Currently: <b>Group {currentGroup}</b> · {hardware}
              </p>
            </div>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label="Close"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-accent-soft hover:text-accent"
            >
              ×
            </button>
          </div>

          <p className="rounded-md bg-bg px-3 py-2 text-sm">{summary}</p>

          <div>
            <label className="label" htmlFor={`move-target-${bookingId}`}>New group (same time &amp; hardware)</label>
            <select
              id={`move-target-${bookingId}`}
              name="targetTurnId"
              defaultValue={options[0]?.turnId}
              className="field text-sm"
            >
              {options.map((opt) => (
                <option key={opt.turnId} value={opt.turnId}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <p className="muted text-xs">
            {hasEmail
              ? "The student will be notified by email of their new group letter. If their old group becomes empty, that bench frees up automatically."
              : "If the old group becomes empty, that bench frees up automatically for another team."}
          </p>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className="btn-secondary btn-sm" onClick={() => ref.current?.close()}>
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" pendingLabel="Moving…">
              Move booking
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
