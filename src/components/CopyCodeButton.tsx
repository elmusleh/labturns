"use client";

import { useState } from "react";

/** Compact 1-tap copy button for join codes and invite links. */
export function CopyCodeButton({
  value,
  label = "Copy",
  copiedLabel = "Copied!",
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
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (non-HTTPS or blocked).
    }
  };

  return (
    <button type="button" onClick={copy} className={className}>
      {copied ? copiedLabel : label}
    </button>
  );
}
