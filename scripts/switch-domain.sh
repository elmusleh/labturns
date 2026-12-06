#!/usr/bin/env bash
# Moves PRODUCTION to the custom domain (default https://labturns.mawqiei.net):
# checks that the domain serves the app over HTTPS, then sets SITE_URL in Vercel
# and the Supabase Auth site URL + redirect allow-list. The old *.vercel.app
# address stays allowed so existing links keep working.
#
# Before running: the DNS records are in Cloudflare (docs/SELF_HOSTING.md
# "Custom domain & DNS checklist") and the hostname is added to the Turnstile widget, otherwise
# sign-in on the new domain fails. Redeploy afterwards.
#
# Usage: scripts/switch-domain.sh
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

if ! curl -sfo /dev/null "$SITE_URL"; then
  echo "$SITE_URL does not answer over HTTPS yet (DNS or certificate still pending)." >&2
  echo "Check with: npx vercel domains verify ${SITE_URL#https://}" >&2
  exit 1
fi
read -rp "Is ${SITE_URL#https://} added to the Turnstile widget hostnames in Cloudflare? [y/N] " OK
[ "$OK" = "y" ] || { echo "Add it first (Cloudflare → Turnstile → LabTurns → Hostnames)." >&2; exit 1; }

printf %s "$SITE_URL" | npx vercel env add SITE_URL production --force --no-sensitive >/dev/null
echo "Vercel SITE_URL = $SITE_URL"

SUPABASE_ACCESS_TOKEN="$SUPABASE_ACCESS_TOKEN" PROJECT_REF="$PROJECT_REF" SITE_URL="$SITE_URL" \
  EXTRA_SITE_URLS="$EXTRA_SITE_URLS" node scripts/configure-auth.mjs
echo "Done. Redeploy production so links and emails use $SITE_URL."
