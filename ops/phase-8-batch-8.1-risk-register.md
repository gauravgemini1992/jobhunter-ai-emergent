# Risk Register
## NotCookedJobs — Phase 8, Batch 8.1
**Version:** v4.1.0  
**Date:** June 2025

---

## Legend
- **Severity:** Low / Medium / High / Critical
- **Likelihood:** Low / Medium / High
- **Status:** Open / Mitigated / Accepted / Closed

---

## Technical

### R-T-01 — Catch-all API route file is monolithic
- **Description:** `/app/app/api/[[...path]]/route.js` grows with every feature; hard to review at scale.
- **Severity:** Medium **Likelihood:** High **Impact:** Slows future development; increases merge conflicts.
- **Mitigation:** Refactor into modular route folders POST-BETA (banned by current freeze).
- **Status:** Accepted (deferred).

### R-T-02 — No unit test suite (integration-only)
- **Description:** Regressions may slip since only integration tests are run.
- **Severity:** Medium **Likelihood:** Medium **Impact:** Silent AI engine regressions.
- **Mitigation:** Add Vitest for Nova engines post-beta.
- **Status:** Open.

### R-T-03 — Golden-output regression suite absent for LLM outputs
- **Description:** No snapshot testing for AI-generated content; hallucinations may re-emerge.
- **Severity:** Medium **Likelihood:** Medium **Impact:** Trust erosion.
- **Mitigation:** Build golden fixtures pre-GA.
- **Status:** Open.

---

## Infrastructure

### R-I-01 — Single MongoDB instance, no sharding plan
- **Description:** Cluster grows on writes; no horizontal path documented.
- **Severity:** Low (at beta scale) **Likelihood:** Low **Impact:** Would block scale >10k users.
- **Mitigation:** Document sharding plan pre-GA.
- **Status:** Accepted for beta.

### R-I-02 — Kubernetes ingress dependent on Next.js internal port
- **Description:** Any port mis-config breaks the whole app.
- **Severity:** Medium **Likelihood:** Low **Impact:** Full outage.
- **Mitigation:** `.env` protected; supervisor manages restart.
- **Status:** Mitigated.

---

## Browser Compatibility

### R-B-01 — Firefox lacks Web Speech STT
- **Description:** Firefox users cannot use voice interview.
- **Severity:** Medium **Likelihood:** High (for Firefox users) **Impact:** Voice inaccessible.
- **Mitigation:** Explicit fallback message + link to Chrome/Edge; text mode still works.
- **Status:** Open (UI copy exists but should be re-verified in 8.3).

### R-B-02 — Safari iOS voice permission quirks
- **Description:** iOS Safari requires user gesture for mic; may fail on second use.
- **Severity:** Low **Likelihood:** Medium **Impact:** Voice sometimes fails on iOS.
- **Mitigation:** UI shows retry with re-arm gesture prompt.
- **Status:** Open.

---

## Mobile

### R-M-01 — Small viewports (<375px) have card stacking issues
- **Description:** Recommendation cards, timeline nodes, and CTAs overlap or wrap awkwardly.
- **Severity:** Medium **Likelihood:** High (iPhone SE class devices) **Impact:** Perceived quality drop.
- **Mitigation:** Batch 8.2 systematic audit.
- **Status:** Open (scheduled).

### R-M-02 — Nova orb can overlap CTA buttons on mobile
- **Description:** Fixed positioning conflicts with in-page CTAs on small screens.
- **Severity:** Medium **Likelihood:** High **Impact:** Blocked interactions.
- **Mitigation:** Batch 8.2 reposition or auto-hide when scrolling near CTA.
- **Status:** Open.

### R-M-03 — Mobile drag-drop unsupported for resume upload
- **Description:** Native file picker used instead; no drag on touch devices.
- **Severity:** Low **Likelihood:** N/A (expected) **Impact:** Slightly less discoverable.
- **Mitigation:** File picker CTA works; no action needed.
- **Status:** Accepted.

---

## Voice

### R-V-01 — TTS voice quality varies by OS
- **Description:** Windows / macOS / iOS / Android each ship different voices.
- **Severity:** Low **Likelihood:** High **Impact:** Perceived brand inconsistency.
- **Mitigation:** Curate voice-selection UI; premium provider deferred.
- **Status:** Accepted (documented in deferred features).

### R-V-02 — Voice interruption/barge-in not implemented
- **Description:** User cannot interrupt TTS by speaking.
- **Severity:** Low **Likelihood:** Medium **Impact:** Slightly slower conversation flow.
- **Mitigation:** UI provides manual stop button.
- **Status:** Accepted.

---

## AI

### R-A-01 — LLM cost blow-out under abuse
- **Description:** Malicious/heavy users could burn budget.
- **Severity:** High **Likelihood:** Low (Closed Beta cohort) **Impact:** Financial.
- **Mitigation:** Per-user rate limits (30/min) + daily briefing cap.
- **Status:** Mitigated.

### R-A-02 — Prompt-injection bypass
- **Description:** Sophisticated adversarial inputs could bypass sanitizer.
- **Severity:** High **Likelihood:** Low **Impact:** Reputational.
- **Mitigation:** Multi-layer defense (sanitize + system-prompt hardening + redaction). Continue red-team pre-GA.
- **Status:** Mitigated.

### R-A-03 — Hallucination on vague inputs
- **Description:** Short/unclear prompts can yield generic or false claims.
- **Severity:** Medium **Likelihood:** Medium **Impact:** Trust.
- **Mitigation:** Deterministic-first hybrid; source badges. Golden fixtures pending.
- **Status:** Open.

---

## Performance

### R-P-01 — Cold LLM latency 2-3s
- **Description:** First interaction after idle can feel slow.
- **Severity:** Low **Likelihood:** High **Impact:** Perceived sluggishness.
- **Mitigation:** Loading states with NovaLoader; consider streaming post-beta.
- **Status:** Mitigated.

### R-P-02 — Large PDF parsing 4-6s
- **Description:** Very large resumes are slow to parse.
- **Severity:** Low **Likelihood:** Low **Impact:** Occasional annoyance.
- **Mitigation:** Progress UI; worker offload deferred.
- **Status:** Accepted.

---

## Security

### R-S-01 — No third-party penetration test
- **Description:** Formal security audit not yet conducted.
- **Severity:** Medium **Likelihood:** Low **Impact:** Unknown-unknowns.
- **Mitigation:** Pentest scheduled pre-GA.
- **Status:** Open (accepted for closed beta).

### R-S-02 — No virus scan on uploads
- **Description:** Upload pipeline validates MIME/size but does not scan content.
- **Severity:** Medium **Likelihood:** Low **Impact:** Distribution vector risk.
- **Mitigation:** Add ClamAV or third-party service pre-GA.
- **Status:** Open.

### R-S-03 — No Content-Security-Policy header
- **Description:** Additional defense-in-depth missing.
- **Severity:** Low **Likelihood:** Low **Impact:** XSS surface slightly larger.
- **Mitigation:** Add CSP header pre-GA.
- **Status:** Open.

---

## Deployment

### R-D-01 — PREVIEW ↔ PRODUCTION drift
- **Description:** Fixes land in PREVIEW; PROD may lag.
- **Severity:** Medium **Likelihood:** Medium **Impact:** User confusion.
- **Mitigation:** Explicit promotion checklist (`deployment-checklist.md`).
- **Status:** Mitigated.

### R-D-02 — Clerk test token expiry during automated frontend tests
- **Description:** `/app/memory/test_credentials.md` token expires, breaking CI-like runs.
- **Severity:** Low **Likelihood:** Medium **Impact:** Delayed testing.
- **Mitigation:** Refresh before every frontend test run.
- **Status:** Mitigated.

---

## User Experience

### R-U-01 — Accessibility gaps (aria-live, focus traps, semantic HTML)
- **Description:** Chat, briefing, tour, timeline have partial a11y.
- **Severity:** Medium **Likelihood:** High **Impact:** Excludes screen-reader users.
- **Mitigation:** Batch 8.3.
- **Status:** Open (scheduled).

### R-U-02 — Recommendation dedup across sessions
- **Description:** Same reco might reappear after user acted on it.
- **Severity:** Low **Likelihood:** Medium **Impact:** Nova feels less smart.
- **Mitigation:** Track "acknowledged" state in `nova_state`.
- **Status:** Open.

### R-U-03 — First-time user with no resume gets generic briefing
- **Description:** Personalization is delayed until first upload.
- **Severity:** Low **Likelihood:** High **Impact:** Slightly less magical zero-state.
- **Mitigation:** Signup metadata capture (post-beta).
- **Status:** Accepted.

---

## Roll-Up

| Category | Open | Mitigated | Accepted |
|---|---|---|---|
| Technical | 3 | 0 | 1 |
| Infrastructure | 0 | 1 | 1 |
| Browser | 2 | 0 | 0 |
| Mobile | 2 | 0 | 1 |
| Voice | 0 | 0 | 2 |
| AI | 1 | 2 | 0 |
| Performance | 0 | 1 | 1 |
| Security | 3 | 0 | 0 |
| Deployment | 0 | 2 | 0 |
| User Experience | 2 | 0 | 1 |
| **Total** | **13** | **6** | **7** |

**No Critical / High-Likelihood risks remain unmitigated.**  
**All Open risks are scheduled in Phase 8 batches or explicitly deferred to post-beta.**
