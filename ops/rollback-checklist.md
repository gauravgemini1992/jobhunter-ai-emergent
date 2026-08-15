# Rollback Checklist — NotCookedJobs
**Owner:** Founder  
**Trigger:** ANY critical issue detected within 30 minutes of deployment  
**Version:** v1.0 · June 2025

Use this checklist when a deployment must be rolled back. Every minute matters — execute in order.

---

## 1. Decide (60 seconds)

Roll back if ANY of the following is true:

- [ ] `/api/health` returns non-200 for > 60 seconds
- [ ] Sign-in flow broken for real users (verify with a fresh incognito browser)
- [ ] Nova orb rendering on public/marketing pages (auth-boundary breach)
- [ ] Any /api/* returning 500 for > 20% of requests (check Emergent logs)
- [ ] Voice interview completely unavailable
- [ ] Data corruption detected in any collection
- [ ] Any legal / compliance issue reported

Do NOT roll back for:
- Cosmetic issues (typos, minor CSS)
- Slow performance if functional
- Single-user reports until reproduced

---

## 2. Announce (30 seconds)

- [ ] Post "Investigating" status internally + to beta cohort (if applicable)
- [ ] Start incident timer (see `incident-checklist.md`)

---

## 3. Rollback Execution (5 minutes)

**Path A — Emergent redeploy from previous good state:**
1. Identify last-known-good commit hash from prior deploy log
2. In the Emergent dashboard: revert to the previous deploy
3. Wait for redeploy to complete
4. Verify with `bash /app/scripts/post-deploy/smoke.sh https://notcookedjobs.com`

**Path B — Feature flag disable (faster if the bad change is behind a flag):**
1. Update `.env` values on the deployed environment (only Emergent can do this; contact Emergent Support)
2. Toggle the offending flag OFF:
   - `VOICE_INTERVIEW_ENABLED=false` (disables voice UI)
   - `PAYMENT_PROVIDER=none` (disables payments)
3. Restart via supervisor (Emergent-managed)
4. Verify with smoke test

**Path C — Preview-only fix + redeploy:**
1. In preview: revert or fix the offending code
2. Run `/app/scripts/pre-deploy/run-all.sh` — must be all green
3. Trigger a normal deployment from preview
4. Verify with smoke test

---

## 4. Verify Recovery (5 minutes)

- [ ] `bash /app/scripts/post-deploy/smoke.sh https://notcookedjobs.com` → exit 0
- [ ] Manual sign-in works in a fresh incognito browser
- [ ] Dashboard loads
- [ ] Nova orb visible on /dashboard, not on /
- [ ] Interview page setup phase renders
- [ ] No new console errors in a real browser session
- [ ] Emergent logs show < 1% 5xx rate over 5 minutes

---

## 5. Post-Rollback Data Integrity

- [ ] No user was billed twice / no double-writes to any collection during the incident window
- [ ] Interview sessions started during the bad window are recoverable OR the user is informed
- [ ] Resume uploads during the bad window are intact
- [ ] `/api/nova/events` continued firing (analytics not silently dark)

---

## 6. Communicate Resolution

- [ ] Update status: "Resolved — rolled back to prior version"
- [ ] Post-mortem scheduled within 24h (see `incident-checklist.md`)
- [ ] Beta cohort notified with plain-English explanation

---

## 7. Sign-Off

- Incident start: ________________________
- Rollback trigger: ________________________
- Rollback complete: ________________________
- Recovery verified: ________________________
- Total downtime: ________________________
- Users impacted (estimate): ________________________
- Root cause (one line): ________________________________________
- Follow-up owner: ________________________
