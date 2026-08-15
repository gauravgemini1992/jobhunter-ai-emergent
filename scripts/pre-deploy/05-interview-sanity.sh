#!/usr/bin/env bash
# 05 — Interview engine sanity.
# Verify that the interview service files are present and export the expected
# functions. Prevents accidental deletion or refactor breakage.
set -euo pipefail

REQUIRED_FILES=(
  "/app/services/interview/interview.service.js"
  "/app/services/interview/question-bank.js"
  "/app/services/interview/scoring.service.js"
  "/app/services/interview/rubrics.js"
  "/app/app/(dashboard)/interview/page.jsx"
)

for f in "${REQUIRED_FILES[@]}"; do
  if [ ! -f "$f" ]; then
    echo "❌ Missing required interview file: $f"
    exit 1
  fi
done

# The service must export interviewIntelligenceService
if ! grep -q "interviewIntelligenceService" /app/services/interview/interview.service.js; then
  echo "❌ interviewIntelligenceService export missing"
  exit 1
fi

# The API route must reference /interview/start and the dynamic evaluate|complete pattern
if ! grep -q "'/interview/start'" /app/app/api/\[\[...path\]\]/route.js; then
  echo "❌ API route missing: /interview/start"
  exit 1
fi
if ! grep -q "evaluate|complete" /app/app/api/\[\[...path\]\]/route.js; then
  echo "❌ API route missing: /interview/:id/(evaluate|complete) pattern"
  exit 1
fi

# The complete-session prompt must include the 7 required dimensions
for dim in "communication" "vocabulary" "response_structure" "star" "leadership" "business_impact" "confidence"; do
  if ! grep -q "\"${dim}\"" /app/services/interview/interview.service.js; then
    echo "❌ Interview complete prompt missing dimension: $dim"
    exit 1
  fi
done

echo "✅ Interview engine files, exports, API routes, and prompt schema OK."
exit 0
