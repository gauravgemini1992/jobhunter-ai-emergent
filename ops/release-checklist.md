# Release Checklist — NotCookedJobs
**Owner:** Founder  
**Frequency:** Every release (typically weekly during beta)  
**Version:** v1.0 · June 2025

Use this checklist to prepare a release for cut-over. Complements `deployment-checklist.md`.

---

## 1. Release Prep

- [ ] Release version tagged (semver — v4.1.x for beta, v4.2.0 for post-beta)
- [ ] Release notes drafted (`/app/ops/releases/vX.Y.Z.md`) capturing:
  - Features added
  - Bugs fixed (link to bug log)
  - Known limitations (link to risk register)
  - Breaking changes (should be none during beta)
- [ ] User-facing changelog polished for the in-app "What's New" panel (if used)
- [ ] Any legacy "Career Copilot" / "AI Coach" references caught by `legacy-assistant-refs.sh` → fixed BEFORE release

---

## 2. QA Gates

- [ ] Pre-deploy pipeline PASS (see deployment-checklist.md §1)
- [ ] Backend regression PASS (14/15 or better; document any tolerated fail)
- [ ] Frontend regression PASS (3/3 automated journeys or better)
- [ ] Manual QA package (`/app/ops/phase-8-batch-8.5-manual-qa-handoff.md`) executed on:
  - Chrome Desktop
  - iPhone Safari (real device)
  - Android Chrome (real device)
- [ ] Voice interview flow tested end-to-end (mic + TTS + follow-up + report) on at least one real device

---

## 3. Content / UX

- [ ] Every user-visible copy string reviewed for Nova consistency
- [ ] All new empty states have a friendly message + CTA
- [ ] All new error states show a retry option, not a raw stack
- [ ] All new loading states use `NovaLoader` (never bare spinners)

---

## 4. Beta Metrics Instrumentation (if changed)

See `/app/ops/phase-8-batch-8.1-beta-metrics.md` for the 13 recommended metrics. Verify:

- [ ] `/api/nova/events` still fires on: rec-click, rec-dismiss, briefing-view, briefing-refresh, tour-start/step/skip/complete, timeline-view, quick-action
- [ ] No new PII fields being logged
- [ ] Rate limits still active on `/api/nova/coach` (60/min per user)

---

## 5. Communications

- [ ] Closed beta cohort notified if there are user-facing changes
- [ ] Support contact + response window documented for the release window
- [ ] Founder available on-call for first 2h post-deploy

---

## 6. Cut-Over

- [ ] Deploy triggered (see `deployment-checklist.md §6`)
- [ ] Smoke test PASS (see `deployment-checklist.md §7`)
- [ ] Founder monitors real-user activity for 15 minutes
- [ ] If any P0 issue surfaces → initiate rollback (see `rollback-checklist.md`)

---

## 7. Post-Release

- [ ] Release notes published
- [ ] `/app/memory/handoff.md` updated with the current state
- [ ] `/app/ops/beta-observation-plan.md` (if any) updated with new metrics targets
- [ ] Any new bugs found within 24h logged in `02-bug-log.md` and triaged

---

## 8. Sign-Off

- Release: v________
- Released by: ________________________
- Release time: ________________________
- Smoke test: PASS / FAIL
- Rollback needed: YES / NO
- Notes: ________________________________________
