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
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Optional | Cloudflare Turnstile public site key |
| `SEND_BOOKING_CONFIRMATIONS` | Optional | Set `true` to email every self-booking (keep `false` on low SMTP hourly limits) |
| `OPERATOR_NAME`, `OPERATOR_STREET`, `OPERATOR_POSTAL_CITY`, `OPERATOR_COUNTRY`, `OPERATOR_PHONE`, `OPERATOR_EMAIL` | Recommended | Legal notice (`/impressum`) & contact page details |
| `GITHUB_REPO_URL` | Optional | Footer source-code link (set empty to hide) |
| `CSP_MODE` | Optional | `enforce` (default), `report-only`, or `off` |

3. Deploy! Vercel automatically schedules `/api/cron/daily` at `15:00 UTC` via `vercel.json`.

## 4. Custom domain & DNS checklist

When attaching a custom domain (e.g. `labturns.example.org`):
- Point DNS to Vercel and update `SITE_URL` + Supabase Auth Site URL / Redirect URLs (see `scripts/switch-domain.sh`).
- If sending email from the same domain, publish **SPF**, **DKIM**, and **DMARC** records so sign-in codes and reminders land in Inbox instead of Junk.

## 5. Database backups (privacy-first)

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
