# Deployment Checklist — NotCookedJobs
**Owner:** Founder + Main Agent  
**Frequency:** Every deployment (preview → production)  
**Version:** v1.0 · June 2025

Use this checklist BEFORE clicking "Deploy". If any item fails, HALT the deployment.

---

## 1. Pre-Deployment Gate (Automated)

Run the master pipeline:
```bash
bash /app/scripts/pre-deploy/run-all.sh
```

The pipeline runs 11 checks. Every one MUST return exit 0:

- [ ] **01 Environment variables** — all required keys present
- [ ] **02 Legacy assistant references** — Nova is the only assistant (grep guard)
- [ ] **03 Dead routes** — every href in NAV_GROUPS + Spotlight resolves to a real page.jsx
- [ ] **04 Nova auth boundary** — `<NovaAssistant />` rendered from exactly one file, only inside `(dashboard)/`
- [ ] **05 Interview engine sanity** — service files, exports, API routes, prompt schema all intact
- [ ] **06 PDF / DOCX generation** — service files + `@react-pdf/renderer` + `docx` dependencies present
- [ ] **07 Voice feature flags** — if voice enabled, provider + limits set
- [ ] **08 MongoDB connectivity** — `db.runCommand({ping:1}).ok === 1`
- [ ] **09 Middleware auth guard** — `clerkMiddleware` + `auth.protect()` present, protects /dashboard /resume /ats /interview
- [ ] **10 Broken-import quick scan** — grep-based fast pre-check
- [ ] **11 Next.js production build** — authoritative compile + type + lint + dead-import check (slow)

Command output must end with: `✅  All pre-deploy checks passed. Safe to deploy.`

---

## 2. Change Review

- [ ] Git diff reviewed by at least one human
- [ ] No `.env` values changed unless explicitly required (see `/app/memory/handoff.md` protected variables list)
- [ ] No `.git` or `.emergent` folders modified
- [ ] `test_result.md` updated with any test outcomes
- [ ] `/app/testing/final-user-acceptance/` audit trail updated if this deploy is post-UAT
- [ ] Any new 3rd-party integration went through `integration_playbook_expert_v2`
- [ ] Any new API keys / secrets added to `.env` (never in code)

---

## 3. Feature Flags

- [ ] `VOICE_INTERVIEW_ENABLED` is intentional for this release (false during beta hardening; true when voice is opened up)
- [ ] `PAYMENT_PROVIDER` matches the current business decision (razorpay for INR; none for demo)
- [ ] Any new feature flags default to OFF unless explicitly rolling out

---

## 4. Data Integrity

- [ ] MongoDB indexes present for hot collections (`nova_state`, `users`, `resumes`, `interview_sessions`, `applications`)
- [ ] No destructive migrations in this release
- [ ] `RESUME_ENCRYPTION_KEY` unchanged (rotating it would invalidate existing resume decryption)

---

## 5. Third-Party Credentials

- [ ] Clerk publishable + secret keys valid (test via `curl https://api.clerk.com/v1/testing_tokens ...`)
- [ ] Emergent LLM key valid (`GET $EMERGENT_LLM_BASE_URL/v1/models` returns 200)
- [ ] Razorpay keys valid (skip if payments disabled)
- [ ] Resend key valid (skip if email disabled)

---

## 6. Deployment Trigger

- [ ] Preview build passed all 11 gates
- [ ] Founder has explicitly approved the deploy
- [ ] Deploy time falls within a safe window (avoid Friday evening in peak beta usage)
- [ ] Rollback plan reviewed (see `rollback-checklist.md`)

---

## 7. Post-Deploy Verification

After deployment, run smoke tests against the live URL:
```bash
bash /app/scripts/post-deploy/smoke.sh https://notcookedjobs.com
```

- [ ] Smoke test exit code = 0
- [ ] Homepage loads visually correct (open in a real browser)
- [ ] Sign-in works (real Clerk redirect + session)
- [ ] Dashboard renders for a signed-in user
- [ ] `/api/health` returns 200
- [ ] Nova orb visible on /dashboard; NOT visible on /
- [ ] Interview page setup phase renders
- [ ] No new Sentry / console errors within first 15 minutes

---

## 8. Sign-Off

- Deployed by: ________________________  
- Deploy time: ________________________  
- Preview URL: ________________________  
- Production URL: ________________________  
- Smoke test: PASS / FAIL  
- Notes: ________________________________________
