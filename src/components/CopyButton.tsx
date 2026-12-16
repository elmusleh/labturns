"use client";

import { useState } from "react";

/** Copies text to the clipboard and briefly confirms "Copied". */
export function CopyButton({ text, label = "Copy link for teammates", className = "btn-secondary btn-sm" }: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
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
    <button type="button" onClick={copy} aria-live="polite" className={`${className} cursor-pointer`}>
      {copied ? "Copied ✓" : label}
    </button>
  );
}
