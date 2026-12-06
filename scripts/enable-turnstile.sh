#!/usr/bin/env bash
# Turns on the Cloudflare Turnstile bot check for sign-in in PRODUCTION Supabase.
# Asks for the widget's secret key without showing it and sends it straight to
# Supabase Auth (Management API) via scripts/configure-auth.mjs. Nothing is saved
# to disk. Run it only after NEXT_PUBLIC_TURNSTILE_SITE_KEY is live on Vercel,
# otherwise every sign-in fails. Undo: DISABLE_CAPTCHA=true with configure-auth.mjs.
#
# Usage: scripts/enable-turnstile.sh   (needs `npx supabase login` done once)
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT_REF="${PROJECT_REF:?Set PROJECT_REF (your Supabase project ref)}"
SITE_URL="${SITE_URL:-https://labturns.mawqiei.net}"
EXTRA_SITE_URLS="${EXTRA_SITE_URLS:-https://mro-lab-booking.vercel.app}"

SUPABASE_ACCESS_TOKEN="${SUPABASE_ACCESS_TOKEN:-$(secret-tool lookup service "Supabase CLI" username supabase 2>/dev/null || true)}"
if [ -z "$SUPABASE_ACCESS_TOKEN" ]; then
  echo "No Supabase token found. Run: npx supabase login" >&2
  exit 1
fi

read -rsp "Paste the Turnstile SECRET key (input hidden), then press Enter: " TURNSTILE_SECRET_KEY
echo
# Trim spaces and line breaks that copy-paste may add.
TURNSTILE_SECRET_KEY="$(printf %s "$TURNSTILE_SECRET_KEY" | tr -d '[:space:]')"
case "$TURNSTILE_SECRET_KEY" in
  0x*) ;;
  *) echo "That does not look like a Turnstile secret key (it starts with 0x)." >&2; exit 1 ;;
esac
if [ "${#TURNSTILE_SECRET_KEY}" -lt 30 ]; then
  echo "That is too short for a secret key (${#TURNSTILE_SECRET_KEY} characters). Did you paste the SITE key? Copy the longer 'Secret key'." >&2
  exit 1
fi

# Ask Cloudflare whether the secret is valid, using a dummy token: a valid secret
# answers "invalid-input-response", a wrong one "invalid-input-secret".
CHECK="$(curl -s -X POST https://challenges.cloudflare.com/turnstile/v0/siteverify \
  --data-urlencode "secret=$TURNSTILE_SECRET_KEY" --data-urlencode "response=dummy-token")"
case "$CHECK" in
  *invalid-input-secret*) echo "Cloudflare says this secret key is wrong. Copy the Secret key of the 'MRO Lab Booking' widget again." >&2; exit 1 ;;
  *invalid-input-response*|*'"success":true'*) echo "Cloudflare accepted the secret key." ;;
  *) echo "Could not confirm the secret with Cloudflare (answer: ${CHECK:0:120}). Not saving." >&2; exit 1 ;;
esac

SUPABASE_ACCESS_TOKEN="$SUPABASE_ACCESS_TOKEN" PROJECT_REF="$PROJECT_REF" SITE_URL="$SITE_URL" \
  EXTRA_SITE_URLS="$EXTRA_SITE_URLS" TURNSTILE_SECRET_KEY="$TURNSTILE_SECRET_KEY" node scripts/configure-auth.mjs
echo "Bot check is ON for $SITE_URL."
