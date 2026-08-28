#!/usr/bin/env bash
# 10 — Broken-import quick scan.
# Grep-based sanity check for common broken-import patterns.
# NOTE: This is fast but not exhaustive; Next.js build is authoritative.
set -uo pipefail

cd /app
FAIL=0

# Check for import lines with clearly bad paths
BAD=$(grep -rEn "from '(@/packages/[^']*|@/components/[^']*|@/services/[^']*|@/hooks/[^']*)'" \
      app packages services hooks 2>/dev/null | grep -v node_modules \
      | while IFS=':' read -r file line rest; do
          # Extract the imported path
          path=$(echo "$rest" | sed -E "s/.*from '([^']+)'.*/\1/")
          case "$path" in
            @/*) local_path="/app${path#@}" ;;
            *) continue ;;
          esac
          # Check if the file exists with one of the common extensions
          for ext in "" ".js" ".jsx" ".ts" ".tsx" "/index.js" "/index.jsx" "/index.ts" "/index.tsx"; do
            if [ -f "${local_path}${ext}" ] || [ -d "${local_path}" ]; then
              echo "OK"
              exit 0
            fi
          done
          echo "BAD: $file:$line — imports $path"
        done | grep -v "^OK$" || true)

if [ -n "$BAD" ]; then
  echo "❌ Broken imports discovered:"
  echo "$BAD"
  exit 1
fi

echo "✅ No obvious broken imports (fast-scan only; run Next.js build for authoritative check)."
exit 0
