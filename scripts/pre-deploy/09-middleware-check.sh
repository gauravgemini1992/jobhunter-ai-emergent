#!/usr/bin/env bash
# 09 — Middleware auth guard invariant.
set -euo pipefail

MW="/app/middleware.js"
[ -f "$MW" ] || { echo "❌ middleware.js missing"; exit 1; }

# Must import clerkMiddleware
grep -q "clerkMiddleware" "$MW" || { echo "❌ clerkMiddleware not imported in middleware.js"; exit 1; }
# Must call auth.protect() for protected routes
grep -q "auth.protect()" "$MW" || { echo "❌ auth.protect() call missing in middleware.js"; exit 1; }
# Must protect /dashboard, /resume, /ats, /interview at minimum
for route in "/dashboard" "/resume" "/ats" "/interview"; do
  if ! grep -q "'${route}'" "$MW"; then
    echo "❌ middleware.js does not protect $route"
    exit 1
  fi
done

echo "✅ middleware.js auth guard invariant holds."
exit 0
