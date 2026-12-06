"use client";

import { useEffect, useState } from "react";
import { HumanCheckButton } from "@/components/HumanCheckButton";

/**
 * "Send a new code" with a visible cooldown. The server enforces the same wait,
 * this only shows it so students don't tap repeatedly while the email is on its way.
 * The human check runs only when the button is pressed.
 */
export function ResendButton({ secondsLeft, siteKey }: { secondsLeft: number; siteKey?: string }) {
  const [left, setLeft] = useState(secondsLeft);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const deadline = performance.now() + secondsLeft * 1000;
    const id = window.setInterval(() => {
      const next = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      setLeft(next);
      if (next === 0) window.clearInterval(id);
    }, 250);
    return () => window.clearInterval(id);
  }, [secondsLeft]);

  const waiting = left > 0;
  return (
    <HumanCheckButton siteKey={siteKey} className="btn-secondary" pendingLabel="Sending…" disabled={waiting}>
      <span aria-live="polite">{waiting ? `Send a new code in ${left}s` : "Send a new code"}</span>
    </HumanCheckButton>
  );
}
