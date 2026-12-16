"use client";

import { useFormStatus } from "react-dom";

/** Submit button that disables itself while the form is sending, so a double tap sends once. */
export function SubmitButton({
  children,
  pendingLabel,
  className = "btn",
  disabled = false,
  ariaLabel,
  title,
  form,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  form?: string;
}) {
  const { pending } = useFormStatus();
  const off = pending || disabled;
  return (
    <button className={className} type="submit" form={form} disabled={off} aria-disabled={off} aria-label={ariaLabel} title={title}>
      {pending ? pendingLabel : children}
    </button>
  );
}
