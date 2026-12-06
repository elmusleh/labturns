/** Shared sign-in timing, used by the server actions and the countdown. */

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
