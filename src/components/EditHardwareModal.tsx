"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";

type Props = {
  action: (formData: FormData) => Promise<void>;
  labGroupId: string;
  seatsPerTurn: number;
  initial: { name: string; labs: string; note: string; inService: number; allowUnitChoice?: boolean };
  /** Delete-hardware confirm button, shown bottom-left away from Save. */
  dangerAction?: ReactNode;
};

/**
 * One dialog for everything about a hardware type: name, "used for" label, note, and how many units
 * are in service. Replaces the separate Save count / Save details forms with a single Save.
 */
export function EditHardwareModal({ action, labGroupId, seatsPerTurn, initial, dangerAction }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const formId = `${uid}-form`;
  const headingId = `${uid}-heading`;
  const field = "field !min-h-10 !py-1.5 text-sm";
  const [units, setUnits] = useState(String(initial.inService));
  const [seatsText, setSeatsText] = useState(String(seatsPerTurn));
  const [formKey, setFormKey] = useState(0);

  const count = Math.max(0, Math.min(50, Math.trunc(Number(units) || 0)));
  const seats = Math.max(1, Math.min(50, Math.trunc(Number(seatsText) || seatsPerTurn)));
  const step = (d: number) => setUnits(String(Math.max(0, Math.min(50, count + d))));

  const open = () => {
    setUnits(String(initial.inService));
    setSeatsText(String(seatsPerTurn));
    setFormKey((k) => k + 1); // reset any unsaved edits from a previous opening
    dialog.current?.showModal();
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const consequence =
    count === initial.inService
      ? `Up to ${count * seats} students per time slot (${count} ${count === 1 ? "group" : "groups"} of ${seats}).`
      : count > initial.inService
        ? `Adds ${count - initial.inService} ${count - initial.inService === 1 ? "unit" : "units"}: up to ${count * seats} students per time slot. People waiting for a spot are notified.`
        : count === 0
          ? "Pauses this hardware: students can't book it, its details are kept. To remove it for good, use Delete hardware."
          : `Parks ${initial.inService - count} ${initial.inService - count === 1 ? "unit" : "units"} without upcoming bookings. Existing bookings are never cancelled.`;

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
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(34rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Edit hardware</h2>
              <p className="muted mt-0.5 text-xs">Each unit in service is one group per time slot. Set how many students share a unit here.</p>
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

          <form key={formKey} id={formId} action={handleAction} className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <input type="hidden" name="lab_group_id" value={labGroupId} />
            <div>
              <label className="label text-xs" htmlFor={`${uid}-name`}>Hardware name</label>
              <input id={`${uid}-name`} name="name" required maxLength={60} defaultValue={initial.name} className={field} />
            </div>
            <div>
              <label className="label text-xs" htmlFor={`${uid}-labs`}>Used for (optional, shown on the booking form)</label>
              <input id={`${uid}-labs`} name="labs" maxLength={40} defaultValue={initial.labs} placeholder="e.g. Labs 1–2" className={field} />
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-seats`}>Students per group</label>
              <input
                id={`${uid}-seats`}
                name="seats_per_turn"
                type="number"
                min={1}
                max={50}
                required
                value={seatsText}
                onChange={(e) => setSeatsText(e.target.value)}
                className={`${field} !w-24 tabular-nums`}
              />
              <p className="muted mt-1 text-xs">
                How many students share one unit in a time slot. Lowering it never cancels bookings already made.
              </p>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-units`}>Units in service</label>
              <div className="flex items-center gap-2">
                <button type="button" className="btn-secondary btn-sm !w-10 !px-0" onClick={() => step(-1)} disabled={count <= 0} aria-label="One unit fewer">
                  −
                </button>
                <input
                  id={`${uid}-units`}
                  name="count"
                  type="number"
                  min={0}
                  max={50}
                  required
                  value={units}
                  onChange={(e) => setUnits(e.target.value)}
                  className={`${field} !w-20 text-center tabular-nums`}
                />
                <button type="button" className="btn-secondary btn-sm !w-10 !px-0" onClick={() => step(1)} disabled={count >= 50} aria-label="One unit more">
                  +
                </button>
              </div>
              <p className={`mt-1.5 text-xs ${count === 0 && initial.inService > 0 ? "text-warn" : "muted"}`} aria-live="polite">
                {consequence}
              </p>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-note`}>Note for students (optional, shown on Manage booking and in emails)</label>
              <textarea id={`${uid}-note`} name="note" rows={2} maxLength={300} defaultValue={initial.note} placeholder="e.g. Bring a USB-C cable" className="field !min-h-[4.25rem] !py-2 text-sm" />
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface-muted/40 px-3 py-2.5 text-sm">
              <input
                type="checkbox"
                name="allow_unit_choice"
                defaultChecked={Boolean(initial.allowUnitChoice)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              />
              <span>
                <span className="font-semibold">Let students choose a specific unit</span>
                <span className="muted mt-0.5 block text-xs">
                  Useful when units differ (e.g. 4 GB vs 8 GB Raspberry Pi). Shows each unit&apos;s name &amp; specs on the booking form.
                </span>
              </span>
            </label>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
            <div className="flex items-center gap-2">{dangerAction}</div>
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
