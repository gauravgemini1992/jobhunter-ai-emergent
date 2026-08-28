# Incident Response Checklist — NotCookedJobs
**Owner:** Founder + Main Agent  
**Trigger:** Any customer-visible incident (P0 outage, data issue, security event)  
**Version:** v1.0 · June 2025

---

## 1. Severity Definition

| Severity | Definition | Response Time |
|---|---|---|
| **P0** | Site down OR data loss/corruption OR security breach OR auth broken | Immediate. Founder + emergency response. |
| **P1** | Major feature broken (Nova, Interview, Resume, ATS) OR > 20% API error rate | Within 30 minutes |
| **P2** | Minor feature broken OR degraded performance for a subset of users | Within 2h |
| **P3** | Cosmetic / UX papercut | Next release |

---

## 2. Initial Response (First 5 minutes)

- [ ] Confirm the incident is real (reproduce in a fresh incognito browser)
- [ ] Classify severity (see table above)
- [ ] Start the incident timer (record UTC start time)
- [ ] Post initial status: "Investigating [Symptom]"
- [ ] Assemble responders (Founder + Main Agent on-call)

---

## 3. Triage (5-15 minutes)

- [ ] Capture reproduction steps in `/app/incidents/YYYY-MM-DD-<slug>.md`
- [ ] Check `deployment_agent` logs from Emergent for the deployment health
- [ ] Check MongoDB health (`db.serverStatus()` if reachable)
- [ ] Check Clerk status page
- [ ] Check Emergent LLM status
- [ ] Correlate incident start with any recent deploy

---

## 4. Decide Path

| Situation | Path |
|---|---|
| Recent deploy is the likely cause | Execute `rollback-checklist.md` |
| Third-party (Clerk / Mongo / LLM) outage | Post transparent status update; wait for provider |
| Environment variable / config issue | Contact Emergent Support to update env vars on production |
| Bug in code but not tied to recent deploy | Fix-forward in preview → deploy → verify |

---

## 5. Communication Cadence

- **P0:** update every 15 minutes to beta cohort
- **P1:** update every 30 minutes
- **P2:** update on resolution
- **P3:** batch in the next release notes

Status format:
> [HH:MM UTC] Investigating: [symptom]. Users affected: [scope]. Next update: [HH:MM].

---

## 6. During the Incident

- [ ] Do NOT deploy speculative fixes without testing
- [ ] Do NOT modify `.env` in production without written justification
- [ ] Do NOT delete data in any collection
- [ ] DO capture screenshots + timestamps of every error surfaced by real users
- [ ] DO keep the beta cohort informed with plain-English updates

---

## 7. Resolution

- [ ] Verify fix using `bash /app/scripts/post-deploy/smoke.sh <url>`
- [ ] Verify a real user's happy path in a fresh incognito browser
- [ ] Announce resolution
- [ ] Record resolution time in the incident file

---

## 8. Post-Mortem (within 24h)

Write a blameless post-mortem to `/app/incidents/YYYY-MM-DD-<slug>.md` with:

- **Summary:** one paragraph
- **Timeline:** UTC events
- **Root cause:** technical + contributing factors
- **Impact:** users affected, duration, features degraded
- **What went well**
- **What went poorly**
- **Action items:** owner + deadline for each
  - New pre-deploy check?
  - New alert?
  - New feature-flag?
  - New docs?
- **Regression test added:** file + assertion (so this cannot silently return)

---

## 9. Prevention

For every incident with root cause in NotCookedJobs' own code, add a regression check to:
- `/app/scripts/pre-deploy/` (if catchable at build time), OR
- `/app/scripts/post-deploy/smoke.sh` (if catchable at runtime), OR
- `/app/testing/regression/*.sh` (if catchable via grep)

**Rule:** No incident is closed until a regression test exists for it.

---

## 10. Sign-Off

- Incident ID: ________________________
- Severity: P0 / P1 / P2 / P3
- Detected at: ________________________
- Resolved at: ________________________
- Total duration: ________________________
- Users impacted: ________________________
- Root cause: ________________________________________
- Regression test added: ________________________________________
- Post-mortem link: ________________________
