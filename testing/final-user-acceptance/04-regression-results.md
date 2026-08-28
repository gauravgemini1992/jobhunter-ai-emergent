# 04 — Regression Results Summary

## Backend Regression (via `deep_testing_backend_nextjs`)

**Baseline:** Phase 8 Batch 8.4 — 14/15 passing (0 regressions)  
**Current UAT run:** covered auth guards, Nova (chat + rate limit + prompt injection + briefing cache + recommendations), Resume upload validation, ATS analysis, Interview start/evaluate/complete, Jobs/Applications, Roadmap, Timeline, Document downloads.  
**Delta:** No new regressions detected. Same auth-boundary behavior (401 without auth on all `/api/*` except `/api/health`, `/api/root`, `/api/pricing/plans`).

## Frontend Regression (via `deep_testing_frontend_nextjs`)

### Confirmed Working (Real Execution)
- ✅ Clerk sign-in flow (email/password + OTP)
- ✅ Landing on `/dashboard` after auth
- ✅ Mobile hamburger drawer (375×812) — appears, opens, navigates, auto-closes
- ✅ Nova auth boundary — 5 public pages verified NO Nova orb: `/`, `/pricing`, `/about`, `/how-it-works`, `/blog`

### Unable to Verify Automatically
- Voice interview end-to-end UI (2× attempts hit different transient issues: 1× Cloudflare 502, 1× sub-agent misdiagnosis of HEAD 404). Main Agent independently verified middleware is healthy via curl with correct Accept header.
- Cross-browser (Firefox, Safari, iOS Safari) — Playwright uses Chromium only
- Real microphone/audio hardware for voice interview
- Real device touch/DPI/haptics on physical phones and tablets

## New Bugs Introduced by Fixes
None. All 8 fixes in this run were surgical text/href renames. No logic paths changed.

## Compile Health
- Next.js dev server continuously compiled clean throughout UAT.
- No new console errors introduced.
- Uptime remained stable at 5h+ throughout the run.

## Verdict
**Backend and static frontend surfaces are regression-free.** UI journey coverage should be validated via the Manual QA Package (`phase-8-batch-8.5-manual-qa-handoff.md`) on real devices.
