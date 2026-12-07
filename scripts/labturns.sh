#!/usr/bin/env bash
# LabTurns operator CLI wrapper — run common status, alert, admin, and deploy tasks
# without memorizing flags or env files.
#
# Install globally (optional):
#   ln -sf "$(pwd)/scripts/labturns.sh" ~/.local/bin/labturns
#
# Set LABTURNS_PROD_URL in .env.supabase-prod (gitignored) so production commands
# know your live domain without hardcoding it in the repository.

set -euo pipefail

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
ROOT_DIR="$(cd "$(dirname "$SCRIPT_PATH")/.." && pwd)"
PROD_ENV="$ROOT_DIR/.env.supabase-prod"
LOCAL_ENV="$ROOT_DIR/.env.local"

usage() {
  cat <<'EOF'
LabTurns CLI — quick operator commands

Usage:
  labturns status [--local] [--json] [--db] [--url <url>]
      Show email quota (today + 7d), Turnstile health, config, and lab/booking counts.
      Defaults to production (.env.supabase-prod); pass --local for .env.local.

  labturns test-alert [--local] [--url <url>]
      Send a test push notification through ALERT_WEBHOOK_URL (e.g. ntfy.sh).

  labturns cron [--local] [--url <url>]
      Manually trigger /api/cron/daily (reminders, capacity warnings, health check).

  labturns admin-add <email> [--local]
      Promote an email address to platform admin.

  labturns deploy
      Run lint, typecheck, unit tests, and deploy to Vercel production.

  labturns help
      Show this help message.

Tip: Set LABTURNS_PROD_URL=https://your-domain.example in .env.supabase-prod
     so production commands don't need --url.
EOF
}

read_env_var() {
  local file="$1" key="$2"
  [[ -f "$file" ]] || return 0
  awk -F= -v k="$key" '$1 == k { sub(/^[^=]*=/, ""); gsub(/^["'\'']|["'\'']$/, ""); print; exit }' "$file"
}

resolve_env_and_url() {
  local is_local="$1" custom_url="$2"
  if [[ "$is_local" == "1" ]]; then
    ENV_FILE="$LOCAL_ENV"
    TARGET_URL="${custom_url:-$(read_env_var "$LOCAL_ENV" "NEXT_PUBLIC_SITE_URL")}"
    TARGET_URL="${TARGET_URL:-http://localhost:3000}"
  else
    ENV_FILE="$PROD_ENV"
    if [[ ! -f "$ENV_FILE" ]]; then
      echo "Error: $PROD_ENV not found. Create it or pass --local." >&2
      exit 1
    fi
    TARGET_URL="${custom_url:-${LABTURNS_PROD_URL:-$(read_env_var "$PROD_ENV" "LABTURNS_PROD_URL")}}"
    if [[ -z "$TARGET_URL" ]]; then
      TARGET_URL="$(read_env_var "$PROD_ENV" "NEXT_PUBLIC_SITE_URL")"
    fi
  fi
}

cmd="${1:-help}"
shift || true

case "$cmd" in
  help|-h|--help)
    usage
    ;;

  status)
    is_local=0
    custom_url=""
    extra_args=()
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --local) is_local=1; shift ;;
        --url) custom_url="${2:-}"; shift 2 ;;
        *) extra_args+=("$1"); shift ;;
      esac
    done
    resolve_env_and_url "$is_local" "$custom_url"
    url_args=()
    if [[ -n "$TARGET_URL" ]]; then
      url_args=(--url "$TARGET_URL")
    fi
    node --env-file="$ENV_FILE" "$ROOT_DIR/scripts/status.mjs" "${url_args[@]}" "${extra_args[@]}"
    ;;

  test-alert)
    is_local=0
    custom_url=""
    extra_args=()
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --local) is_local=1; shift ;;
        --url) custom_url="${2:-}"; shift 2 ;;
        *) extra_args+=("$1"); shift ;;
      esac
    done
    resolve_env_and_url "$is_local" "$custom_url"
    if [[ -z "$TARGET_URL" ]]; then
      echo "Error: Set LABTURNS_PROD_URL in .env.supabase-prod or pass --url <url>." >&2
      exit 1
    fi
    node --env-file="$ENV_FILE" "$ROOT_DIR/scripts/status.mjs" --url "$TARGET_URL" --test-alert "${extra_args[@]}"
    ;;

  cron)
    is_local=0
    custom_url=""
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --local) is_local=1; shift ;;
        --url) custom_url="${2:-}"; shift 2 ;;
        *) echo "Unknown option: $1" >&2; exit 1 ;;
      esac
    done
    resolve_env_and_url "$is_local" "$custom_url"
    if [[ -z "$TARGET_URL" ]]; then
      echo "Error: Set LABTURNS_PROD_URL in .env.supabase-prod or pass --url <url>." >&2
      exit 1
    fi
    secret="$(read_env_var "$ENV_FILE" "CRON_SECRET")"
    if [[ -z "$secret" ]]; then
      echo "Error: CRON_SECRET not found in $ENV_FILE." >&2
      exit 1
    fi
    curl -fsS -H "Authorization: Bearer $secret" "${TARGET_URL%/}/api/cron/daily" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(JSON.stringify(d, null, 2));'
    ;;

  admin-add)
    is_local=0
    email=""
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --local) is_local=1; shift ;;
        *) email="$1"; shift ;;
      esac
    done
    if [[ -z "$email" ]]; then
      echo "Usage: labturns admin-add <email> [--local]" >&2
      exit 1
    fi
    ENV_FILE="$PROD_ENV"
    [[ "$is_local" == "1" ]] && ENV_FILE="$LOCAL_ENV"
    node --env-file="$ENV_FILE" "$ROOT_DIR/scripts/add-admin.mjs" "$email"
    ;;

  deploy)
    cd "$ROOT_DIR"
    npm run lint
    npm run typecheck
    npm run test:unit
    vercel --prod --yes
    ;;

  *)
    echo "Unknown command: $cmd" >&2
    echo ""
    usage >&2
    exit 1
    ;;
esac
