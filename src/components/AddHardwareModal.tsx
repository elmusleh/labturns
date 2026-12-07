"use client";

import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

type Props = {
  action: (formData: FormData) => Promise<void>;
  /** Students per group new hardware starts with (from Session settings); null = the admin types it. */
  defaultSeats: number | null;
};

/**
 * Modal for adding a new hardware type and its initial physical units.
 * Matches AddSessionModal's <dialog> design and keyboard/backdrop behavior.
 */
export function AddHardwareModal({ action, defaultSeats }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;

  const [name, setName] = useState("");
  const [labs, setLabs] = useState("");
  const [units, setUnits] = useState("1");
  const [note, setNote] = useState("");
  const [seats, setSeats] = useState(defaultSeats ? String(defaultSeats) : "");

  const unitCount = Math.max(0, Math.min(50, Math.trunc(Number(units) || 0)));
  const seatCount = Math.max(0, Math.min(50, Math.trunc(Number(seats) || 0)));

  const open = () => {
    setName("");
    setLabs("");
    setUnits("1");
    setNote("");
    setSeats(defaultSeats ? String(defaultSeats) : "");
    dialog.current?.showModal();
    window.requestAnimationFrame(() => nameInput.current?.focus());
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn btn-sm" onClick={open}>
        <Icon name="plus" />
        Add hardware
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(34rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <form action={handleAction} className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Add hardware</h2>
              <p className="muted mt-0.5 text-xs">
                Each unit in service is one group per time slot; choose how many students share a unit.
              </p>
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

          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <div>
              <label className="label text-xs" htmlFor={`${uid}-name`}>Hardware name</label>
              <input
                ref={nameInput}
                id={`${uid}-name`}
                name="name"
                required
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Inverted pendulum"
                className="field !min-h-10 !py-1.5 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_7.5rem_7.5rem]">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-labs`}>Used for (optional)</label>
                <input
                  id={`${uid}-labs`}
                  name="labs"
                  maxLength={40}
                  value={labs}
                  onChange={(e) => setLabs(e.target.value)}
                  placeholder="e.g. Labs 4–5"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-seats`}>Students / group</label>
                <input
                  id={`${uid}-seats`}
                  name="seats_per_turn"
                  type="number"
                  min={1}
                  max={50}
                  required
                  value={seats}
                  onChange={(e) => setSeats(e.target.value)}
                  placeholder="e.g. 5"
                  className="field !min-h-10 !py-1.5 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-units`}>Units</label>
                <input
                  id={`${uid}-units`}
                  name="units"
                  type="number"
                  min={0}
                  max={50}
                  required
                  value={units}
                  onChange={(e) => setUnits(e.target.value)}
                  className="field !min-h-10 !py-1.5 text-sm tabular-nums"
                />
              </div>
            </div>

            <p className="muted -mt-2 text-xs tabular-nums">
              {unitCount > 0
                ? `Creates ${unitCount} ${unitCount === 1 ? "unit" : "units"}${seatCount ? ` · up to ${unitCount * seatCount} students per time slot` : ""}.`
                : "Starts with 0 units — you can add units anytime."}
            </p>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-note`}>Optional note (Manage booking &amp; emails)</label>
              <textarea
                id={`${uid}-note`}
                name="note"
                rows={2}
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional tip for students (e.g. Bring USB-C cable)…"
                className="field !min-h-[4.25rem] !py-2 text-sm"
              />
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface-muted/40 px-3 py-2.5 text-sm">
              <input type="checkbox" name="allow_unit_choice" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
              <span>
                <span className="font-semibold">Let students choose a specific unit</span>
                <span className="muted mt-0.5 block text-xs">
                  Useful when units have different specs (e.g. 4 GB vs 8 GB RAM). Leave off for identical units.
                </span>
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" disabled={!name.trim() || seatCount < 1} pendingLabel="Adding…">
              Add hardware
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
