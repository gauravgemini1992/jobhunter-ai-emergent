# 06 · Founder Acceptance Sign-Off

**Purpose:** Formal sign-off that a real human, on a real browser, with a real microphone, has completed a full Voice Interview end-to-end without workarounds.

**Only sign this document when ALL of the criteria below are true.**

---

## Acceptance Criteria (all must be TRUE)

- [ ] Steps 1–13 in `01-founder-checklist.md` all PASS on Chrome Desktop
- [ ] Step 6 verified: microphone permission dialog appeared on first mic-tap
- [ ] Step 7 verified: live transcript built as you spoke, without duplicating and without wiping on pause
- [ ] Step 8 verified: recording stopped automatically after ~2.5s of silence
- [ ] Step 10 verified: follow-up fired for at least one weak/thin answer during the test session
- [ ] Step 13 verified: final report rendered with all 10 dimensions numeric + strengths, gaps, coaching plan
- [ ] Zero console errors during the run
- [ ] No text-mode used
- [ ] No page refresh required to complete the interview
- [ ] No manual transcript editing required

---

## Cross-Device Confirmation (essentials only)

- [ ] iPhone Safari (real device) — Steps 6, 7, 8, 13 PASS
- [ ] Android Chrome (real device) — Steps 6, 7, 8, 13 PASS
- [ ] Firefox Desktop — expected to gracefully offer text-mode fallback (STT unsupported)

---

## Known & Accepted Limitations

- Interview report PDF export with the new 10-dimension grid is **deferred to Phase 9** (see `phase-8-batch-8.1-deferred-features.md`). Step 14 is N/A.
- iOS Safari sometimes requires a second user gesture to re-arm the mic after the first session — documented in known limitations.
- Firefox lacks Web Speech STT — text-mode fallback is the accepted answer.

---

## Sign-Off

**Interview session details:**
- Date + time (UTC): ____________________
- Browser + version: ____________________
- OS + version: ____________________
- Device: ____________________
- Session ID (from /complete response): ____________________
- Readiness score received: ____________________

**Founder statement:**

> I completed a full voice interview using my own microphone. The transcript captured what I said accurately enough. The evaluation completed without intervention. The final report contained all 10 required dimensions. I encountered no console errors and did not need to refresh the page or use text mode.

Signed: ______________________________  Date: ______________________________

---

## If Not Yet Signable — Ongoing Issues

Fill in each open issue with the corresponding evidence from `03-debug-guide.md` + `04-browser-console-guide.md` + `05-network-request-guide.md`:

| Issue | Step # | Console Excerpt | Network Row | Suggested Owner |
|---|---|---|---|---|
| | | | | |
| | | | | |
| | | | | |

---

## Post-Sign-Off Actions

1. Update `/app/testing/interview-final-validation/09-production-signoff.md` — mark items 1–4 (mic hardware) from UNABLE-TO-VERIFY → VERIFIED with a link to this signed document.
2. Update `/app/ops/phase-8-batch-8.1-quality-scorecard.md` Voice Readiness dimension from 7 → 9.
3. Announce Voice Interview production-ready to the closed beta cohort.
4. Schedule the deferred Phase 9 items:
   - Interview PDF export with 10-dimension grid
   - Premium voice providers (OpenAI Realtime / ElevenLabs)
   - Silence-detection pacing preference (Comfortable / Standard / Snappy)
