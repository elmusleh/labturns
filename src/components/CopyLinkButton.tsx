"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";

type Props = {
  url: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  title?: string;
  /** Show only the icon; the label stays available to screen readers. */
  iconOnly?: boolean;
};

/**
 * Lightweight 1-click clipboard copy button with instant feedback and a graceful fallback
 * for browsers where `navigator.clipboard` is restricted.
 */
export function CopyLinkButton({
  url,
  label = "Copy link",
  copiedLabel = "Copied",
  className = "btn-secondary btn-sm",
  title,
  iconOnly = false,
}: Props) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const handleCopy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      try {
        const area = document.createElement("textarea");
        area.value = url;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={className}
      title={title ?? (iconOnly ? label : `Copy ${url}`)}
      aria-live="polite"
    >
      <Icon name={copied ? "check" : "link"} className="h-3.5 w-3.5 shrink-0" />
      <span className={iconOnly ? "sr-only" : undefined}>{copied ? copiedLabel : label}</span>
    </button>
  );
}
