"use client";

import { useId, useRef } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { joinWaitlist } from "@/app/[project]/book/actions";

export type NotifyHardware = { id: string; name: string };
export type NotifySession = { id: string; label: string };

/**
 * Button that opens a clean modal dialog to subscribe to spot-open email alerts
 * for a chosen hardware type on either a specific session/day or any upcoming day.
 */
export function NotifyMeButton({
  hardware,
  sessions,
  defaultSessionId = "any",
  triggerLabel = "Notify me",
  returnPath = "/",
  className = "btn-secondary btn-sm",
}: {
  hardware: NotifyHardware[];
  sessions: NotifySession[];
  defaultSessionId?: string;
  triggerLabel?: string;
  returnPath?: string;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const hwId = useId();
  const sessId = useId();

  if (hardware.length === 0) return null;

  return (
    <>
      <button type="button" className={className} onClick={() => dialog.current?.showModal()} aria-label={triggerLabel} title={triggerLabel}>
        <svg width={16} height={16} viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        <span className="hidden sm:inline">{triggerLabel}</span>
        <span className="sm:hidden">Notify</span>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/40"
      >
        <form action={joinWaitlist} className="flex flex-col gap-4 p-5">
          <input type="hidden" name="return" value={returnPath} />
          <div>
            <h2 id={titleId} className="text-xl font-semibold">Notify me when a spot opens</h2>
            <p className="muted mt-1 text-sm">
              We&apos;ll email you as soon as someone frees a seat so you can book it on the schedule. First to book gets it.
            </p>
          </div>
          <div>
            <label className="label" htmlFor={hwId}>Hardware</label>
            <select id={hwId} name="hardwareId" className="field" required>
              {hardware.map((h) => (
                <option key={h.id} value={h.id}>{h.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor={sessId}>Session / day</label>
            <select id={sessId} name="sessionId" defaultValue={defaultSessionId} className="field" required>
              <option value="any">Any upcoming session</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className="btn-secondary" onClick={() => dialog.current?.close()}>Cancel</button>
            <SubmitButton pendingLabel="Saving…">Notify me</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
