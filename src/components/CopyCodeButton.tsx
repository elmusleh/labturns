"use client";

import { useState } from "react";

/** Compact 1-tap copy button for join codes and invite links. */
export function CopyCodeButton({
  value,
  label = "Copy",
  copiedLabel = "Copied ✓",
  className = "btn-secondary btn-sm",
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = value;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        return;
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button type="button" onClick={copy} aria-live="polite" className={className}>
      {copied ? copiedLabel : label}
    </button>
  );
}
