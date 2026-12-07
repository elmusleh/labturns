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

export type SessionDefaults = {
  /** Turn length new sessions start with; null = set it on each session. */
  turnMinutes: number | null;
  /** Break between turns new sessions start with; null = no break. */
  gapMinutes: number | null;
  /** Students per group new hardware starts with; null = set it on each hardware type. */
  seats: number | null;
};

/**
 * "Session settings" button beside Add session: one place for what new sessions and hardware start
 * with, and for the session types offered in the Add / Edit session dropdowns. Every default may be
 * left empty, so each session or hardware type is set by hand. Removing a type in use asks for a
 * second click inside its row (no nested dialog).
 */
export function SessionSettingsModal({
  defaults,
  saveDefaultsAction,
  types,
  addAction,
  removeAction,
}: {
  defaults: SessionDefaults;
  saveDefaultsAction: (formData: FormData) => Promise<void>;
  types: SessionTypeRow[];
  addAction: (formData: FormData) => Promise<void>;
  removeAction: (formData: FormData) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [formKey, setFormKey] = useState(0);
  const field = "field !min-h-10 !py-1.5 text-sm tabular-nums";

  const saveDefaults = async (formData: FormData) => {
    try {
      await saveDefaultsAction(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const open = () => {
    setConfirming(null);
    setDraft("");
    setFormKey((k) => k + 1); // drop unsaved edits from a previous opening
    dialog.current?.showModal();
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="sliders" className="h-3.5 w-3.5" />
        Session settings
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
              <h2 id={headingId} className="text-lg font-bold">Session settings</h2>
              <p className="muted mt-0.5 text-xs">
                What new sessions and hardware start with, and the session types to pick from. Every session and hardware type
                can still be changed on its own.
              </p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-8 !w-8 !px-0 shrink-0">
              ×
            </button>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
            <form key={formKey} action={saveDefaults} className="flex flex-col gap-3">
              <div>
                <h3 className="text-sm font-semibold">Defaults</h3>
                <p className="muted text-xs">Leave a field empty to set it on each session or hardware type instead.</p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-turn`}>Turn length (min)</label>
                  <input id={`${uid}-turn`} name="turn_minutes" type="number" min={15} max={240} step={5}
                    defaultValue={defaults.turnMinutes ?? ""} placeholder="Whole session" className={field} />
                </div>
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-gap`}>Break between turns (min)</label>
                  <input id={`${uid}-gap`} name="default_gap_minutes" type="number" min={0} max={120} step={5}
                    defaultValue={defaults.gapMinutes ?? ""} placeholder="None" className={field} />
                </div>
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-seats`}>Students per group</label>
                  <input id={`${uid}-seats`} name="seats_per_turn" type="number" min={1} max={50}
                    defaultValue={defaults.seats ?? ""} placeholder="Ask each time" className={field} />
                </div>
              </div>
              <p className="muted text-xs">
                Turn length and break fill in <b className="text-fg">Add session</b>. Students per group fills in
                <b className="text-fg"> Add hardware</b>; each hardware type keeps its own number after that. Changing a default never
                changes sessions or hardware that already exist.
              </p>
              <div>
                <SubmitButton className="btn btn-sm" pendingLabel="Saving…">Save defaults</SubmitButton>
              </div>
            </form>

            <div className="flex flex-col gap-3 border-t border-line pt-4">
              <div>
                <h3 className="text-sm font-semibold">Session types</h3>
                <p className="muted text-xs">Labels like Official session or Optional slot. A new one typed in Add session is saved here too.</p>
              </div>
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
