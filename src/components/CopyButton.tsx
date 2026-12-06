"use client";

import { useState } from "react";

/** Copies text to the clipboard and briefly confirms "Copied!". */
export function CopyButton({ text, label = "Copy link for teammates", className = "btn-secondary !min-h-9 !py-1 text-sm" }: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback: ignore if clipboard is unavailable.
    }
  };

  return (
    <button type="button" onClick={copy} className={`${className} cursor-pointer`}>
      {copied ? "Copied!" : label}
    </button>
  );
}
