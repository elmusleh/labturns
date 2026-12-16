"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

type Props = {
  action: (formData: FormData) => Promise<void>;
  kitId: string;
  initial: {
    label: string;
    note: string;
    assetTag: string;
  };
  dangerAction?: ReactNode;
};

/**
 * Edit one individual physical unit's name, specifications/note, and staff-only serial/asset tag.
 */
export function EditUnitModal({ action, kitId, initial, dangerAction }: Props) {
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
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(32rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Edit unit</h2>
              <p className="muted mt-0.5 text-xs">
                Rename this unit, describe its hardware specs, or add a staff-only serial / asset tag.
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

          <form key={formKey} id={formId} action={handleAction} className="flex flex-col gap-3.5 overflow-y-auto px-5 py-4">
            <input type="hidden" name="kitId" value={kitId} />
            <div>
              <label className="label text-xs" htmlFor={`${uid}-label`}>Unit name</label>
              <input
                id={`${uid}-label`}
                name="label"
                required
                maxLength={40}
                defaultValue={initial.label}
                placeholder="e.g. Pi 5 #1, Cart 2"
                className={field}
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor={`${uid}-note`}>Specifications / characteristics (optional)</label>
              <textarea
                id={`${uid}-note`}
                name="note"
                rows={2}
                maxLength={300}
                defaultValue={initial.note}
                placeholder="e.g. 8 GB RAM · Camera v3 · 64 GB SD · Ubuntu 24.04"
                className="field !min-h-[4.25rem] !py-2 text-sm"
              />
              <p className="muted mt-1 text-xs">
                Shown in Admin → Hardware, and shown to students on booking if unit choice is enabled for this hardware.
              </p>
            </div>
            <div>
              <label className="label text-xs" htmlFor={`${uid}-tag`}>Serial number / asset tag (optional, staff only)</label>
              <input
                id={`${uid}-tag`}
                name="asset_tag"
                maxLength={80}
                defaultValue={initial.assetTag}
                placeholder="e.g. INV-2026-041 or #RPI-04"
                className={`${field} font-mono`}
              />
              <p className="muted mt-1 text-xs">Visible only to lab staff (never shown on the public schedule).</p>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
            <div className="flex items-center gap-2">{dangerAction}</div>
            <div className="ml-auto flex items-center gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <SubmitButton form={formId} className="btn btn-sm" pendingLabel="Saving…">
                Save unit
              </SubmitButton>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
