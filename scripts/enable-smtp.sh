#!/usr/bin/env bash
# Turns on our own email sender (cPanel mailbox, e.g. Namecheap Stellar Plus) for
# PRODUCTION: Supabase sign-in emails (6-digit code template) and the app's own
# emails (reminders, spot alerts, admin changes).
#
# It asks for the SMTP password without showing it, checks the login with the
# mail server, optionally sends you a test email, then:
#   1. configures Supabase Auth via scripts/configure-auth.mjs (SMTP + template +
#      EMAIL_RATE_LIMIT sign-in emails per hour, default 150), and
#   2. stores SMTP_* , EMAIL_FROM and AUTH_EMAIL_HAS_CODE=true in Vercel production.
# Nothing is saved to disk. Redeploy afterwards so the app uses the new values.
#
# Usage: scripts/enable-smtp.sh   (needs `npx supabase login` and `npx vercel login` done once)
# Overrides: SMTP_HOST, SMTP_PORT (465), SMTP_USER, SENDER_NAME, SITE_URL, EXTRA_SITE_URLS.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT_REF="${PROJECT_REF:?Set PROJECT_REF (your Supabase project ref)}"
SITE_URL="${SITE_URL:-https://labturns.mawqiei.net}"
EXTRA_SITE_URLS="${EXTRA_SITE_URLS:-https://mro-lab-booking.vercel.app}"
SMTP_PORT="${SMTP_PORT:-465}"
SMTP_USER="${SMTP_USER:-noreply@labturns.mawqiei.net}"
SENDER_NAME="${SENDER_NAME:-LabTurns}"

SUPABASE_ACCESS_TOKEN="${SUPABASE_ACCESS_TOKEN:-$(secret-tool lookup service "Supabase CLI" username supabase 2>/dev/null || true)}"
if [ -z "$SUPABASE_ACCESS_TOKEN" ]; then
  echo "No Supabase token found. Run: npx supabase login" >&2
  exit 1
fi

if ! curl -sfo /dev/null "$SITE_URL"; then
  echo "$SITE_URL does not answer yet. Finish the DNS step (and scripts/switch-domain.sh) first." >&2
  exit 1
fi

if [ -z "${SMTP_HOST:-}" ]; then
  read -rp "SMTP server (cPanel → Email Accounts → Connect Devices, 'Outgoing Server'): " SMTP_HOST
fi
SMTP_HOST="$(printf %s "$SMTP_HOST" | tr -d '[:space:]')"
[ -n "$SMTP_HOST" ] || { echo "No SMTP server given." >&2; exit 1; }

echo "Mailbox: $SMTP_USER   Server: $SMTP_HOST:$SMTP_PORT"
read -rsp "Mailbox password (input hidden), then press Enter: " SMTP_PASS
echo
[ -n "$SMTP_PASS" ] || { echo "No password given." >&2; exit 1; }
read -rp "Send a test email to (leave empty to skip): " TEST_TO

SMTP_SECURE=false
[ "$SMTP_PORT" = "465" ] && SMTP_SECURE=true
export SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS SMTP_SECURE SENDER_NAME TEST_TO

# Check the login (and optionally send a test) with the same library the app uses.
node --input-type=module -e '
import nodemailer from "nodemailer";
const e = process.env;
const t = nodemailer.createTransport({ host: e.SMTP_HOST, port: Number(e.SMTP_PORT), secure: e.SMTP_SECURE === "true", auth: { user: e.SMTP_USER, pass: e.SMTP_PASS } });
try { await t.verify(); console.log("Mail server accepted the login."); }
catch (err) { console.error("Login failed:", err.message); process.exit(1); }
if (e.TEST_TO) {
  const info = await t.sendMail({ from: `${e.SENDER_NAME} <${e.SMTP_USER}>`, to: e.TEST_TO, subject: "LabTurns test email",
    text: "If you can read this in your inbox (not Junk), the LabTurns sender works." });
  console.log("Test email sent:", info.response);
}'

echo "Configuring Supabase Auth…"
SUPABASE_ACCESS_TOKEN="$SUPABASE_ACCESS_TOKEN" PROJECT_REF="$PROJECT_REF" SITE_URL="$SITE_URL" \
  EXTRA_SITE_URLS="$EXTRA_SITE_URLS" SMTP_ADMIN_EMAIL="$SMTP_USER" SMTP_SENDER_NAME="$SENDER_NAME" \
  node scripts/configure-auth.mjs

echo "Saving the sender in Vercel (production)…"
put() { printf %s "$2" | npx vercel env add "$1" production --force "$3" >/dev/null; echo "  $1 saved"; }
put SMTP_HOST "$SMTP_HOST" --no-sensitive
put SMTP_PORT "$SMTP_PORT" --no-sensitive
put SMTP_SECURE "$SMTP_SECURE" --no-sensitive
put SMTP_USER "$SMTP_USER" --no-sensitive
put SMTP_PASS "$SMTP_PASS" --sensitive
put EMAIL_FROM "$SENDER_NAME <$SMTP_USER>" --no-sensitive
put AUTH_EMAIL_HAS_CODE "true" --no-sensitive

echo "Done. Redeploy production so the app uses the new sender."
