"use client";

import { useFormStatus } from "react-dom";

/** Submit button that disables itself while the form is sending, so a double tap sends once. */
export function SubmitButton({
  children,
  pendingLabel,
  className = "btn",
  disabled = false,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  className?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  const off = pending || disabled;
  return (
    <button className={className} type="submit" disabled={off} aria-disabled={off}>
      {pending ? pendingLabel : children}
    </button>
  );
}
