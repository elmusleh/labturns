"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** Plain-language message for Cloudflare Turnstile error codes (developers.cloudflare.com/turnstile/troubleshooting). */
function humanCheckProblem(code: string): string {
  if (code.startsWith("110")) return "The security check is briefly unavailable because of a setup problem on our side. Please try again later.";
  if (code.startsWith("300") || code.startsWith("600"))
    return "Cloudflare couldn't confirm you're human. Press the button to try again. If it keeps failing, try another browser, or turn off VPN or strict privacy extensions for this page.";
  return "The human check didn't load. Check your connection, then press the button again.";
}

type Props = {
  /** Cloudflare Turnstile site key; without it the button is a plain submit button. */
  siteKey?: string;
  children: React.ReactNode;
  pendingLabel: string;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
};

/**
 * Submit button with Cloudflare's "I'm human" check on demand. Pressing it starts
 * the check; Cloudflare shows a box only if it needs the person to tick it. When the
 * check passes, the form sends itself with the token in our own hidden field, so
 * nobody has to press twice and password-manager autofill can't get in the way.
 */
export function HumanCheckButton({ siteKey, children, pendingLabel, className = "btn", disabled = false, ariaLabel, title }: Props) {
  const { pending } = useFormStatus();
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "checking" | "failed">("idle");
  const [problem, setProblem] = useState("");

  // A token works once: after each submission, start fresh next time.
  useEffect(() => {
    if (pending || !field.current?.value) return;
    field.current.value = "";
    if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
  }, [pending]);

  useEffect(() => () => {
    if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
  }, []);

  /** Cloudflare's script loads after the page; someone pressing quickly (or on a slow phone) waits for it instead of failing. */
  async function turnstileReady(timeoutMs = 10_000): Promise<TurnstileApi | null> {
    const until = Date.now() + timeoutMs;
    while (!window.turnstile && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    return window.turnstile ?? null;
  }

  async function startCheck() {
    setProblem("");
    setPhase("checking");
    const turnstile = siteKey && box.current ? await turnstileReady() : null;
    if (!turnstile || !box.current || !siteKey) {
      setProblem("The human check didn't load. Check your connection, then press the button again.");
      setPhase("failed");
      return;
    }
    if (widget.current) {
      turnstile.reset(widget.current);
      return;
    }
    widget.current = turnstile.render(box.current, {
      sitekey: siteKey,
      theme: "auto",
      size: "flexible",
      appearance: "always",
      "response-field": false,
      callback: (token: string) => {
        if (field.current) field.current.value = token;
        setPhase("idle");
        button.current?.form?.requestSubmit(button.current);
      },
      "expired-callback": () => {
        if (field.current) field.current.value = "";
      },
      "error-callback": (code: string) => {
        console.warn("human check error", code);
        setProblem(humanCheckProblem(code));
        setPhase("failed");
        return true;
      },
    });
  }

  function onClick(e: React.MouseEvent<HTMLButtonElement>) {
    if (!siteKey || field.current?.value) return; // no check configured, or already passed
    e.preventDefault();
    if (button.current?.form && !button.current.form.reportValidity()) return;
    if (phase === "checking") return; // already waiting for Cloudflare
    void startCheck();
  }

  const busy = pending || phase === "checking";
  return (
    <>
      {siteKey && <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" />}
      <input ref={field} type="hidden" name="cf-turnstile-response" defaultValue="" />
      <div ref={box} aria-live="polite" className="min-h-0 empty:hidden" />
      {phase === "checking" && !pending && <p className="muted text-xs">Completing Cloudflare security check…</p>}
      {phase === "failed" && <p role="alert" className="text-sm text-bad">{problem}</p>}
      <button ref={button} type="submit" className={className} onClick={onClick} disabled={disabled || busy} aria-disabled={disabled || busy} aria-label={ariaLabel} title={title}>
        {pending ? pendingLabel : phase === "checking" ? "…" : children}
      </button>
    </>
  );
}
