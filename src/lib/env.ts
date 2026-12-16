import "server-only";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return value;
}

/** Reads an env var dynamically at runtime so Next.js/Turbopack never statically inlines `NEXT_PUBLIC_*` build-time values. */
function optional(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

export const env = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL"),
  supabasePublishableKey: () => required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
  supabaseSecretKey: () => required("SUPABASE_SECRET_KEY"),
  siteUrl: () => (process.env.SITE_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  appSecret: () => required("APP_SECRET"),
  cronSecret: () => required("CRON_SECRET"),
  emailFrom: () => process.env.EMAIL_FROM ?? "LabTurns <no-reply@localhost>",
  /** Where student replies go (e.g. the coordinator's university inbox). Optional. */
  emailReplyTo: () => process.env.EMAIL_REPLY_TO || undefined,
  /** Cloudflare Turnstile site key. Read dynamically so runtime overrides (e.g. local E2E / self-hosted containers) work without rebuilding. */
  turnstileSiteKey: () => optional("NEXT_PUBLIC_TURNSTILE_SITE_KEY"),
  /**
   * Cloudflare Turnstile secret key for server-side Siteverify on Next.js actions
   * (lab creation/import and repeated failed lab-code lookups). Optional; when unset,
   * Supabase Auth still verifies sign-in Turnstile tokens using its own secret.
   */
  turnstileSecretKey: () => process.env.TURNSTILE_SECRET_KEY?.trim() || undefined,
  /**
   * True once Supabase sends our own sign-in email (custom SMTP + template with a
   * 6-digit code). Until then Supabase's default email has a link only.
   */
  authEmailHasCode: () => process.env.AUTH_EMAIL_HAS_CODE === "true",
  sendBookingConfirmations: () => process.env.SEND_BOOKING_CONFIRMATIONS === "true",
  /**
   * When true (default), anyone with a valid email address can sign in to browse, test,
   * or create a lab; per-lab `allowed_domains` still controls who can book in restricted labs.
   * Set OPEN_SIGNUP=false on institutional self-hosted instances to restrict sign-in globally.
   */
  openSignup: () => process.env.OPEN_SIGNUP !== "false",
  /** Optional daily email quota (e.g. 100 for Resend free tier). Alerts fire at 80%, 95%, and 100%. */
  emailDailyLimit: (): number | null => {
    const raw = process.env.EMAIL_DAILY_LIMIT?.trim();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : null;
  },
  /** Optional out-of-band webhook (Discord, Slack, ntfy, or JSON) for quota & sign-in health alerts. */
  alertWebhookUrl: () => process.env.ALERT_WEBHOOK_URL?.trim() || undefined,
  /** Optional Bearer token for protected webhooks such as reserved ntfy.sh topics (`tk_...`). */
  alertWebhookToken: () => process.env.ALERT_WEBHOOK_TOKEN?.trim() || undefined,
};
