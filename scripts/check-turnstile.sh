#!/usr/bin/env bash
# Checks that production sign-in accepts Cloudflare tokens: sends a fake token to
# Supabase (no email is sent). "OK" = the stored secret is right.
# Usage: scripts/check-turnstile.sh   (reads .env.supabase-prod)
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env.supabase-prod; set +a
ANSWER="$(curl -s -X POST "$NEXT_PUBLIC_SUPABASE_URL/auth/v1/otp" -H "apikey: $NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"email":"health-check@example.invalid","create_user":false,"gotrue_meta_security":{"captcha_token":"health-check"}}')"
case "$ANSWER" in
  *invalid-input-secret*) echo "BROKEN: Supabase has a wrong Turnstile secret. Run scripts/enable-turnstile.sh."; exit 1 ;;
  *invalid-input-response*) echo "OK: the human check is set up correctly." ;;
  *captcha*) echo "UNCLEAR: $ANSWER"; exit 1 ;;
  *) echo "WARNING: Supabase does not ask for the human check (answer: $ANSWER)."; exit 1 ;;
esac
