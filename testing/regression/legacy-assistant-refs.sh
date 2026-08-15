#!/usr/bin/env bash
# Regression guard: prevent legacy assistant references from silently returning.
# Add this to CI (or pre-deploy). Zero-cost, fast (<1s).
set -e
PATTERN="Career Copilot|Legacy Assistant|Old AI\\b"
HITS=$(grep -rEn "$PATTERN" /app/app /app/packages /app/services 2>/dev/null | grep -v node_modules | grep -v "\\.md:" | grep -v "\\.legacy\\.jsx\\.bak" || true)
if [ -n "$HITS" ]; then
  echo "❌ Legacy assistant references found (should all be Nova):"
  echo "$HITS"
  exit 1
fi
echo "✅ No legacy assistant references. Nova is the only assistant."
