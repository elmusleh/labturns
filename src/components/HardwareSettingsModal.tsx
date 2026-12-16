"use client";

import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

/** Compact Hardware settings control, shown beside Add hardware in the page header. */
export function HardwareSettingsModal({
  borrowingEnabled,
  saveAction,
}: {
  borrowingEnabled: boolean;
  saveAction: (formData: FormData) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = `${useId()}-heading`;
  const [formKey, setFormKey] = useState(0);

  const open = () => {
    setFormKey((k) => k + 1);
    dialog.current?.showModal();
  };
  const save = async (formData: FormData) => {
    try {
      await saveAction(formData);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="sliders" className="h-3.5 w-3.5" />
        Hardware settings
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(32rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pb-3.5 pt-4">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Hardware settings</h2>
              <p className="muted mt-0.5 text-xs">Control borrowing and long-term in-lab reservations for this lab.</p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8">
              ×
            </button>
          </div>

          <form key={formKey} action={save} className="flex flex-col gap-4 px-5 py-4">
            <label className="flex min-h-11 items-start gap-2 text-sm">
              <input type="checkbox" name="borrowing_enabled" defaultChecked={borrowingEnabled} className="mt-1" />
              <span>
                <span className="font-semibold">Enable hardware loans and reservations</span>
                <span className="muted mt-0.5 block text-xs">Students can request take-home loans or reserve individual units for longer in-lab use.</span>
              </span>
            </label>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>Cancel</button>
              <SubmitButton className="btn btn-sm" pendingLabel="Saving…">Save settings</SubmitButton>
            </div>
          </form>
        </div>
      </dialog>
    </>
  );
}
