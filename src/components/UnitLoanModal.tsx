"use client";

import { useId, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";

type Props = {
  action: (formData: FormData) => Promise<void>;
  kitId: string;
  unitLabel: string;
  unitNote?: string | null;
};

/**
 * Staff modal to lend a unit (take home) or reserve it in-lab (e.g. for a master's thesis or semester project).
 */
export function UnitLoanModal({ action, kitId, unitLabel, unitNote }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const [kind, setKind] = useState<"take_home" | "in_lab">("in_lab");
  const [email, setEmail] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [location, setLocation] = useState("");
  const [note, setNote] = useState("");
  const field = "field !min-h-10 !py-1.5 text-sm";

  const segBtn = (active: boolean) =>
    `min-h-10 sm:min-h-8 flex-1 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
      active ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
    }`;

  const open = () => {
    setKind("in_lab");
    setEmail("");
    setDueAt("");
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

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        Lend / Reserve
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
          <input type="hidden" name="kitId" value={kitId} />
          <input type="hidden" name="kind" value={kind} />

          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Lend or reserve {unitLabel}</h2>
              <p className="muted mt-0.5 text-xs">
                {unitNote ? `${unitNote} · ` : ""}Blocks this unit from regular course turns until marked returned or released.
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
            <p className="rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
              <b>Heads-up:</b> Assigning or lending this unit automatically cancels any upcoming student bookings on it and emails those students to rebook.
            </p>
            <div className="flex flex-col gap-1.5">
              <span className="label text-xs">Assignment type</span>
              <div className="inline-flex rounded-lg border border-line-strong bg-surface-muted p-0.5" role="group" aria-label="Assignment type">
                <button type="button" aria-pressed={kind === "in_lab"} onClick={() => setKind("in_lab")} className={segBtn(kind === "in_lab")}>
                  Reserved (in lab)
                </button>
                <button type="button" aria-pressed={kind === "take_home"} onClick={() => setKind("take_home")} className={segBtn(kind === "take_home")}>
                  Borrowed (take home)
                </button>
              </div>
              <p className="muted text-xs">
                {kind === "in_lab"
                  ? "Stays in the university lab for a thesis or semester project."
                  : "Student takes this unit off-campus until the due date."}
              </p>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-email`}>Student email</label>
              <input
                id={`${uid}-email`}
                name="borrower_email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="student@university.edu"
                className={field}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-due`}>
                  {kind === "in_lab" ? "Reserved until (optional)" : "Due back date (optional)"}
                </label>
                <input
                  id={`${uid}-due`}
                  name="due_at"
                  type="date"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                  className={`${field} tabular-nums`}
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-loc`}>
                  {kind === "in_lab" ? "Lab bench / location (optional)" : "Pickup note (optional)"}
                </label>
                <input
                  id={`${uid}-loc`}
                  name="location"
                  maxLength={80}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder={kind === "in_lab" ? "e.g. Bench 3, Locker B" : "e.g. Includes power supply"}
                  className={field}
                />
              </div>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-note`}>Project / purpose note (optional)</label>
              <textarea
                id={`${uid}-note`}
                name="note"
                rows={2}
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={kind === "in_lab" ? "e.g. Master thesis · SLAM navigation" : "e.g. Capstone prototype"}
                className="field !min-h-[4rem] !py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" pendingLabel="Saving…">
              {kind === "in_lab" ? "Reserve in lab" : "Mark borrowed"}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
