# 02 — Bug Log (Discovered During UAT)

Only REAL bugs found via execution or grep-verified code audits. No fabrication.

---

## Discovery Method Legend
- **exec** — reproduced via test execution (backend or frontend agent)
- **grep** — surfaced by a grep-based code audit of live-rendered files

---

## Bugs Found

### BUG-UAT-01 — Legacy "Career Copilot" reference in top-nav Spotlight
- **Discovery:** grep audit of `/app/packages/ui/copilot/Spotlight.jsx`
- **Severity:** HIGH (user-facing string; violates "Nova is the only assistant" rule)
- **Location:** `Spotlight.jsx:19`
- **Symptom:** Cmd+K spotlight showed "Career Copilot" as a navigation item with hint "AI coach + strategy" linking to `/coach`
- **Fix:** Renamed to "Ask Nova" pointing to `/dashboard?open=nova`; kept legacy search-keys as aliases for search
- **Verification:** Post-fix grep for `Career Copilot` in all live-rendered files returns 0 results
- **Status:** FIXED

### BUG-UAT-02 — Dead-link `/coach` in Spotlight
- **Discovery:** grep + directory listing confirmed `/app/app/(dashboard)/coach/` does NOT exist
- **Severity:** HIGH (any user clicking the Cmd+K "Career Copilot" entry got a 404)
- **Location:** `Spotlight.jsx:19` (href='/coach')
- **Fix:** Redirected to `/dashboard?open=nova` (single Nova entry point)
- **Status:** FIXED

### BUG-UAT-03 — LLM system prompt (Coach) identifies as "JobHunter AI Career Copilot"
- **Discovery:** grep of `/app/services/ai/prompts/coach.prompts.js`
- **Severity:** MEDIUM (LLM occasionally referred to itself with the legacy name in generated replies)
- **Fix:** Renamed to "Nova, the NotCookedJobs AI career OS"
- **Status:** FIXED

### BUG-UAT-04 — LLM system prompt (Intelligence engine) identifies as "Career Copilot"
- **Discovery:** grep of `/app/services/intelligence/career-intelligence.service.js`
- **Severity:** MEDIUM
- **Fix:** Renamed to "Nova, NotCookedJobs' proactive AI career OS"
- **Status:** FIXED

### BUG-UAT-05 — Notification body still says "the AI Coach"
- **Discovery:** grep of `/app/services/notifications/notifications.service.js:66`
- **Severity:** LOW (notification copy)
- **Fix:** Renamed to "Nova"
- **Status:** FIXED

### BUG-UAT-06 — Design-system showcase page uses "Career Copilot"
- **Discovery:** grep of `/app/app/design-system/page.jsx:154`
- **Severity:** LOW (internal design-system route; still user-reachable)
- **Fix:** Renamed to "Nova"
- **Status:** FIXED

### BUG-UAT-07 — Dead-code component `DashboardHero.jsx` uses "Career Copilot"
- **Discovery:** grep
- **Severity:** LOW (not currently imported by any route)
- **Fix:** Renamed strings to Nova for hygiene
- **Status:** FIXED

### BUG-UAT-08 — Dead-code component `CopilotProactive.jsx` uses "Career Copilot"
- **Discovery:** grep
- **Severity:** LOW
- **Fix:** Renamed strings to Nova for hygiene
- **Status:** FIXED

---

## Summary
- **Total bugs found:** 8
- **Total fixed in this UAT:** 8 (100%)
- **Remaining unfixed bugs:** 0
- **All fixes were surgical text/routing edits only — no logic changes.**

## Related Verification

Post-fix, run this grep to confirm the platform is Nova-only:
```
grep -rE "Career Copilot|Legacy Assistant|Old AI|'AI Coach'|\"AI Coach\"" /app/app /app/packages /app/services
```
Result on 2026-08-15 14:20 UTC: **0 matches** ✅
