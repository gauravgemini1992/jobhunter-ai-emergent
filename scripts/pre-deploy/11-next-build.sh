#!/usr/bin/env bash
# 11 — Next.js production build.
# This is the AUTHORITATIVE compile + type + lint check.
# Slow (2-5 min) — skip with --skip-build for fast dev cycles.
set -euo pipefail

cd /app

echo "🔨 Running 'yarn build' (this covers TypeScript, ESLint, dead imports, unused symbols)…"
echo "    This can take 2-5 minutes."

yarn build 2>&1 | tee /tmp/next-build.log
RC=${PIPESTATUS[0]}

if [ $RC -ne 0 ]; then
  echo "❌ Next.js build failed. See /tmp/next-build.log"
  tail -50 /tmp/next-build.log
  exit 1
fi

# Extra grep for any warnings that should be errors
if grep -qE "(Error:|Failed to compile|Module not found)" /tmp/next-build.log; then
  echo "❌ Errors detected in build output despite exit 0 — investigate:"
  grep -E "(Error:|Failed to compile|Module not found)" /tmp/next-build.log | head -20
  exit 1
fi

echo "✅ Next.js build succeeded."
exit 0
