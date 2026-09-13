#!/usr/bin/env bash
# 09 — Middleware auth guard invariant.
set -euo pipefail

MW="/app/middleware.js"
[ -f "$MW" ] || { echo "❌ middleware.js missing"; exit 1; }

# Must import clerkMiddleware
grep -q "clerkMiddleware" "$MW" || { echo "❌ clerkMiddleware not imported in middleware.js"; exit 1; }
# Must call auth.protect() for protected routes
grep -q "auth.protect()" "$MW" || { echo "❌ auth.protect() call missing in middleware.js"; exit 1; }
# Must protect /dashboard, /resume, /ats, /interview, /offers at minimum.
# /offers added after a real gap was found during the v3.1.8 Offer
# Intelligence UI build: the route existed in packages/config/navigation.js
# and had a real page.jsx, but was never added to middleware.js's
# isProtectedRoute matcher, so an unauthenticated request could reach the
# page shell. This line guards against that specific regression recurring.
for route in "/dashboard" "/resume" "/ats" "/interview" "/offers"; do
  if ! grep -q "'${route}'" "$MW"; then
    echo "❌ middleware.js does not protect $route"
    exit 1
  fi
done

echo "✅ middleware.js auth guard invariant holds."
exit 0
