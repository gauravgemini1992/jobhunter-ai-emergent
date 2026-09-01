#!/usr/bin/env bash
# =============================================================================
# NotCookedJobs — Pre-Deployment Validation Pipeline
# =============================================================================
# Runs every gate that MUST pass before any deployment (preview or production).
# Exit code 0 = SHIP IT. Any non-zero exit = HALT the deployment.
#
# Usage:
#   bash /app/scripts/pre-deploy/run-all.sh
#   bash /app/scripts/pre-deploy/run-all.sh --skip-build   # for fast dev-loop
#
# CI integration: return the exit code and this pipeline gates the release.
# =============================================================================
set -uo pipefail

cd "$(dirname "$0")/../.."

SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
  esac
done

RESULTS=()
PASS_COUNT=0
FAIL_COUNT=0

run_check() {
  local name="$1"
  local cmd="$2"
  echo ""
  echo "────────────────────────────────────────────────────────────────────────────────────────"
  echo "🔍 Check: $name"
  echo "────────────────────────────────────────────────────────────────────────────────────────"
  eval "$cmd"
  local rc=$?
  if [ $rc -eq 0 ]; then
    RESULTS+=("✅ PASS  $name")
    PASS_COUNT=$((PASS_COUNT+1))
  else
    RESULTS+=("❌ FAIL  $name  (exit=$rc)")
    FAIL_COUNT=$((FAIL_COUNT+1))
  fi
  return 0
}

echo ""
echo "╔══════════════════════════════════════════════════════════════════╗"
echo "║  NotCookedJobs — Pre-Deployment Validation                     ║"
echo "║  Started: $(date -u +%Y-%m-%dT%H:%M:%SZ)                          ║"
echo "╚══════════════════════════════════════════════════════════════════╝"

# 01 — Environment variables present
run_check "01 · Environment variables" "bash /app/scripts/pre-deploy/01-env-vars.sh"

# 02 — Legacy assistant reference scan (Nova must be the only assistant)
run_check "02 · Legacy assistant references" "bash /app/testing/regression/legacy-assistant-refs.sh"

# 03 — Dead routes (every href in NAV_GROUPS + Spotlight must have a page)
run_check "03 · Dead routes" "bash /app/scripts/pre-deploy/03-dead-routes.sh"

# 04 — Nova auth boundary (NovaAssistant rendered from exactly one file)
run_check "04 · Nova auth boundary" "bash /app/scripts/pre-deploy/04-nova-boundary.sh"

# 05 — Interview engine imports resolve
run_check "05 · Interview engine sanity" "bash /app/scripts/pre-deploy/05-interview-sanity.sh"

# 06 — PDF + DOCX generation service files present + exportable
run_check "06 · PDF / DOCX generation service files" "bash /app/scripts/pre-deploy/06-generation-files.sh"

# 07 — Voice feature flags safe defaults
run_check "07 · Voice feature flags" "bash /app/scripts/pre-deploy/07-voice-flags.sh"

# 08 — MongoDB connectivity
run_check "08 · MongoDB connectivity" "bash /app/scripts/pre-deploy/08-mongo-health.sh"

# 09 — Middleware auth guard present
run_check "09 · Middleware auth guard" "bash /app/scripts/pre-deploy/09-middleware-check.sh"

# 10 — Broken imports quick-scan (grep-based)
run_check "10 · Broken-import quick scan" "bash /app/scripts/pre-deploy/10-import-scan.sh"

# 11 — Full compile (Next.js build — covers TypeScript, ESLint, and dead imports)
if [ "$SKIP_BUILD" -eq 1 ]; then
  echo ""
  echo "⏩  SKIP  11 · Next.js build (SKIP_BUILD=1)"
  RESULTS+=("⏩ SKIP  11 · Next.js build (invoked with --skip-build)")
else
  run_check "11 · Next.js build" "bash /app/scripts/pre-deploy/11-next-build.sh"
fi

# 12 — Production-independence guard (Round 16: Emergent-zero, no premature
# domain wiring, migration-tooling safety, health-check agreement)
run_check "12 · Production-independence guard" "bash /app/scripts/pre-deploy/12-production-independence.sh"

# 13 — Production readiness gate (Round 17, Priority 3): the broader
# 18-point gate (repo/branch state, required env-var and secret NAMES,
# Clerk/OpenAI/scheduler config structure, the live security regression
# test, tenant-isolation availability, migration-tooling safety, DNS and
# www.notcookedjobs.com cutover safety). Superset of check 12 — re-runs its
# logic rather than duplicating it, then adds the rest. Also runnable
# standalone via `npm run production:readiness`.
run_check "13 · Production readiness gate" "bash /app/scripts/pre-deploy/13-production-readiness-gate.sh"

# =============================================================================
# Summary
# =============================================================================
echo ""
echo "╔══════════════════════════════════════════════════════════════════╗"
echo "║  Pre-Deploy Validation Summary                                   ║"
echo "╠══════════════════════════════════════════════════════════════════╣"
for line in "${RESULTS[@]}"; do
  echo "║  $line"
done
echo "╠══════════════════════════════════════════════════════════════════╣"
echo "║  PASS: $PASS_COUNT    FAIL: $FAIL_COUNT"
echo "║  Finished: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "╚══════════════════════════════════════════════════════════════════╝"

if [ $FAIL_COUNT -gt 0 ]; then
  echo ""
  echo "🛑  HALT DEPLOYMENT — $FAIL_COUNT check(s) failed. Fix and re-run."
  exit 1
fi

echo ""
echo "✅  All pre-deploy checks passed. Safe to deploy."
exit 0
