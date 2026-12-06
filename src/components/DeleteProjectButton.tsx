"use client";

import { useRef, useState } from "react";
import { deleteProject } from "@/app/(platform)/actions";
import { SubmitButton } from "@/components/SubmitButton";

/** Delete with a typed confirmation: the button only works once the project's code is typed exactly. */
export function DeleteProjectButton({ projectId, slug, name }: { projectId: string; slug: string; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  return (
    <>
      <button type="button" className="btn-secondary btn-sm text-bad" onClick={() => dialog.current?.showModal()}>Delete</button>
      <dialog
        ref={dialog}
        aria-labelledby={`del-${projectId}`}
        onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}
        className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/40"
      >
        <form action={deleteProject} className="flex flex-col gap-4 p-5">
          <input type="hidden" name="projectId" value={projectId} />
          <div>
            <h2 id={`del-${projectId}`} className="text-xl font-semibold">Delete project <code className="font-mono">{slug}</code>?</h2>
            <p className="muted text-sm">{name}</p>
          </div>
          <p className="text-sm">
            This permanently deletes the project with all its sessions, hardware, bookings, waitlist alerts and staff list.
            It can&apos;t be undone. To only hide it, use <b>Archive</b> instead.
          </p>
          <div>
            <label className="label" htmlFor={`confirm-${projectId}`}>Type <code className="font-mono">{slug}</code> to confirm</label>
            <input id={`confirm-${projectId}`} name="confirm" className="field font-mono" autoComplete="off" spellCheck={false}
              value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => dialog.current?.close()} autoFocus>Keep it</button>
            {typed.trim().toLowerCase() === slug ? (
              <SubmitButton className="btn-danger" pendingLabel="Deleting…">Delete permanently</SubmitButton>
            ) : (
              <button type="button" className="btn-danger" disabled aria-disabled>Delete permanently</button>
            )}
          </div>
        </form>
      </dialog>
    </>
  );
}
