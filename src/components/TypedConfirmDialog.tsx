"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { SubmitButton } from "@/components/SubmitButton";

/**
 * Clean danger-zone button that opens a modal requiring the user to type an exact
 * confirmation string (e.g. lab code or email address) before the destructive
 * submit button becomes enabled. Keeps the page uncluttered until needed.
 */
export function TypedConfirmDialog({
  action,
  fields = {},
  trigger,
  title,
  expected,
  inputLabel,
  confirm,
  pending = "Deleting…",
  triggerClassName = "btn-danger btn-sm",
  children,
}: {
  action: (formData: FormData) => void | Promise<void>;
  fields?: Record<string, string>;
  trigger: string;
  title: string;
  expected: string;
  inputLabel: string;
  confirm: string;
  pending?: string;
  triggerClassName?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const titleId = `${uid}-title`;
  const inputId = `${uid}-input`;
  const [typed, setTyped] = useState("");
  const matches = typed.trim().toLowerCase() === expected.trim().toLowerCase();

  const open = () => {
    setTyped("");
    ref.current?.showModal();
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      ref.current?.close();
    }
  };

  return (
    <>
      <button type="button" className={triggerClassName} onClick={open}>
        {trigger}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
        className="m-auto max-h-[90dvh] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/45"
      >
        <form action={handleAction} className="flex flex-col gap-4 p-5">
          <h3 id={titleId} className="text-lg font-semibold text-bad">{title}</h3>
          <div className="flex flex-col gap-2 text-sm">{children}</div>
          {Object.entries(fields).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <div>
            <label className="label" htmlFor={inputId}>
              {inputLabel}: <code className="font-mono text-fg">{expected}</code>
            </label>
            <input
              id={inputId}
              name="confirm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              required
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={expected}
              className="field font-mono"
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className="btn-secondary btn-sm" onClick={() => ref.current?.close()}>
              Cancel
            </button>
            <SubmitButton
              className="btn-danger btn-sm disabled:cursor-not-allowed disabled:opacity-45"
              pendingLabel={pending}
              disabled={!matches}
            >
              {confirm}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
