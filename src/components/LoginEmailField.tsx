"use client";

import { useState } from "react";
import { domainWarning } from "@/lib/login";

type Props = {
  placeholder: string;
  hint: string | null;
  /** The restricted lab's domains; empty for open labs and general sign-in (no warning). */
  domains: string[];
  defaultValue?: string;
};

/**
 * Email input for the sign-in page. For a restricted lab it warns (never blocks) once the address
 * is outside the lab's domains: checked when leaving the field, then on every edit after that.
 */
export function LoginEmailField({ placeholder, hint, domains, defaultValue }: Props) {
  const [value, setValue] = useState(defaultValue ?? "");
  const [checked, setChecked] = useState(Boolean(defaultValue));
  const warning = checked ? domainWarning(value, domains) : null;
  const describedBy = [hint && "email-hint", warning && "email-warning"].filter(Boolean).join(" ") || undefined;

  return (
    <div>
      <label className="label" htmlFor="email">Email address</label>
      <input
        id="email"
        name="email"
        type="email"
        required
        autoComplete="username"
        inputMode="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder={placeholder}
        className="field"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => setChecked(true)}
        aria-describedby={describedBy}
      />
      {hint && <p id="email-hint" className="muted mt-1.5 text-sm">{hint}</p>}
      <p id="email-warning" aria-live="polite" className={warning ? "mt-1.5 text-sm text-warn" : "sr-only"}>
        {warning ?? ""}
      </p>
    </div>
  );
}
