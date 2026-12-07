#!/usr/bin/env bash
# Runs the full Playwright E2E suite against the local Supabase stack using throwaway
# local keys (no Turnstile secret, AUTH_EMAIL_HAS_CODE=true) so all tests pass locally
# just like in GitHub Actions CI.
set -euo pipefail

PORT="${E2E_LOCAL_PORT:-3320}"
eval "$(npx supabase status -o env 2>/dev/null)"

NEXT_PUBLIC_SUPABASE_URL="$API_URL" \
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$PUBLISHABLE_KEY" \
SUPABASE_SECRET_KEY="$SECRET_KEY" \
APP_SECRET="${APP_SECRET:-local-e2e-secret-0123456789abcdef0123456789abcdef}" \
CRON_SECRET="${CRON_SECRET:-local-e2e-cron-secret}" \
SITE_URL="http://127.0.0.1:${PORT}" \
AUTH_EMAIL_HAS_CODE="true" \
TURNSTILE_SECRET_KEY="" \
NEXT_PUBLIC_TURNSTILE_SITE_KEY="" \
OPERATOR_NAME="Demo Operator" \
OPERATOR_EMAIL="operator@example.org" \
OPERATOR_PHONE="+49 123 456789" \
npx next start -p "$PORT" >/tmp/labturns-e2e-local.log 2>&1 &
SRV_PID=$!
trap 'kill "$SRV_PID" 2>/dev/null || true' EXIT

for _ in $(seq 1 40); do
  curl -sf -o /dev/null "http://127.0.0.1:${PORT}/login" && break
  sleep 0.3
done

E2E_BASE_URL="http://127.0.0.1:${PORT}" npm run test:e2e
