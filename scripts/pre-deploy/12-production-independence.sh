#!/usr/bin/env bash
# 12 — Production-independence guard (Round 16).
#
# A grep/file-existence based safety net, distinct from checks 01-11 (which
# gate app-level correctness). This one specifically guards the Emergent
# exit's own safety invariants — the things a future round could break by
# accident while iterating quickly (e.g. accidentally wiring a premature
# domain reference, or quietly weakening the migration script's safety
# flag). Every failure below prints exactly what was found and why it
# matters — this must never fail silently.
set -uo pipefail
cd "$(dirname "$0")/../.."

FAIL=0
fail() { echo "❌ $1"; FAIL=1; }
pass() { echo "✅ $1"; }

echo "── 12a. No runtime code reads Emergent-specific env vars ──"
HITS=$(grep -rlE "EMERGENT_LLM_KEY|EMERGENT_LLM_BASE_URL" app/ services/ repositories/ lib/ middleware.js next.config.js 2>/dev/null)
if [ -n "$HITS" ]; then
  fail "Runtime code references an Emergent-only env var: $HITS"
else
  pass "Zero runtime references to EMERGENT_LLM_KEY / EMERGENT_LLM_BASE_URL"
fi

echo "── 12b. render-production.yaml does not hardcode the production domain or attach it as a custom domain ──"
if [ -f render-production.yaml ]; then
  # Exclude comment lines (leading '#' after trimming whitespace) —
  # explanatory prose about why NOT to set the domain is expected and
  # fine; only a live, non-comment reference (e.g. inside a `value:` or
  # `domains:` entry) is the real hazard this check exists to catch.
  NON_COMMENT_HIT=$(grep -vE "^\s*#" render-production.yaml | grep -E "notcookedjobs\.com")
  if [ -n "$NON_COMMENT_HIT" ]; then
    fail "render-production.yaml references notcookedjobs.com outside a comment — the validation service must use a temporary Render-issued hostname until an explicit, later cutover step: $NON_COMMENT_HIT"
  else
    pass "render-production.yaml contains no notcookedjobs.com reference"
  fi
  if grep -qiE "^\s*domains:" render-production.yaml; then
    fail "render-production.yaml declares a 'domains:' block — a Blueprint should not auto-attach a custom domain for the validation service"
  else
    pass "render-production.yaml declares no custom domain"
  fi
else
  fail "render-production.yaml not found — expected at repo root once the independent production design exists"
fi

echo "── 12c. The independent scheduler workflow still targets ONLY the preview host, not production ──"
CRON_FILE=".github/workflows/hourly-cache-warmup.yml"
if [ -f "$CRON_FILE" ]; then
  if grep -q "notcookedjobs-preview.onrender.com" "$CRON_FILE" && ! grep -qE "https://notcookedjobs\.com|https://www\.notcookedjobs\.com" "$CRON_FILE"; then
    pass "$CRON_FILE targets only the preview host"
  else
    fail "$CRON_FILE either lost its preview target or gained a premature production target — check its curl URL"
  fi
else
  fail "$CRON_FILE not found"
fi

echo "── 12d. Migration script's safety flag has not been quietly weakened ──"
MIG_SCRIPT="scripts/migration/verify-migration.mjs"
if [ -f "$MIG_SCRIPT" ]; then
  if grep -q -- "--i-understand-this-reads-production-data" "$MIG_SCRIPT" && grep -q "SOURCE_MONGO_URL" "$MIG_SCRIPT"; then
    pass "$MIG_SCRIPT still requires SOURCE_MONGO_URL and the explicit acknowledgment flag for a destination run"
  else
    fail "$MIG_SCRIPT is missing its required safety flag or SOURCE_MONGO_URL requirement — this script must never run against a destination without both"
  fi
  # Exclude comment lines (// ...) before checking — this file's own NO_WRITE
  # header comment documents write-method names as prose (e.g. "a stray
  # `.updateOne(...)` fails loudly"), which is not an actual write call. Only
  # a live, non-comment occurrence is the real hazard — same class of false
  # positive as check 12b above, and already fixed this same way in check 15
  # of 13-production-readiness-gate.sh for this identical file; backported
  # here for consistency (Production readiness check #16 on commit a26c2f4
  # failed on exactly this false positive — 12d flagged verify-migration.mjs
  # line 16's documentation comment as a live write call, while check 15's
  # already-correct comment-exclusion logic proves the file itself is clean).
  MIG_WRITE_HIT=$(grep -vE "^\s*(//|#|\*)" "$MIG_SCRIPT" | grep -E "\.deleteMany\(|\.drop\(|\.remove\(|\.updateMany\(|\.insertMany\(|\.insertOne\(|\.updateOne\(|\.deleteOne\(")
  if [ -n "$MIG_WRITE_HIT" ]; then
    fail "$MIG_SCRIPT contains a write/delete operation outside a comment — this script must remain strictly read-only: $MIG_WRITE_HIT"
  else
    pass "$MIG_SCRIPT contains no write/delete database operations outside comments"
  fi
else
  fail "$MIG_SCRIPT not found"
fi

echo "── 12e. /api/health route still exists and is reachable without auth ──"
if grep -qE "route === '/root' \|\| route === '/health'" app/api/\[\[...path\]\]/route.js 2>/dev/null; then
  pass "/api/health route branch present"
else
  fail "/api/health route branch not found in app/api/[[...path]]/route.js — health checks on any Render service would fail"
fi

echo "── 12f. Dockerfile and both render blueprints agree on the health check path ──"
DOCKER_EXPOSE=$(grep -c "EXPOSE 3000" Dockerfile 2>/dev/null || echo 0)
RENDER_PREVIEW_HC=$(grep "healthCheckPath" render.yaml 2>/dev/null | grep -c "/api/health")
RENDER_PROD_HC=$(grep "healthCheckPath" render-production.yaml 2>/dev/null | grep -c "/api/health")
if [ "$DOCKER_EXPOSE" -ge 1 ] && [ "$RENDER_PREVIEW_HC" -ge 1 ] && [ "$RENDER_PROD_HC" -ge 1 ]; then
  pass "Dockerfile exposes port 3000; both render.yaml and render-production.yaml point healthCheckPath at /api/health"
else
  fail "Dockerfile/render.yaml/render-production.yaml health-check configuration disagree or are missing (Dockerfile EXPOSE 3000: $DOCKER_EXPOSE, preview healthCheckPath: $RENDER_PREVIEW_HC, production healthCheckPath: $RENDER_PROD_HC)"
fi

echo "── 12g. Required Round 15/16 planning documents exist ──"
for doc in PRODUCTION_ENV_CONTRACT.md PRODUCTION_ENVIRONMENT_INVENTORY.md PRODUCTION_DATA_MIGRATION_PLAN.md PRODUCTION_CUTOVER_PLAN.md EMERGENT_ZERO_DEPENDENCY_CHECKLIST.md CLERK_PRODUCTION_MIGRATION_PLAN.md; do
  if [ -f "$doc" ]; then
    pass "$doc present"
  else
    fail "$doc missing — expected as part of the Emergent-exit planning corpus"
  fi
done

echo ""
if [ "$FAIL" -eq 1 ]; then
  echo "🛑 12 · Production-independence guard: FAILED — see ❌ lines above."
  exit 1
fi
echo "✅ 12 · Production-independence guard: all checks passed."
exit 0
