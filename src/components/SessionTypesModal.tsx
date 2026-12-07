"use client";

import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

export type SessionTypeRow = {
  label: string;
  /** Badge colours, the same as on the session cards. */
  badgeClass: string;
  /** Upcoming, not-cancelled sessions that use this type. */
  inUse: number;
};

const MAX_TYPES = 20;

/**
 * "Session types" button beside Add session. Opens a dialog listing the labels offered in the
 * Add / Edit session dropdowns, how many upcoming sessions use each, and a field to add one.
 * Removing a type in use asks for a second click inside the row (no nested dialog).
 */
export function SessionTypesModal({
  types,
  addAction,
  removeAction,
}: {
  types: SessionTypeRow[];
  addAction: (formData: FormData) => Promise<void>;
  removeAction: (formData: FormData) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const open = () => {
    setConfirming(null);
    setDraft("");
    dialog.current?.showModal();
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="tag" className="h-3.5 w-3.5" />
        Session types
        <span className="rounded-full bg-surface-muted px-1.5 text-xs tabular-nums text-muted">{types.length}</span>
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
              <h2 id={headingId} className="text-lg font-bold">Session types</h2>
              <p className="muted mt-0.5 text-xs">
                Labels offered when you add or edit a session, like Official session or Optional slot. A new label typed in Add
                session is saved here automatically.
              </p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-8 !w-8 !px-0 shrink-0">
              ×
            </button>
          </div>

          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            {types.length === 0 ? (
              <p className="muted rounded-lg border border-dashed border-line px-3 py-3 text-sm">No session types yet. Add one below.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line rounded-xl border border-line">
                {types.map((t) => (
                  <li key={t.label} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5">
                    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${t.badgeClass}`}>{t.label}</span>
                    <span className="muted text-xs tabular-nums">
                      {t.inUse > 0 ? `${t.inUse} upcoming ${t.inUse === 1 ? "session" : "sessions"}` : "Not in use"}
                    </span>
                    <span className="ml-auto">
                      {confirming === t.label ? (
                        <span className="flex flex-wrap items-center justify-end gap-2">
                          <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirming(null)}>
                            Keep
                          </button>
                          <form action={removeAction}>
                            <input type="hidden" name="label" value={t.label} />
                            <SubmitButton className="btn-danger btn-sm" pendingLabel="Removing…">Remove</SubmitButton>
                          </form>
                        </span>
                      ) : t.inUse > 0 ? (
                        <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirming(t.label)}>
                          Remove
                        </button>
                      ) : (
                        <form action={removeAction}>
                          <input type="hidden" name="label" value={t.label} />
                          <SubmitButton className="btn-secondary btn-sm" pendingLabel="Removing…">Remove</SubmitButton>
                        </form>
                      )}
                    </span>
                    {confirming === t.label && (
                      <p className="muted basis-full text-xs">
                        It leaves the dropdown only. The {t.inUse} {t.inUse === 1 ? "session that uses" : "sessions that use"} it keep
                        the label until you edit them.
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {types.length < MAX_TYPES ? (
              <form action={addAction} className="flex flex-col gap-1.5">
                <label className="label text-xs" htmlFor={`${uid}-new`}>Add a type</label>
                <div className="flex gap-2">
                  <input
                    id={`${uid}-new`}
                    name="label"
                    required
                    maxLength={40}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="e.g. Workshop, Exam prep"
                    className="field !min-h-10 !py-1.5 text-sm"
                  />
                  <SubmitButton className="btn btn-sm shrink-0" disabled={!draft.trim()} pendingLabel="Adding…">
                    Add
                  </SubmitButton>
                </div>
              </form>
            ) : (
              <p className="muted text-xs">You have the maximum of {MAX_TYPES} types. Remove one to add another.</p>
            )}
          </div>

          <div className="flex justify-end border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Done
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
