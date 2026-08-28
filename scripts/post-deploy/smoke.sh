#!/usr/bin/env bash
# =============================================================================
# NotCookedJobs — Post-Deployment Smoke Test
# =============================================================================
# Usage:
#   bash /app/scripts/post-deploy/smoke.sh https://notcookedjobs.com
#   bash /app/scripts/post-deploy/smoke.sh https://preview.example.com
#
# Verifies that a live deployment is healthy WITHOUT requiring authentication.
# Every check hits an unauthenticated endpoint and asserts the correct behavior.
# =============================================================================
set -uo pipefail

BASE="${1:-${NEXT_PUBLIC_BASE_URL:-http://localhost:3000}}"
BASE="${BASE%/}"  # strip trailing slash

RESULTS=()
PASS=0
FAIL=0

check() {
  local name="$1"
  local url="$2"
  local expect="$3"          # regex of acceptable HTTP status
  local extra_check="${4:-}"  # optional 'grep' pattern the body must contain

  local http body_file
  body_file=$(mktemp)
  # -L follows redirects (Clerk dev-mode issues a handshake redirect).
  # We record the FINAL status after following.
  http=$(curl -sSL -o "$body_file" -w "%{http_code}" \
         -H "Accept: text/html, */*" -H "User-Agent: NCJ-smoke/1.0" \
         --max-time 20 --max-redirs 20 --cookie-jar /tmp/ncj_smoke_cookies "$url" || echo "000")

  local body_ok=1
  if [ -n "$extra_check" ]; then
    grep -qE "$extra_check" "$body_file" || body_ok=0
  fi

  local status_ok=0
  [[ "$http" =~ ^${expect}$ ]] && status_ok=1

  if [ $status_ok -eq 1 ] && [ $body_ok -eq 1 ]; then
    RESULTS+=("✅ PASS  $name  ($http)")
    PASS=$((PASS+1))
  else
    RESULTS+=("❌ FAIL  $name  (http=$http  body_ok=$body_ok  expected_status=$expect  expected_body=/$extra_check/)")
    FAIL=$((FAIL+1))
    echo "---- Response body head ----"
    head -c 400 "$body_file"
    echo
    echo "----------------------------"
  fi
  rm -f "$body_file"
}

echo ""
echo "╔═══════════════════════════════════════════════════════════════╗"
echo "║  Post-Deployment Smoke Test                                 ║"
echo "║  Target: $BASE"
echo "║  Time:   $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "╚═══════════════════════════════════════════════════════════════╝"

# ----- Public surfaces (must be reachable without auth) -----
check "Homepage renders"          "$BASE/"                     "200"       "<html"
check "Pricing renders"           "$BASE/pricing"              "200"       "<html"
check "API health endpoint"       "$BASE/api/health"           "200"       "(ok|healthy|true)"
check "API root (public)"         "$BASE/api/root"             "(200|401)"  ""

# ----- Protected routes (must redirect to Clerk sign-in; -L follows so final = 200 sign-in page) -----
check "Dashboard → sign-in"        "$BASE/dashboard"            "200" "(clerk|Sign in|sign_in|SignIn)"
check "Resume → sign-in"           "$BASE/resume"               "200" "(clerk|Sign in|sign_in|SignIn)"
check "ATS → sign-in"              "$BASE/ats"                  "200" "(clerk|Sign in|sign_in|SignIn)"
check "Interview → sign-in"        "$BASE/interview"            "200" "(clerk|Sign in|sign_in|SignIn)"
check "Reports → sign-in"          "$BASE/reports"              "200" "(clerk|Sign in|sign_in|SignIn)"

# ----- Auth-guarded API endpoints (must return 401 without auth) -----
check "/api/nova/briefing 401"        "$BASE/api/nova/briefing"       "(401|307)" ""
check "/api/nova/recommendations 401" "$BASE/api/nova/recommendations" "(401|307)" ""
check "/api/applications 401"         "$BASE/api/applications"        "(401|307)" ""
check "/api/resume/current 401"       "$BASE/api/resume/current"      "(401|307)" ""
check "/api/interview/start 401|405"  "$BASE/api/interview/start"     "(401|405|307)" ""

# ----- Sign-in page (Clerk) -----
check "/sign-in renders Clerk"  "$BASE/sign-in"                 "200" "(clerk|Sign in|SignIn)"

# ----- Nova auth boundary sanity: NO orb on marketing pages -----
# We invert: fetch homepage, assert data-nova-tour="nova-orb" is NOT present.
NOVA_HOMEPAGE_BODY=$(curl -sSL --max-time 20 -H "Accept: text/html" "$BASE/" || true)
if echo "$NOVA_HOMEPAGE_BODY" | grep -q 'data-nova-tour="nova-orb"'; then
  RESULTS+=("❌ FAIL  Nova orb LEAKED onto homepage (auth-boundary breach)")
  FAIL=$((FAIL+1))
else
  RESULTS+=("✅ PASS  Nova orb absent from homepage")
  PASS=$((PASS+1))
fi

echo ""
echo "╔═══════════════════════════════════════════════════════════════╗"
echo "║  Smoke Test Summary                                         ║"
echo "╠═══════════════════════════════════════════════════════════════╣"
for line in "${RESULTS[@]}"; do echo "║  $line"; done
echo "╠═══════════════════════════════════════════════════════════════╣"
echo "║  PASS: $PASS   FAIL: $FAIL"
echo "╚═══════════════════════════════════════════════════════════════╝"

if [ $FAIL -gt 0 ]; then
  echo ""
  echo "🛑  Deployment smoke test FAILED. Consider rolling back."
  echo "    See /app/ops/rollback-checklist.md"
  exit 1
fi

echo ""
echo "✅  Deployment smoke test PASSED."
exit 0
