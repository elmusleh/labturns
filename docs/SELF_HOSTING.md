# Self-Hosting Guide

LabTurns is designed to run cleanly on free or low-cost managed tiers: **Supabase** (Postgres + Auth) + **Vercel** (Next.js + Daily Cron) + any **SMTP mailbox** or **Resend** account.

## 1. Create a Supabase project

1. Create a new project in [Supabase](https://supabase.com) (choose an EU region such as Frankfurt `eu-central-1` for GDPR compliance).
2. Link the CLI and push all database migrations:
   ```bash
   npx supabase login
   npx supabase link --project-ref <YOUR_PROJECT_REF>
   npx supabase db push --remote
   ```
3. Add your first platform admin (who can create labs and manage all projects):
   ```bash
   SUPABASE_URL=https://<YOUR_PROJECT_REF>.supabase.co \
   SUPABASE_SECRET_KEY=<YOUR_SERVICE_ROLE_KEY> \
   npm run admin:add -- you@example.edu
   ```
4. Enable `pg_cron` in Supabase → Database → Extensions if not already enabled (used for automatic post-semester personal data cleanup).

## 2. Configure Auth email & optional Turnstile

LabTurns uses passwordless 6-digit email codes (plus magic links).

1. **Custom SMTP (recommended):** Configure your SMTP credentials in Supabase → Authentication → SMTP Settings (or run `PROJECT_REF=<YOUR_PROJECT_REF> ./scripts/enable-smtp.sh`), and apply the custom email template from `supabase/templates/sign-in.html`.
2. **Cloudflare Turnstile (optional but recommended):** Create a Turnstile widget in Cloudflare, set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` in Vercel, and configure the secret key in Supabase Auth (`PROJECT_REF=<YOUR_PROJECT_REF> ./scripts/enable-turnstile.sh`).

## 3. Deploy to Vercel

1. Import your fork/copy of this repository in [Vercel](https://vercel.com).
2. Configure the following environment variables in **Vercel → Project Settings → Environment Variables** (see `.env.example` for descriptions):

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Supabase anon/publishable key |
| `SUPABASE_SECRET_KEY` | Yes | Supabase service-role key (server-only) |
| `SITE_URL` | Yes | Canonical public URL, e.g. `https://labturns.example.org` |
| `APP_SECRET` | Yes | Random 32-byte hex (`openssl rand -hex 32`) for signed links |
| `CRON_SECRET` | Yes | Random 32-byte hex for `/api/cron/daily` |
| `EMAIL_FROM` | Yes | Sender header, e.g. `LabTurns <noreply@example.org>` |
| `EMAIL_REPLY_TO` | Recommended | Fallback Reply-To if a lab has no `coordinator_email` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE` | Yes (or `RESEND_API_KEY`) | Outbound email provider |
| `AUTH_EMAIL_HAS_CODE` | Recommended | Set `true` once custom SMTP + `sign-in.html` template are active |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Optional | Cloudflare Turnstile public site key (strongly recommended when `OPEN_SIGNUP=true`) |
| `OPEN_SIGNUP` | Optional | `true` (default): any valid email can sign in; per-lab `allowed_domains` still applies. Set `false` for campus-only instances. |
| `EMAIL_DAILY_LIMIT` | Optional | Daily email cap (e.g. `100` for Resend free tier). Triggers platform alerts at 80%, 95%, and 100%. |
| `ALERT_WEBHOOK_URL` | Optional | Discord, Slack, `ntfy.sh`, or JSON webhook for out-of-band quota & Turnstile alerts (works even if SMTP is exhausted). |
| `ALERT_WEBHOOK_TOKEN` | Optional | Bearer token for private/reserved webhooks (e.g. `ntfy.sh` access token `tk_...`). |
| `ERROR_WEBHOOK_URL` | Optional | Separate webhook for live client error boundary reports (`/api/error-report`). Falls back to `ALERT_WEBHOOK_URL` when unset. |
| `CALENDAR_TOKEN_VERSION` | Optional | Integer version (default `1`) for signed `webcal://` calendar feed tokens; increment to globally revoke old feed URLs. |
| `SEND_BOOKING_CONFIRMATIONS` | Optional | Set `true` to email every self-booking (keep `false` on low SMTP hourly limits) |
| `OPERATOR_NAME`, `OPERATOR_STREET`, `OPERATOR_POSTAL_CITY`, `OPERATOR_COUNTRY`, `OPERATOR_PHONE`, `OPERATOR_EMAIL` | Recommended | Legal notice (`/impressum`) & contact page details |
| `GITHUB_REPO_URL` | Optional | Footer source-code link (set empty to hide) |
| `CSP_MODE` | Optional | `enforce` (default), `report-only`, or `off` |

3. Deploy! Vercel automatically schedules `/api/cron/daily` at `15:00 UTC` via `vercel.json`.

### Running on your own server / private LAN (without Vercel)

If you prefer to host LabTurns privately on a university VM or local server instead of Vercel:

1. Point `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` at your self-hosted or cloud Supabase instance, and set `OPEN_SIGNUP=false` (plus `GITHUB_REPO_URL=` empty if you want to hide public GitHub links).
2. Build and run the Next.js server behind your reverse proxy (Caddy / Nginx):
   ```bash
   npm ci && npm run build && npm start -- -p 3000
   ```
3. Schedule the daily reminders, rolling recurring sessions, and retention cleanup job with system `cron` (replacing Vercel Cron):
   ```cron
   0 15 * * * curl -fsS -H "Authorization: Bearer YOUR_CRON_SECRET" https://labturns.example.org/api/cron/daily >/dev/null
   ```

## 4. Built-in sandbox (`/demo`)

No seeding is required: `/demo` is built into the platform. Any visitor who types `demo` on `/` (or opens `/demo`) signs in via Turnstile + email OTP and receives their own private `sandbox-*` lab provisioned from `src/lib/sandbox-template.json` (with sample hardware, a no-hardware lab visit, pre-filled sessions, recurring schedule, and 7-day auto-expiry). Sandbox creation is rate-limited to 3 per user per 24 hours and skips automated capacity/pre-purge emails in `/api/cron/daily`.

## 5. Email quota monitoring, emergency levers & scaling

Platform admins can inspect today's email count, breakdown (app notifications vs. sign-in OTPs vs. failures), and the `00:00 UTC` reset countdown under **`/account` → Platform health & email quota**.

- **Before you hit a limit:** Set `EMAIL_DAILY_LIMIT` (e.g. `100` or `200`) and `ALERT_WEBHOOK_URL` (e.g. `https://ntfy.sh/<random-topic>`, plus optional `ALERT_WEBHOOK_TOKEN=tk_...` for reserved ntfy topics). LabTurns sends deduplicated alerts at **80%**, **95%**, and **100%** (or on provider failure). Using an out-of-band webhook ensures you are notified even if SMTP itself is blocked.
- **Emergency Operations Runbook (env-only, zero code changes):** All levers below live in **Vercel → Project Settings → Environment Variables** (or can be updated in seconds by an AI agent via the Vercel MCP server / `vercel env`, followed by a production redeploy):
  1. **Stop external sign-up / OTP drain immediately:** Set `OPEN_SIGNUP=false` and redeploy. Existing active labs keep working; external sign-ups are blocked until the `00:00 UTC` reset.
  2. **Keep booking emails off:** Verify `SEND_BOOKING_CONFIRMATIONS=false` (default).
  3. **Verify bot protection:** Ensure `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set in Vercel and run `./scripts/check-turnstile.sh` (or `./scripts/enable-turnstile.sh`) for Supabase Auth.
  4. **Hot-swap outbound email provider:** Update `RESEND_API_KEY` (preferred if set) or `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_SECURE` in Vercel and redeploy; for Supabase Auth OTP mail, update Supabase Auth SMTP via `./scripts/enable-smtp.sh` (or Supabase Dashboard → Authentication → SMTP Settings).
  5. **Stop new `/demo` sandboxes if spammed:** Set `OPEN_SIGNUP=false` in Vercel and redeploy (all `/demo` provisioning requires Turnstile-protected sign-in and is rate-limited to 3/24h per user).
- **Scaling up:** Switch outbound mail (both in Vercel and Supabase Auth SMTP) to a dedicated EU transactional provider (**Scaleway Transactional Email**, **Amazon SES `eu-central-1`**, **Brevo**, or **Resend Pro**), then upgrade Supabase and Vercel plans as concurrent traffic grows.

## 6. Custom domain & DNS checklist

When attaching a custom domain (e.g. `labturns.example.org`):
- Point DNS to Vercel and update `SITE_URL` + Supabase Auth Site URL / Redirect URLs (see `scripts/switch-domain.sh`).
- If sending email from the same domain, publish **SPF**, **DKIM**, and **DMARC** records so sign-in codes and reminders land in Inbox instead of Junk.

## 7. Database backups (privacy-first)

To stay aligned with LabTurns' automatic post-semester purge and instant account deletion promises, **avoid keeping standing local copies of `data.sql`** (which contain student email addresses).

- For day-to-day safety, rely on your database host's managed EU backups (Supabase) rather than pulling personal data onto a personal machine.
- Only take a temporary local snapshot **immediately before a risky production migration**, outside the git repository on an encrypted disk with owner-only permissions (`700` / `600`, e.g. `~/backups/labturns`):

```bash
umask 077
DIR="$HOME/backups/labturns/$(date +%F)-before-migration"
mkdir -p "$DIR"
npx supabase db dump --linked --role-only -f "$DIR/roles.sql"
npx supabase db dump --linked -f "$DIR/schema.sql"
npx supabase db dump --linked --data-only -f "$DIR/data.sql"
```

Once the migration is verified in production, **delete the temporary snapshot immediately** (never retain local data dumps past verification or past a lab's `delete_after` date).
