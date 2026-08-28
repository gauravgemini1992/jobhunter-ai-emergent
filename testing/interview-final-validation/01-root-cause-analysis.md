# 01 — Root Cause Analysis: Voice Interview Was Broken

**Date:** 2026-08-15  
**Analyst:** Main Agent  
**Trigger:** User report on production — "tap mic doesn't work and doesn't record, why is there a text box"

---

## Symptoms Reported (Production, notcookedjobs.com/interview)
1. Tap on mic button did nothing — no permission prompt, no recording
2. A visible "YOUR ANSWER / Tap the mic below to answer with your voice" panel that looked like a textbox
3. Voice interview was effectively unusable

## Investigation Method
Code-level trace of the entire voice pipeline (onClick → recognition init → transcript → evaluate → follow-up → next → report) plus a controlled end-to-end backend run and a Playwright text-mode UI run.

---

## Root Causes (Real, Not Hypothetical)

### RC-1 — SpeechRecognition.start() silently fails without a prior getUserMedia grant
**Location:** `/app/packages/voice/browser-provider.js` → `listen()` → `rec.start()`  
**Symptom:** Chrome (production, HTTPS) does NOT reliably show a mic permission dialog when `SpeechRecognition.start()` is called cold. Without a prior `audio` grant for the origin, `start()` triggers `onerror` with `error='not-allowed'` asynchronously; the user never sees the permission dialog.  
**Fix:** In `useNovaVoice.startListen()`, request `navigator.mediaDevices.getUserMedia({ audio: true })` BEFORE calling `provider.listen()`. This forces the browser to show the permission dialog on first click. The audio stream is stopped immediately after the grant; SpeechRecognition then opens its own stream with the now-granted permission.

### RC-2 — Transcript double/triple accumulation
**Location:** `/app/app/(dashboard)/interview/page.jsx` → `startMic()`  
**Symptom:** The browser provider passes the CUMULATIVE final buffer to `onFinal` every time a new final result arrives. The page was appending: `setTranscript(cur ? cur + ' ' + f : f)` — which duplicated text with each callback.  
**Fix:** `onFinal: (f) => setTranscript(f || '')` — overwrite, not append.

### RC-3 — Partial callback wiped finalized transcript
**Location:** Same file  
**Symptom:** `onPartial: (p) => setTranscript(p)` overwrote the transcript with just the interim result. Any pause mid-sentence caused the previous finalized text to be replaced by the new interim.  
**Fix:** `onPartial: (_p) => {}` — no state write. Interim results live in `voice.partial` and render as italic text following `transcript`.

### RC-4 — Auto-start-mic race with Nova TTS
**Location:** `LivePhase` component effect  
**Symptom:** On question change, `isSpeaking` was briefly false before TTS actually started. Effect saw "not speaking" → auto-started the mic → mic captured Nova's own TTS output as user speech.  
**Fix:** Added `wasSpeakingRef` — only auto-start the mic if we've observed at least one `isSpeaking === true` transition since the question changed, or if voice is muted / TTS unavailable.

### RC-5 — The "textbox" was actually the transcript display container
**Location:** Old `LivePhase` design  
**Symptom:** The transcript container had a border, a "YOUR ANSWER" label, and placeholder-like text "Tap the mic below to answer with your voice". Users perceived it as a form field.  
**Fix:** Deleted the bordered GlassCard entirely. Replaced with a big Nova avatar (glow ring when speaking, waveform when listening), question as flowing text, transcript as flowing text with no border/label/placeholder. Text mode (opt-in) renders a slim underlined input, not a full textbox.

### RC-6 — Submit button + per-question evaluation UI broke conversational feel
**Location:** Same file  
**Symptom:** User had to tap Submit after each question; loading UI between questions interrupted the flow.  
**Fix:** Removed Submit from the primary flow. Added silence-based auto-submit at 2.5s of no new partial/final speech with ≥8 chars captured.

### RC-7 (script bug, not product) — Interview sanity pre-deploy check false positive
Documented and fixed in the deployment safety suite work.

---

## Post-Fix Verification

| Layer | Method | Result |
|---|---|---|
| Backend engine | `deep_testing_backend_nextjs` — real HTTP calls end-to-end | 7/7 PASS |
| Frontend UI text-mode E2E | `deep_testing_frontend_nextjs` — real Playwright execution | 17/18 PASS |
| Follow-up firing | Real DOM inspection after weak answer | ✅ Confirmed |
| Report dimensions | Real DOM text-content check | ✅ 15/15 elements found |
| Console errors | Playwright page.on('console') capture | Zero |
| Real microphone hardware | — | Unable to verify (headless Chromium limitation) |

---

## Confidence That RC-1 Actually Fixes the Mic in Production
We cannot exercise real mic hardware in headless Chromium, but:
- The bug pattern (SpeechRecognition without prior getUserMedia grant) is well documented and matches the user's exact symptom.
- The fix uses the standard WebRTC path: `getUserMedia` MUST trigger the browser's permission dialog on first call to a new origin.
- After grant, `SpeechRecognition.start()` inherits the permission and records normally.
- If the origin was previously blocked, the user must unblock via browser settings — documented in the finish summary.

---

## Regression Prevention (Automated)
- `/app/testing/regression/legacy-assistant-refs.sh` — legacy assistant refs
- `/app/scripts/pre-deploy/03-dead-routes.sh` — dead links
- `/app/scripts/pre-deploy/04-nova-boundary.sh` — Nova auth boundary
- `/app/scripts/pre-deploy/05-interview-sanity.sh` — interview engine invariants
- Post-deploy smoke: `/app/scripts/post-deploy/smoke.sh` catches Nova-orb leaks + auth-guard regressions at runtime
