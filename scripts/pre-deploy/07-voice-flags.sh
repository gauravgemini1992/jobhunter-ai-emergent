#!/usr/bin/env bash
# 07 — Voice feature flags safe defaults.
set -euo pipefail

ENV_FILE="/app/.env"

read_env() {
  local key="$1"
  local val
  val=$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- || true)
  val="${val%\"}"; val="${val#\"}"; val="$(echo "$val" | xargs || true)"
  echo "$val"
}

VOICE_ENABLED=$(read_env VOICE_INTERVIEW_ENABLED)
VOICE_PROVIDER=$(read_env VOICE_PROVIDER)
MAX_PER_DAY=$(read_env VOICE_INTERVIEW_MAX_PER_DAY)
MAX_SESSION=$(read_env VOICE_INTERVIEW_MAX_SESSION_SECONDS)

# Any config value can be empty (feature-flag off is a safe default), but
# if VOICE_INTERVIEW_ENABLED=true, all other values must be set.
if [ "$VOICE_ENABLED" = "true" ] || [ "$VOICE_ENABLED" = "1" ]; then
  MISSING=()
  [ -z "$VOICE_PROVIDER"  ] && MISSING+=("VOICE_PROVIDER")
  [ -z "$MAX_PER_DAY"     ] && MISSING+=("VOICE_INTERVIEW_MAX_PER_DAY")
  [ -z "$MAX_SESSION"     ] && MISSING+=("VOICE_INTERVIEW_MAX_SESSION_SECONDS")
  if [ ${#MISSING[@]} -gt 0 ]; then
    echo "❌ Voice enabled but missing:"
    for k in "${MISSING[@]}"; do echo "   - $k"; done
    exit 1
  fi
fi

echo "✅ Voice feature flags OK (enabled=${VOICE_ENABLED:-<unset>})"
exit 0
