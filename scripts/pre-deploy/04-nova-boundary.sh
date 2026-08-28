#!/usr/bin/env bash
# 04 — Nova auth boundary invariant.
# Assert that <NovaAssistant /> is rendered from exactly ONE file (Shell.jsx),
# and Shell.jsx is only imported by dashboard layout.
set -euo pipefail

RENDER_HITS=$(grep -rn "<NovaAssistant" /app/app /app/packages 2>/dev/null | grep -v node_modules | wc -l)
if [ "$RENDER_HITS" -ne "1" ]; then
  echo "❌ <NovaAssistant /> should be rendered from exactly 1 location (currently $RENDER_HITS)"
  grep -rn "<NovaAssistant" /app/app /app/packages | grep -v node_modules
  exit 1
fi

RENDER_FILE=$(grep -rln "<NovaAssistant" /app/app /app/packages | grep -v node_modules | head -1)
if [[ "$RENDER_FILE" != *"Shell.jsx" ]]; then
  echo "❌ <NovaAssistant /> expected in Shell.jsx, found in: $RENDER_FILE"
  exit 1
fi

# Shell.jsx should only be used inside dashboard layout
SHELL_IMPORTS=$(grep -rn "from '@/packages/ui/layout/Shell'" /app/app /app/packages 2>/dev/null | grep -v node_modules)
if [ -z "$SHELL_IMPORTS" ]; then
  # fallback: any Shell.jsx import
  SHELL_IMPORTS=$(grep -rn "import { Shell }" /app/app /app/packages 2>/dev/null | grep -v node_modules)
fi
if echo "$SHELL_IMPORTS" | grep -qv "(dashboard)"; then
  # If there's any import outside (dashboard)/, that's a leak.
  LEAKS=$(echo "$SHELL_IMPORTS" | grep -v "(dashboard)" || true)
  if [ -n "$LEAKS" ]; then
    echo "❌ Shell (which mounts NovaAssistant) is imported outside (dashboard)/:"
    echo "$LEAKS"
    exit 1
  fi
fi

echo "✅ Nova auth boundary intact — rendered only inside authenticated dashboard."
exit 0
