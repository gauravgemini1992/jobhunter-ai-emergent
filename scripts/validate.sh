#!/usr/bin/env bash
# JobHunter AI — Automated Validation Suite
# Usage: BASE=https://your.host bash scripts/validate.sh
set -e
BASE=${BASE:-http://localhost:3000}
PASS=0; FAIL=0

check() {
  local name="$1"; local url="$2"; local method="${3:-GET}"; local expected="$4"; local body="$5"
  local args=(-sS -o /tmp/vout -w "%{http_code}")
  [[ "$method" != "GET" ]] && args+=(-X "$method")
  [[ -n "$body" ]] && args+=(-H "Content-Type: application/json" -d "$body")
  local code=$(curl "${args[@]}" "$BASE$url")
  if [[ "$code" == "$expected" ]]; then echo "  ✅ $name → $code"; PASS=$((PASS+1))
  else echo "  ❌ $name → got $code, expected $expected"; FAIL=$((FAIL+1))
    [[ -f /tmp/vout ]] && head -c 200 /tmp/vout && echo
  fi
}

echo "🔍 JobHunter AI Validation Suite — target: $BASE"
echo

echo "=== Public endpoints (expect 200) ==="
check "health" "/api/root" GET 200
check "health-alt" "/api/health" GET 200
check "pricing-public" "/api/pricing/plans" GET 200

echo
echo "=== Protected without auth (expect 401 — no data leaks) ==="
check "resume-list" "/api/resume/list" GET 401
check "resume-upload" "/api/resume/upload" POST 401
check "resume-optimize" "/api/resume/x/optimize" POST 401 '{}'
check "ats-analyze" "/api/ats/analyze" POST 401 '{}'
check "ats-list" "/api/ats/list" GET 401
check "ats-pdf" "/api/ats/x/pdf" GET 401
check "career-profile" "/api/career-profile" GET 401
check "dashboard-summary" "/api/dashboard/summary" GET 401
check "jobs-search" "/api/jobs/search" GET 401
check "jobs-save" "/api/jobs/save" POST 401 '{}'
check "applications-list" "/api/applications" GET 401
check "applications-create" "/api/applications" POST 401 '{}'
check "companies-summarize" "/api/companies/summarize" POST 401 '{}'
check "coach-chat" "/api/coach/chat" POST 401 '{}'
check "coach-convos" "/api/coach/conversations" GET 401
check "analytics-summary" "/api/analytics/summary" GET 401
check "reports-list" "/api/reports/list" GET 401
check "settings-get" "/api/settings/preferences" GET 401
check "subscription-status" "/api/subscription/status" GET 401
check "subscription-checkout" "/api/subscription/checkout" POST 401 '{}'

echo
echo "=== Admin without admin allowlist (expect 401 pre-auth) ==="
check "admin-pricing" "/api/admin/pricing" GET 401
check "admin-usage" "/api/admin/usage" GET 401

echo
echo "=== Public pages (expect 200) ==="
check "landing" "/" GET 200
check "pricing-page" "/pricing" GET 200
check "sign-in" "/sign-in" GET 200

echo
echo "========================================="
echo "Total: $((PASS+FAIL))  ✅ Passed: $PASS  ❌ Failed: $FAIL"
echo "========================================="
[[ $FAIL -eq 0 ]] || exit 1
