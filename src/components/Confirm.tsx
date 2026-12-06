"use client";

import { useId, useRef, type ReactNode } from "react";

/**
 * Modal confirmation dialog for critical actions (cancelling, deleting, removing).
 * Uses native <dialog> (focus trap, Esc to close, dimmed backdrop) so accidental
 * clicks cannot trigger destructive actions.
 */
export function Confirm({
  label,
  title,
  trigger,
  ariaLabel,
  children,
  className = "btn-danger btn-sm",
}: {
  label: string;
  title?: string;
  trigger?: ReactNode;
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const heading = title ?? label.replace(/…$/, "?");

  return (
    <>
      <button
        type="button"
        aria-label={ariaLabel}
        title={ariaLabel}
        className={`${className} cursor-pointer`}
        onClick={() => dialog.current?.showModal()}
      >
        {trigger ?? label}
      </button>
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
          <h2 id={headingId} className="text-lg font-semibold">{heading}</h2>
          <div className="flex flex-col gap-3">{children}</div>
          <div className="flex justify-end border-t border-line pt-3">
            <button type="button" className="btn-secondary !min-h-9 !py-1 text-sm" onClick={() => dialog.current?.close()} autoFocus>
              Cancel
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
