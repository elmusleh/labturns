/** Shared sign-in timing and copy, used by the server actions, the countdown and the sign-in page. */
import { emailDomain, formatDomainList, hasPlusAlias, isValidEmail, normaliseEmail } from "@/lib/domain";

/** Seconds a student must wait before asking for another sign-in email. Matches Supabase's per-address limit. */
export const RESEND_COOLDOWN_SECONDS = 60;

/** How long a sign-in code or link stays valid (Supabase `otp_expiry`). */
export const CODE_LIFETIME_MINUTES = 15;

/** Seconds left before a new email may be requested, given when the last one was sent (ms since epoch). */
export function cooldownLeft(sentAtMs: number, nowMs: number): number {
  if (!Number.isFinite(sentAtMs) || sentAtMs <= 0) return 0;
  const left = Math.ceil((sentAtMs + RESEND_COOLDOWN_SECONDS * 1000 - nowMs) / 1000);
  return Math.min(RESEND_COOLDOWN_SECONDS, Math.max(0, left));
}

/** Where to go after sign-in: only same-site paths (never another site, never back to /login). */
export function safeNext(v: unknown): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") && !s.startsWith("/login") ? s : "/";
}

/** The lab a sign-in is for, when `next` points inside one that is not a draft. */
export type LoginLab = { name: string; domains: string[]; accessMode?: string | null };

/** Copy for the sign-in email step, chosen by where the student goes next and which lab (if any) they sign in for. */
export type LoginCopy = { intro: string; placeholder: string; hint: string | null };

export function loginCopy(next: string, lab: LoginLab | null, openSignup: boolean): LoginCopy {
  const path = next.split(/[?#]/)[0]!;
  const domains = (lab?.domains ?? []).map((d) => d.replace(/^@/, "").toLowerCase()).filter(Boolean);

  const intro =
    path === "/demo"
      ? "Sign in to open your private Sandbox lab with full student and admin access. It is deleted after 7 days."
      : path === "/new"
        ? "Sign in to create your lab."
        : path.startsWith("/claim/")
          ? "Sign in to claim your seat."
          : lab
            ? `Sign in to continue to ${lab.name}.`
            : "No password needed. We'll email you a sign-in code.";

  if (lab?.accessMode === "invite_only") {
    return {
      intro,
      placeholder: "you@example.com",
      hint: "This lab is limited to invited participants. Sign in with the email address you were invited with.",
    };
  }
  if (domains.length > 0) {
    return { intro, placeholder: `you@${domains[0]}`, hint: `This lab accepts ${formatDomainList(domains)} email addresses.` };
  }
  return { intro, placeholder: "you@example.com", hint: openSignup ? "Any email address works." : null };
}

/** Non-blocking warning when a typed address uses a '+' alias or is outside a restricted lab's domains. */
export function domainWarning(email: string, domains: string[]): string | null {
  const e = normaliseEmail(email);
  if (!isValidEmail(e)) return null;
  if (hasPlusAlias(e)) {
    return "Please use your regular email address without '+' aliases (e.g. name@domain, not name+1@domain).";
  }
  const clean = domains.map((d) => d.replace(/^@/, "").toLowerCase()).filter(Boolean);
  if (clean.length === 0 || clean.includes(emailDomain(e))) return null;
  return `@${emailDomain(e)} addresses can't book in this lab. You can still sign in, but use one of the addresses above to book.`;
}

/** Sign-in link that brings you back to `current` afterwards (plain /login from the home page or /login itself). */
export function signInHref(current: string): string {
  const next = safeNext(current);
  return next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}
