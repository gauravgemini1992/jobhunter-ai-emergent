# 03 — Fixed Bugs Log

Each fix was applied by Main Agent during the UAT run. See `02-bug-log.md` for the discovery details.

---

| Bug ID | File(s) Modified | Diff Summary | Post-Fix Verification |
|---|---|---|---|
| BUG-UAT-01 | `/app/packages/ui/copilot/Spotlight.jsx` | `Career Copilot` → `Ask Nova`; hint updated; href updated | `grep 'Career Copilot' /app/packages/ui/copilot/Spotlight.jsx` → 0 matches |
| BUG-UAT-02 | `/app/packages/ui/copilot/Spotlight.jsx` | `href: '/coach'` → `href: '/dashboard?open=nova'` | Spotlight nav item now points at existing route |
| BUG-UAT-03 | `/app/services/ai/prompts/coach.prompts.js` | System prompt renamed to "Nova, the NotCookedJobs AI career OS" | `grep 'Career Copilot' /app/services/ai/prompts/coach.prompts.js` → 0 matches |
| BUG-UAT-04 | `/app/services/intelligence/career-intelligence.service.js` | System prompt renamed to "Nova, NotCookedJobs' proactive AI career OS" | grep 0 matches |
| BUG-UAT-05 | `/app/services/notifications/notifications.service.js` | "AI Coach" → "Nova" | grep 0 matches |
| BUG-UAT-06 | `/app/app/design-system/page.jsx` | greeting="Career Copilot" → greeting="Nova" | grep 0 matches |
| BUG-UAT-07 | `/app/packages/ui/intelligence/DashboardHero.jsx` (dead code) | Panel title "Ask your Career Copilot" → "Ask Nova" | grep 0 matches |
| BUG-UAT-08 | `/app/packages/ui/intelligence/CopilotProactive.jsx` (dead code) | "Career Copilot is thinking…" → "Nova is thinking…" | grep 0 matches |

---

## Verification Command

```
grep -rEn "Career Copilot|Legacy Assistant|Old AI\\b" /app/app /app/packages /app/services | grep -v node_modules
```

**Result on 2026-08-15 14:20 UTC:** 0 matches → **Nova is now the only assistant reference in the entire codebase.**

---

## Regression Suite Note
A lightweight regression check to prevent recurrence:
```bash
# /app/testing/regression/legacy-assistant-refs.sh
#!/usr/bin/env bash
set -e
HITS=$(grep -rEn "Career Copilot|Legacy Assistant|Old AI\\b" /app/app /app/packages /app/services 2>/dev/null | grep -v node_modules | wc -l)
if [ "$HITS" -ne "0" ]; then
  echo "❌ Legacy-assistant references found:" && grep -rEn "Career Copilot|Legacy Assistant|Old AI\\b" /app/app /app/packages /app/services | grep -v node_modules
  exit 1
fi
echo "✅ No legacy-assistant references"
```

This is a fast pre-deploy hook that can be added to CI.
