// Configures Supabase Auth for PRODUCTION via the Management API:
// site URL, redirect allow-list, the sign-in email template (6-digit code),
// code lifetime and custom SMTP (required: Supabase's built-in mailer only
// sends to project team members).
//
// Usage:
//   SUPABASE_ACCESS_TOKEN=... PROJECT_REF=... SITE_URL=https://... \
//   SMTP_HOST=... SMTP_PORT=587 SMTP_USER=... SMTP_PASS=... SMTP_ADMIN_EMAIL=... SMTP_SENDER_NAME="LabTurns" \
//   TURNSTILE_SECRET_KEY=... \
//   node scripts/configure-auth.mjs
// Every variable except the first three is optional; unset ones leave that setting unchanged.
// EXTRA_SITE_URLS (comma-separated) stay allowed as sign-in redirects, e.g. the old
// *.vercel.app address while students still have links to it.
// EMAIL_RATE_LIMIT caps Supabase sign-in emails per hour (default 150, below the
// 200/hour limit of the cPanel mail server so app emails still get through).
import { readFileSync } from "node:fs";

const need = (k) => {
  const v = process.env[k];
  if (!v) {
    console.error(`Missing ${k}`);
    process.exit(1);
  }
  return v;
};

const token = need("SUPABASE_ACCESS_TOKEN");
const ref = need("PROJECT_REF");
const site = need("SITE_URL").replace(/\/$/, "");
const template = readFileSync(new URL("../supabase/templates/sign-in.html", import.meta.url), "utf8");
const subject = "Your LabTurns sign-in code";

const body = {
  site_url: site,
  uri_allow_list: [site, ...(process.env.EXTRA_SITE_URLS ?? "").split(",")]
    .map((u) => u.trim().replace(/\/$/, ""))
    .filter(Boolean)
    .map((u) => `${u}/**`)
    .join(","),
  disable_signup: false,
  external_email_enabled: true,
  mailer_autoconfirm: false,
  mailer_otp_exp: 900,
  mailer_otp_length: 6,
  external_anonymous_users_enabled: false,
};

// Bot check on sign-in (Cloudflare Turnstile). The site key goes to Vercel as
// NEXT_PUBLIC_TURNSTILE_SITE_KEY; the secret only to Supabase, which verifies tokens.
if (process.env.TURNSTILE_SECRET_KEY) {
  Object.assign(body, {
    security_captcha_enabled: true,
    security_captcha_provider: "turnstile",
    security_captcha_secret: process.env.TURNSTILE_SECRET_KEY,
  });
} else if (process.env.DISABLE_CAPTCHA === "true") {
  body.security_captcha_enabled = false;
}

if (process.env.SMTP_HOST) {
  Object.assign(body, {
    smtp_host: process.env.SMTP_HOST,
    smtp_port: process.env.SMTP_PORT ?? "587",
    smtp_user: need("SMTP_USER"),
    smtp_pass: need("SMTP_PASS"),
    smtp_admin_email: need("SMTP_ADMIN_EMAIL"),
    smtp_sender_name: process.env.SMTP_SENDER_NAME ?? "LabTurns",
    smtp_max_frequency: 60,
    // Free-plan projects can only change email templates once custom SMTP is set.
    mailer_subjects_magic_link: subject,
    mailer_templates_magic_link_content: template,
    mailer_subjects_confirmation: subject,
    mailer_templates_confirmation_content: template,
    // Supabase only accepts a higher email rate limit once custom SMTP is set.
    rate_limit_email_sent: Number(process.env.EMAIL_RATE_LIMIT ?? 150),
  });
} else {
  console.warn(
    "SMTP_HOST not set: only project team members get sign-in emails, and they use Supabase's default link template (no 6-digit code).",
  );
}

const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth`, {
  method: "PATCH",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
if (!res.ok) {
  console.error("Failed:", res.status, await res.text());
  process.exit(1);
}
console.log("Auth configured for", site);
