#!/usr/bin/env bash
# 03 — Dead-routes scan.
# For every href in NAV_GROUPS and Spotlight items, verify the corresponding
# Next.js page.jsx exists under /app/app.
set -euo pipefail

NAV_FILE="/app/packages/config/navigation.js"
SPOTLIGHT_FILE="/app/packages/ui/copilot/Spotlight.jsx"

if [ ! -f "$NAV_FILE" ] || [ ! -f "$SPOTLIGHT_FILE" ]; then
  echo "❌ navigation config file(s) missing"
  exit 1
fi

# Extract hrefs — accepts href: '/path' or href:'/path'
HREFS=$(grep -oE "href:\s*['\"]/[a-z0-9/_-]*['\"]" "$NAV_FILE" "$SPOTLIGHT_FILE" \
         | sed -E "s/.*href:\s*['\"]([^'\"]+)['\"]/\1/" | sort -u)

MISSING=()
for href in $HREFS; do
  # Strip query string
  path="${href%%\?*}"
  # Skip external
  if [[ "$path" == http* ]]; then continue; fi
  # Root always exists
  if [ "$path" = "/" ]; then continue; fi

  # Look for a Next.js page anywhere under /app/app matching this path.
  # Try both (marketing) and (dashboard) route groups.
  FOUND=0
  for candidate in \
    "/app/app${path}/page.jsx" \
    "/app/app${path}/page.js" \
    "/app/app${path}/page.tsx" \
    "/app/app/(dashboard)${path}/page.jsx" \
    "/app/app/(dashboard)${path}/page.js" \
    "/app/app/(marketing)${path}/page.jsx" \
    "/app/app/(marketing)${path}/page.js"
  do
    if [ -f "$candidate" ]; then FOUND=1; break; fi
  done
  if [ $FOUND -eq 0 ]; then
    MISSING+=("$href")
  fi
done

if [ ${#MISSING[@]} -gt 0 ]; then
  echo "❌ Dead routes discovered (href points to missing page.jsx):"
  for m in "${MISSING[@]}"; do echo "   - $m"; done
  exit 1
fi

echo "✅ All NAV_GROUPS + Spotlight hrefs resolve to a real page."
exit 0
