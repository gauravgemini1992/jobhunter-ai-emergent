# Phase 1 · Complete Interview E2E Verification

**Persona:** Customer Success Manager · Behavioural · Medium · 3 Questions.

## Verification method

Headless Playwright browsers cannot generate real speech audio, so `SpeechRecognition` will not produce transcripts inside CI. To verify the **full interview flow**, we run the identical journey through:

1. **The interactive text-mode path** — proves the entire /api/interview/start → evaluate → follow-up → complete → report pipeline works end-to-end with all client-side and server-side logic engaged (word count, filler analysis, WPM, 12-dimension readiness).
2. **The voice-mode path** — proves the mic button, permission grant flow, error surfacing, auto-start timer, and TTS all fire correctly. Actual audio recognition can only be verified manually by the founder on a real device (see `05-browser-results.md`).

## Automated E2E test — text mode

Delegated to the frontend testing agent immediately after this document.

Expected assertions:

- Sign in as `qa+clerk_test@notcookedjobs.dev` via Clerk testing token.
- Land on `/interview`.
- Setup phase renders the `VoiceDiagnosticsPanel` with the correct verdict for the Playwright browser.
- Choose type = Behavioural, target = Customer Success Manager, difficulty = medium, count = 3, tap **Start voice interview**.
- Welcome phase renders with Nova brief + "I'm ready — begin" button.
- Tap **Use text instead** to switch to text mode (Playwright cannot produce real audio).
- Live phase advances through all 3 questions. Enter one plausible answer for each. Submit via Enter key.
- Interview auto-completes → Final Report renders with:
  - Readiness ring (numeric %)
  - Readiness tier badge
  - 10 dimension cards
  - Strengths + Areas-to-Improve panels
  - Coaching Plan (optional)
  - Next Session Recommendation (optional)
  - Confidence booster quote (optional)

## Voice-mode verification (manual, founder)

On any Chrome / Edge / Safari 14.5+ device:

1. Open `/mic-test`, tap **Request mic permission**, tap **Start recording**, speak, tap **Stop**. Confirm transcript captures the speech.
2. If ✅ verdict: open `/interview`, run the same journey with voice.
3. If ⚠ verdict: follow the remediation (grant permission / switch browser). Return to step 1.

## Evidence to be collected

During the automated test run:

- Screenshot of each phase (setup, welcome, live × 3 questions, final report).
- `console.log` output — confirm no unhandled errors.
- Network log — confirm `/api/interview/start`, `/api/interview/:id/evaluate` × 3, `/api/interview/:id/complete` all return 200.
- Response body of the final report — confirm `readiness_score`, `dimensions`, `top_strengths`, `top_gaps` are all populated.

See `07-production-readiness.md` for the acceptance verdict.
