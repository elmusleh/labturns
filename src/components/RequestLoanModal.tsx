"use client";

import { useId, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";

export type RequestableUnit = {
  id: string;
  label: string;
  groupName: string;
  note: string | null;
};

/**
 * Student modal (shown on /[project]/me when borrowing_enabled is ON) to request
 * borrowing a unit (take home) or reserving it in-lab for a thesis / semester project.
 */
export function RequestLoanModal({
  action,
  units,
}: {
  action: (formData: FormData) => Promise<void>;
  units: RequestableUnit[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const [kitId, setKitId] = useState(units[0]?.id ?? "");
  const [kind, setKind] = useState<"in_lab" | "take_home">("in_lab");
  const [dueAt, setDueAt] = useState("");
  const [todayIso, setTodayIso] = useState("");
  const [location, setLocation] = useState("");
  const [note, setNote] = useState("");
  const field = "field !min-h-10 !py-1.5 text-sm";

  const segBtn = (active: boolean) =>
    `flex-1 min-h-10 sm:min-h-8 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
      active ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
    }`;

  const selected = units.find((u) => u.id === kitId);

  const open = () => {
    setKitId(units[0]?.id ?? "");
    setKind("in_lab");
    setDueAt("");
    setTodayIso(new Date().toISOString().slice(0, 10));
    setLocation("");
    setNote("");
    dialog.current?.showModal();
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  if (units.length === 0) return null;

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        Request hardware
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
          <input type="hidden" name="kind" value={kind} />

          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Request to borrow or reserve hardware</h2>
              <p className="muted mt-0.5 text-xs">
                Lab staff will review and approve your request before assigning the unit.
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

          <div className="flex flex-col gap-3.5 overflow-y-auto px-5 py-4">
            <div className="flex flex-col gap-1.5">
              <span className="label text-xs">How will you use it?</span>
              <div className="inline-flex rounded-lg border border-line-strong bg-surface-muted p-0.5" role="group" aria-label="Request type">
                <button type="button" aria-pressed={kind === "in_lab"} onClick={() => setKind("in_lab")} className={segBtn(kind === "in_lab")}>
                  Reserve in lab (thesis / project)
                </button>
                <button type="button" aria-pressed={kind === "take_home"} onClick={() => setKind("take_home")} className={segBtn(kind === "take_home")}>
                  Borrow (take home)
                </button>
              </div>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-kit`}>Hardware unit</label>
              <select
                id={`${uid}-kit`}
                name="kitId"
                required
                value={kitId}
                onChange={(e) => setKitId(e.target.value)}
                className={field}
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.groupName} — {u.label}{u.note ? ` (${u.note})` : ""}
                  </option>
                ))}
              </select>
              {selected?.note && (
                <p className="muted mt-1 text-xs">Specs: {selected.note}</p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-due`}>Needed until (optional)</label>
                <input
                  id={`${uid}-due`}
                  name="due_at"
                  type="date"
                  min={todayIso || undefined}
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                  className={`${field} tabular-nums`}
                />
              </div>
              {kind === "in_lab" && (
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-loc`}>Preferred bench / locker (optional)</label>
                  <input
                    id={`${uid}-loc`}
                    name="location"
                    maxLength={80}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Bench 3"
                    className={field}
                  />
                </div>
              )}
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-note`}>Reason / project (optional)</label>
              <textarea
                id={`${uid}-note`}
                name="note"
                rows={2}
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Master thesis on autonomous control"
                className="field !min-h-[4rem] !py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" pendingLabel="Sending…">
              Send request
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
