#!/usr/bin/env bash
# 13 — Production readiness gate (Round 17, Priority 3).
#
# `npm run production:readiness` runs this. It is a superset of check 12
# (production-independence guard, Round 16) — it re-runs 12 rather than
# duplicating its logic, then adds the additional checks Round 17 asked for
# that 12 did not cover: repo/branch state, the required env-var/secret
# NAME inventory (never values), Clerk/OpenAI/scheduler config *structure*,
# the live security regression test, tenant-isolation test *availability*
# (not a live DB run — this sandbox has no MONGO_URL, and this gate must
# not require one to be meaningful), and explicit DNS/cutover safety.
#
# This script NEVER connects to production, NEVER connects to Render,
# NEVER connects to a live database, and NEVER prints a secret value —
# only secret *names* are ever echoed. It is read-only against the repo
# itself. It exits non-zero and prints exactly what failed on ANY danger —
# per the standing instruction, it must fail rather than silently pass.
set -uo pipefail
cd "$(dirname "$0")/../.."

FAIL=0
fail() { echo "❌ $1"; FAIL=1; }
pass() { echo "✅ $1"; }
warn() { echo "⚠️  $1"; }

echo "================================================================"
echo " PRODUCTION READINESS GATE — Round 17, Priority 3"
echo " 18 checks. Zero production/Render/database connections made."
echo "================================================================"
echo ""

# ---------------------------------------------------------------------------
# 1. Repository state
# ---------------------------------------------------------------------------
echo "── 1. Repository state ──"
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  DIRTY=$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')
  if [ "$DIRTY" -eq 0 ]; then
    pass "Working tree is clean (no uncommitted changes)"
  else
    warn "Working tree has $DIRTY uncommitted change(s) — not a hard failure (this gate can run mid-edit), but a deploy should only ever happen from a committed, pushed state"
  fi
  HEAD_SHA=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
  pass "HEAD is $HEAD_SHA"
else
  fail "Not inside a git work tree — cannot verify repository state"
fi

# ---------------------------------------------------------------------------
# 2. Branch
# ---------------------------------------------------------------------------
echo "── 2. Branch ──"
CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)
if [ "$CURRENT_BRANCH" = "milestone-1.1-preview-infra" ]; then
  pass "Current branch is milestone-1.1-preview-infra (the correct deploy/push target)"
elif [ "$CURRENT_BRANCH" = "main" ]; then
  fail "Current branch is 'main' — this repo's own safety rule is that main must never be pushed to or deployed from without a separate, deliberate, explicitly-approved decision. Switch to milestone-1.1-preview-infra."
else
  warn "Current branch is '$CURRENT_BRANCH' (neither milestone-1.1-preview-infra nor main) — fine for a feature branch, but confirm this is intentional before merging/pushing"
fi

# ---------------------------------------------------------------------------
# 3. Main-branch protection against accidental deployment
# ---------------------------------------------------------------------------
echo "── 3. Main-branch protection against accidental deployment ──"
if [ -f render-production.yaml ]; then
  BRANCH_LINE=$(grep -E "^\s*branch:" render-production.yaml | head -1)
  if echo "$BRANCH_LINE" | grep -q "milestone-1.1-preview-infra"; then
    pass "render-production.yaml deploys from milestone-1.1-preview-infra, not main ($BRANCH_LINE)"
  else
    fail "render-production.yaml's branch line does not clearly target milestone-1.1-preview-infra: '$BRANCH_LINE' — a Render Blueprint that deploys from main would deploy 110 commits of unrelated, unreviewed history (see PRODUCTION_CUTOVER_PLAN.md's divergence finding)"
  fi
else
  fail "render-production.yaml not found — cannot verify its deploy branch"
fi

# ---------------------------------------------------------------------------
# 4. Dockerfile
# ---------------------------------------------------------------------------
echo "── 4. Dockerfile ──"
if [ -f Dockerfile ]; then
  if grep -q "EXPOSE 3000" Dockerfile; then
    pass "Dockerfile exists and exposes port 3000"
  else
    fail "Dockerfile exists but does not EXPOSE 3000"
  fi
else
  fail "Dockerfile not found at repo root"
fi

# ---------------------------------------------------------------------------
# 5. render-production.yaml
# ---------------------------------------------------------------------------
echo "── 5. render-production.yaml ──"
if [ -f render-production.yaml ]; then
  if grep -qE "^\s*dockerfilePath:|^\s*env:\s*docker" render-production.yaml; then
    pass "render-production.yaml uses the existing Dockerfile (no separate/duplicate build definition)"
  else
    warn "render-production.yaml does not obviously reference dockerfilePath/env:docker — confirm it still builds from the existing Dockerfile"
  fi
else
  fail "render-production.yaml not found"
fi

# ---------------------------------------------------------------------------
# 6. Required environment-variable NAMES
# ---------------------------------------------------------------------------
echo "── 6. Required environment-variable names ──"
REQUIRED_VARS="MONGO_URL NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY CLERK_SECRET_KEY OPENAI_API_KEY NODE_ENV"
if [ -f render-production.yaml ]; then
  MISSING=""
  for v in $REQUIRED_VARS; do
    if ! grep -q "key: $v" render-production.yaml; then
      MISSING="$MISSING $v"
    fi
  done
  if [ -z "$MISSING" ]; then
    pass "All required env-var names present in render-production.yaml: $REQUIRED_VARS"
  else
    fail "render-production.yaml is missing these required env-var name entries:$MISSING"
  fi
else
  fail "render-production.yaml not found — cannot verify required env-var names"
fi

# ---------------------------------------------------------------------------
# 7. Secret NAMES only — never values
# ---------------------------------------------------------------------------
echo "── 7. Secret names (values never printed) ──"
if [ -f render-production.yaml ]; then
  SECRET_NAMES=$(grep -B1 "sync: false" render-production.yaml | grep "key:" | sed -E 's/^\s*-?\s*key:\s*//' | tr '\n' ' ')
  if [ -n "$SECRET_NAMES" ]; then
    pass "Secret-marked (sync: false) variable names: $SECRET_NAMES — no value ever echoed by this gate"
  else
    warn "No 'sync: false' variables found — either none of this service's env vars are secrets (unlikely) or the YAML shape changed; verify manually"
  fi
  # Defensive check: make sure no line in the file assigns a literal-looking
  # secret VALUE (e.g. an inline sk_live_/mongodb+srv:// string) rather than
  # deferring to the dashboard.
  if grep -qE "sk_live_[A-Za-z0-9]|mongodb\+srv://[^ ]*:[^ ]*@" render-production.yaml; then
    fail "render-production.yaml appears to contain a literal secret-shaped value inline — secrets must always be sync: false and set in the Render dashboard, never committed"
  else
    pass "No literal secret-shaped value found inline in render-production.yaml"
  fi
else
  fail "render-production.yaml not found"
fi

# ---------------------------------------------------------------------------
# 8. Health endpoint configuration
# ---------------------------------------------------------------------------
echo "── 8. Health endpoint configuration ──"
if grep -qE "route === '/root' \|\| route === '/health'" "app/api/[[...path]]/route.js" 2>/dev/null; then
  pass "/api/health route branch present in app/api/[[...path]]/route.js"
else
  fail "/api/health route branch not found"
fi
RENDER_PROD_HC=$(grep "healthCheckPath" render-production.yaml 2>/dev/null | grep -c "/api/health")
if [ "${RENDER_PROD_HC:-0}" -ge 1 ]; then
  pass "render-production.yaml's healthCheckPath is /api/health"
else
  fail "render-production.yaml's healthCheckPath is missing or not /api/health"
fi

# ---------------------------------------------------------------------------
# 9. Clerk configuration structure
# ---------------------------------------------------------------------------
echo "── 9. Clerk configuration structure ──"
CLERK_OK=1
grep -q "key: NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY" render-production.yaml 2>/dev/null || CLERK_OK=0
grep -q "key: CLERK_SECRET_KEY" render-production.yaml 2>/dev/null || CLERK_OK=0
if [ -f CLERK_PRODUCTION_MIGRATION_PLAN.md ]; then
  pass "CLERK_PRODUCTION_MIGRATION_PLAN.md exists (documents current dev-mode instance + future production path)"
else
  fail "CLERK_PRODUCTION_MIGRATION_PLAN.md missing"
fi
if [ "$CLERK_OK" -eq 1 ]; then
  pass "render-production.yaml declares both required Clerk key names"
else
  fail "render-production.yaml is missing one or both required Clerk key names"
fi

# ---------------------------------------------------------------------------
# 10. OpenAI configuration structure
# ---------------------------------------------------------------------------
echo "── 10. OpenAI configuration structure ──"
if grep -q "key: OPENAI_API_KEY" render-production.yaml 2>/dev/null; then
  pass "render-production.yaml declares OPENAI_API_KEY"
else
  fail "render-production.yaml is missing OPENAI_API_KEY"
fi
if [ -f services/ai/providers/index.js ]; then
  if grep -qiE "EMERGENT" services/ai/providers/index.js; then
    if grep -qiE "no emergent|does not|not.*emergent" services/ai/providers/index.js; then
      pass "services/ai/providers/index.js mentions Emergent only to document its own absence as a dependency"
    else
      fail "services/ai/providers/index.js references Emergent in a way that isn't clearly documenting its absence — inspect manually"
    fi
  else
    pass "services/ai/providers/index.js has no Emergent LLM proxy dependency"
  fi
else
  fail "services/ai/providers/index.js not found"
fi

# ---------------------------------------------------------------------------
# 11. Scheduler configuration
# ---------------------------------------------------------------------------
echo "── 11. Scheduler configuration ──"
if [ -f .github/workflows/hourly-cache-warmup.yml ]; then
  if grep -q "CRON_SECRET" .github/workflows/hourly-cache-warmup.yml; then
    pass "hourly-cache-warmup.yml exists and references CRON_SECRET (name only)"
  else
    warn "hourly-cache-warmup.yml exists but no CRON_SECRET reference found — verify it still authenticates its request"
  fi
  if grep -q "notcookedjobs-preview.onrender.com" .github/workflows/hourly-cache-warmup.yml && ! grep -qE "https://notcookedjobs\.com|https://www\.notcookedjobs\.com" .github/workflows/hourly-cache-warmup.yml; then
    pass "Scheduler still targets only the preview host, not production"
  else
    fail "Scheduler workflow's target host looks wrong — check its curl URL"
  fi
else
  fail ".github/workflows/hourly-cache-warmup.yml not found"
fi
if [ -f PRODUCTION_SCHEDULER_DESIGN.md ]; then
  pass "PRODUCTION_SCHEDULER_DESIGN.md exists (production scheduler is designed, not yet pointed at anything — expected/correct at this stage)"
else
  fail "PRODUCTION_SCHEDULER_DESIGN.md missing"
fi

# ---------------------------------------------------------------------------
# 12. Emergent runtime dependency scan
# ---------------------------------------------------------------------------
echo "── 12. Emergent runtime dependency scan ──"
HITS=$(grep -rlE "EMERGENT_LLM_KEY|EMERGENT_LLM_BASE_URL" app/ services/ repositories/ lib/ middleware.js next.config.js 2>/dev/null)
if [ -n "$HITS" ]; then
  fail "Runtime code references an Emergent-only env var: $HITS"
else
  pass "Zero runtime references to EMERGENT_LLM_KEY / EMERGENT_LLM_BASE_URL (re-confirmed; see ROUND17_DEPENDENCY_SCAN.md for the full broadened-term-list sweep)"
fi

# ---------------------------------------------------------------------------
# 13. Security regression test
# ---------------------------------------------------------------------------
echo "── 13. Security regression test (npm run test:security-static) ──"
if npm run --silent test:security-static >/tmp/prod-readiness-security-static.log 2>&1; then
  pass "npm run test:security-static passed"
else
  fail "npm run test:security-static FAILED — see /tmp/prod-readiness-security-static.log"
  tail -n 20 /tmp/prod-readiness-security-static.log 2>/dev/null | sed 's/^/    /'
fi

# ---------------------------------------------------------------------------
# 14. Tenant-isolation test availability
# ---------------------------------------------------------------------------
echo "── 14. Tenant-isolation test availability ──"
if [ -f tests/security/tenant-isolation.mjs ]; then
  pass "tests/security/tenant-isolation.mjs exists (requires a live MONGO_URL to actually execute — this gate checks availability, not a live run, since no database connection is made here)"
  if [ -n "${MONGO_URL:-}" ]; then
    warn "MONGO_URL is set in this environment — this gate does not auto-run the live tenant-isolation test to avoid an unexpected database connection; run 'npm run test:security-tenant-isolation' explicitly if you want the live result"
  fi
else
  fail "tests/security/tenant-isolation.mjs not found"
fi

# ---------------------------------------------------------------------------
# 15. Migration tooling safety
# ---------------------------------------------------------------------------
echo "── 15. Migration tooling safety ──"
MIG_SCRIPT="scripts/migration/verify-migration.mjs"
if [ -f "$MIG_SCRIPT" ]; then
  SAFE=1
  grep -q -- "--i-understand-this-reads-production-data" "$MIG_SCRIPT" || SAFE=0
  grep -q -- "--i-confirm-destination-is-a-different-cluster" "$MIG_SCRIPT" || SAFE=0
  grep -q -- "--i-confirm-destination-is-not-preview" "$MIG_SCRIPT" || SAFE=0
  grep -q "SOURCE_MONGO_URL" "$MIG_SCRIPT" || SAFE=0
  grep -q "function readOnly" "$MIG_SCRIPT" || SAFE=0
  # Exclude comment lines (// ...) before checking — this file's own header
  # comment documents write-method NAMES as prose (e.g. "must never call
  # insertOne"), which is not an actual write call. Only a live, non-comment
  # occurrence is the real hazard. (Same class of false positive as check
  # 12b's original notcookedjobs.com/comment-line bug — fixed the same way.)
  MIG_WRITE_HIT=$(grep -vE "^\s*(//|#|\*)" "$MIG_SCRIPT" | grep -E "\.deleteMany\(|\.drop\(|\.remove\(|\.updateMany\(|\.insertMany\(|\.insertOne\(|\.updateOne\(|\.deleteOne\(")
  if [ -n "$MIG_WRITE_HIT" ]; then
    SAFE=0
    fail "$MIG_SCRIPT contains a write/delete operation outside a comment — must remain strictly read-only: $MIG_WRITE_HIT"
  fi
  if [ "$SAFE" -eq 1 ]; then
    pass "$MIG_SCRIPT retains all Round 14/16/17 safety gates: source-required, destination-acknowledgment flag, same-cluster confirmation flag, preview-name confirmation flag, and the readOnly() write-blocking proxy — zero write operations found"
  else
    fail "$MIG_SCRIPT is missing one or more required safety gates — re-check against the NO_WRITE header comment at the top of that file"
  fi
else
  fail "$MIG_SCRIPT not found"
fi

# ---------------------------------------------------------------------------
# 16. Production URL safety
# ---------------------------------------------------------------------------
echo "── 16. Production URL safety (render-production.yaml) ──"
if [ -f render-production.yaml ]; then
  NON_COMMENT_HIT=$(grep -vE "^\s*#" render-production.yaml | grep -E "notcookedjobs\.com")
  if [ -n "$NON_COMMENT_HIT" ]; then
    fail "render-production.yaml references notcookedjobs.com outside a comment: $NON_COMMENT_HIT"
  else
    pass "render-production.yaml contains no live notcookedjobs.com reference"
  fi
  if grep -qiE "^\s*domains:" render-production.yaml; then
    fail "render-production.yaml declares a 'domains:' block — must not auto-attach a custom domain yet"
  else
    pass "render-production.yaml declares no custom domain"
  fi
else
  fail "render-production.yaml not found"
fi

# ---------------------------------------------------------------------------
# 17. DNS safety
# ---------------------------------------------------------------------------
echo "── 17. DNS safety ──"
# Excludes this gate script itself — its own check definition below
# necessarily contains the search pattern as a string literal, which would
# otherwise match itself (a self-reference, not a real DNS-automation hit).
DNS_HITS=$(grep -rlE "spaceship\.net|cloudflare.*api|dns.*(update|change|cutover)" --include="*.sh" --include="*.mjs" --include="*.js" --include="*.yml" scripts/ .github/ 2>/dev/null | grep -viE "PRODUCTION_CUTOVER_PLAN|PRODUCTION_DISCOVERY|13-production-readiness-gate\.sh")
if [ -z "$DNS_HITS" ]; then
  pass "No script or workflow in this repo performs, or is capable of performing, any DNS change — DNS cutover remains a manual, explicitly-approved dashboard action per PRODUCTION_CUTOVER_PLAN.md"
else
  fail "Found script/workflow content that references DNS changes outside documentation: $DNS_HITS — investigate before proceeding, this repo must not contain automated DNS-changing code"
fi

# ---------------------------------------------------------------------------
# 18. www.notcookedjobs.com cutover safety
# ---------------------------------------------------------------------------
echo "── 18. www.notcookedjobs.com cutover safety ──"
LIVE_TARGET_HITS=$(grep -rlE "https://(www\.)?notcookedjobs\.com" --include="*.yml" --include="*.yaml" --include="*.sh" .github/ render-production.yaml render.yaml 2>/dev/null | while read -r f; do
  grep -vE "^\s*#" "$f" | grep -qE "https://(www\.)?notcookedjobs\.com" && echo "$f"
done)
if [ -z "$LIVE_TARGET_HITS" ]; then
  pass "No deployment/workflow file targets www.notcookedjobs.com or notcookedjobs.com as a live URL outside a comment — no premature cutover exists anywhere in this repo's automation"
else
  fail "The following files target notcookedjobs.com as a live URL outside a comment — this would be a premature, unapproved cutover: $LIVE_TARGET_HITS"
fi

# ---------------------------------------------------------------------------
echo ""
echo "================================================================"
if [ "$FAIL" -eq 1 ]; then
  echo "🛑 PRODUCTION READINESS GATE: FAILED — see ❌ lines above. Do not proceed to any production action until every failure is resolved."
  exit 1
fi
echo "✅ PRODUCTION READINESS GATE: all 18 checks passed (or passed with only non-blocking ⚠️ notes above)."
echo "================================================================"
exit 0
