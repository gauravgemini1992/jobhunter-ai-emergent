# UAT + Deployment Safety Suite Bug Log

Only REAL bugs found via execution or grep-verified code audits.

---

## Bugs Found During UAT (see `/app/testing/final-user-acceptance/02-bug-log.md` for full detail)
- BUG-UAT-01..08: Legacy "Career Copilot" / "AI Coach" references (all FIXED)

## Bugs Found by Deployment Safety Suite (first run)

### BUG-UAT-09 — Dead-link `/offers` in Spotlight + CopilotNudges
- **Discovery:** `03-dead-routes.sh` pre-deploy check
- **Severity:** HIGH (user-visible 404 on click)
- **Location:** `/app/packages/ui/copilot/Spotlight.jsx:23`, `/app/packages/ui/copilot/CopilotNudges.jsx:41`
- **Symptom:** Cmd+K spotlight and offer-received nudge linked to `/offers`; page did not exist
- **Fix:** Both hrefs updated to `/applications` (the closest existing page for offer management)
- **Verification:** `bash /app/scripts/pre-deploy/run-all.sh --skip-build` returns exit 0 after fix
- **Status:** FIXED (workaround) — **superseded 2026-09-13**: the v3.1.8 Offer Intelligence UI now exists (`app/(dashboard)/offers/*`), so both hrefs point at the real `/offers` page instead of the `/applications` stand-in. `03-dead-routes.sh` still passes (a real `page.jsx` now backs the href it's checking).

### BUG-UAT-10 (script bug, not product bug) — Interview sanity check false positive
- **Discovery:** First run of `05-interview-sanity.sh`
- **Severity:** LOW (script only; product was fine)
- **Location:** `/app/scripts/pre-deploy/05-interview-sanity.sh`
- **Symptom:** Script grepped for literal `/complete` but the API route uses the regex pattern `/(evaluate|complete)`
- **Fix:** Script updated to grep for the actual pattern
- **Status:** FIXED

---

## Regression Guards Now In Place
- `legacy-assistant-refs.sh` — prevents BUG-UAT-01..08 from returning
- `03-dead-routes.sh` — prevents BUG-UAT-09 (and any other dead-link) from returning
- `04-nova-boundary.sh` — prevents Nova auth-boundary breaches
- Post-deploy smoke: verifies Nova orb never leaks onto homepage at runtime

---

## Post-Deploy Smoke: First Run Result
**16/16 PASS** against `http://localhost:3000` on 2026-08-15 14:19 UTC.

---

## Total Bugs This Session
- Total found: 10 (8 legacy assistant + 1 dead link + 1 script bug)
- Total fixed: 10 (100%)
- Total remaining unfixed: 0
