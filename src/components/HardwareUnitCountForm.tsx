"use client";

import { useId, useRef, useState } from "react";

type Props = {
  labGroupId: string;
  hardwareName: string;
  inService: number;
  setUnitCountAction: (formData: FormData) => Promise<void>;
  deleteLabGroupAction: (formData: FormData) => Promise<void>;
};

/**
 * "Units in service" bar for one hardware type.
 * When setting the count to 0, asks whether to pause at 0 units or delete the hardware permanently.
 */
export function HardwareUnitCountForm({
  labGroupId,
  hardwareName,
  inService,
  setUnitCountAction,
  deleteLabGroupAction,
}: Props) {
  const [count, setCount] = useState(String(inService));
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const parsed = Number(count);
    if (Number.isInteger(parsed) && parsed === 0) {
      e.preventDefault();
      dialog.current?.showModal();
    }
  };

  return (
    <>
      <form
        action={setUnitCountAction}
        onSubmit={handleSubmit}
        className="flex flex-wrap items-end gap-3 rounded-lg bg-accent-soft p-3"
      >
        <input type="hidden" name="lab_group_id" value={labGroupId} />
        <div>
          <label className="label" htmlFor={`count-${labGroupId}`}>Units in service</label>
          <input
            id={`count-${labGroupId}`}
            name="count"
            type="number"
            min={0}
            max={50}
            required
            className="field w-28"
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </div>
        <button className="btn" type="submit">Save count</button>
        <p className="muted text-sm">Groups per time slot for this hardware.</p>
      </form>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/40"
      >
        <div
          className="flex flex-col gap-4 p-5 text-sm"
          onSubmit={() => dialog.current?.close()}
        >
          <h2 id={headingId} className="text-lg font-semibold">
            Set {hardwareName} to 0 units?
          </h2>
          <p>
            You can temporarily pause <b>{hardwareName}</b> at 0 units (hidden from students while keeping its details), or permanently delete it.
          </p>
          <p className="muted text-xs">
            Deleting removes all units and notifies any students with active upcoming bookings by email first.
          </p>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
            <button
              type="button"
              className="btn-secondary !min-h-9 !py-1 text-sm"
              onClick={() => dialog.current?.close()}
              autoFocus
            >
              Cancel
            </button>
            <form action={setUnitCountAction}>
              <input type="hidden" name="lab_group_id" value={labGroupId} />
              <input type="hidden" name="count" value="0" />
              <button className="btn-secondary !min-h-9 !py-1 text-sm" type="submit">
                Pause at 0 units
              </button>
            </form>
            <form action={deleteLabGroupAction}>
              <input type="hidden" name="lab_group_id" value={labGroupId} />
              <button className="btn-danger !min-h-9 !py-1 text-sm" type="submit">
                Delete hardware
              </button>
            </form>
          </div>
        </div>
      </dialog>
    </>
  );
}
