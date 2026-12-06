import "server-only";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return value;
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
  /** Cloudflare Turnstile site key. When set, sign-in requires the "I'm human" check. */
  turnstileSiteKey: () => process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || undefined,
  /**
   * True once Supabase sends our own sign-in email (custom SMTP + template with a
   * 6-digit code). Until then Supabase's default email has a link only.
   */
  authEmailHasCode: () => process.env.AUTH_EMAIL_HAS_CODE === "true",
  sendBookingConfirmations: () => process.env.SEND_BOOKING_CONFIRMATIONS === "true",
};
