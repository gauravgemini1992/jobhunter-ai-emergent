#!/usr/bin/env bash
# 01 — Environment variable presence check.
# Reads .env in /app and asserts every REQUIRED key is set (non-empty).
set -euo pipefail

ENV_FILE="/app/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "❌ $ENV_FILE not found"
  exit 1
fi

# Required for the app to run.
REQUIRED=(
  "MONGO_URL"
  "DB_NAME"
  "NEXT_PUBLIC_BASE_URL"
  "CLERK_SECRET_KEY"
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY"
  "NEXT_PUBLIC_CLERK_SIGN_IN_URL"
  "NEXT_PUBLIC_CLERK_SIGN_UP_URL"
  "EMERGENT_LLM_KEY"
  "EMERGENT_LLM_BASE_URL"
  "DEFAULT_AI_PROVIDER"
)

MISSING=()
for key in "${REQUIRED[@]}"; do
  val=$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- || true)
  # Strip surrounding quotes/whitespace
  val="${val%\"}"; val="${val#\"}"; val="$(echo "$val" | xargs || true)"
  if [ -z "${val:-}" ]; then
    MISSING+=("$key")
  fi
done

if [ ${#MISSING[@]} -gt 0 ]; then
  echo "❌ Missing/empty required environment variables:"
  for k in "${MISSING[@]}"; do echo "   - $k"; done
  exit 1
fi

# Warn on missing OPTIONAL but recommended keys (informational only)
RECOMMENDED=(
  "NEXT_PUBLIC_SENTRY_DSN"
  "NEXT_PUBLIC_GA_ID"
  "CRON_SECRET"
  "RESUME_ENCRYPTION_KEY"
  "VOICE_INTERVIEW_ENABLED"
)
for key in "${RECOMMENDED[@]}"; do
  val=$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- || true)
  val="${val%\"}"; val="${val#\"}"; val="$(echo "$val" | xargs || true)"
  if [ -z "${val:-}" ]; then
    echo "⚠️  Recommended env var not set: $key"
  fi
done

echo "✅ All required environment variables present."
exit 0
