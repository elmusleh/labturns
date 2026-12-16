"use client";

import { useId, useRef } from "react";
import { SubmitButton } from "@/components/SubmitButton";

type Props = {
  action: (formData: FormData) => void | Promise<void>;
  fields: Record<string, string>;
  /** Button that opens the dialog. */
  trigger: string;
  title: string;
  children: React.ReactNode;
  confirm: string;
  pending: string;
  cancelLabel?: string;
  triggerClassName?: string;
};

/**
 * A button that opens a confirmation dialog; only "confirm" submits the form.
 * Uses the native <dialog> (focus trap, Esc to close) so it works with keyboards and screen readers.
 */
export function ConfirmForm({ action, fields, trigger, title, children, confirm, pending, cancelLabel = "Cancel", triggerClassName = "btn-danger" }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button type="button" className={triggerClassName} onClick={() => dialog.current?.showModal()}>
        {trigger}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[90dvh] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/40"
      >
        <form action={action} className="flex flex-col gap-4 p-5">
          {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
          <div className="flex flex-col gap-2">{children}</div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => dialog.current?.close()} autoFocus>{cancelLabel}</button>
            <SubmitButton className="btn-danger" pendingLabel={pending}>{confirm}</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
