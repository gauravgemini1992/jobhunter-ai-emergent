# Phase 1 · Root-Cause Analysis — Voice Interview Failure

**Date:** 2026-08-15
**Trigger:** User reported "mic doesn't work anywhere on production" despite full voice-first redesign. Even the standalone `/mic-test` diagnostic page did not present a working recording flow on the user's environment. User firmly rejected a Whisper-fallback architecture pivot and demanded fixes to the browser-native SpeechRecognition path.

## 1. Symptoms Observed

1. User taps microphone → nothing perceptible happens.
2. No error toast, no waveform, no permission dialog for some cases.
3. Diagnostic page (`/mic-test`) did not clearly show why the mic was blocked.
4. Nova would speak the question aloud but no answer was ever captured.

## 2. Bugs Identified in the Existing Code

### Bug A — Silent error swallowing (P0)
**File:** `app/(dashboard)/interview/page.jsx`, function `startMic`.
**Code before fix:**
```js
voice.startListen({...}).catch((err) => toast.error(...))
```
**Problem:** `voice.startListen` is `async` and *never rejects*. All errors (mic-permission-denied, InvalidStateError, no-speech, network) are delivered via the `onError` callback — which was NOT passed in. Consequently the `.catch` block never fired and the user never saw an error message when the mic failed to start.
**Impact:** 100 % of mic failures were silent for the end user.

### Bug B — Auto-start gate too strict (P0)
**File:** `app/(dashboard)/interview/page.jsx`, LivePhase auto-start `useEffect`.
**Code before fix:**
```js
const shouldAutoStart = wasSpeakingRef.current || voice.isMuted || !voice.canSpeak
if (!shouldAutoStart) return
```
**Problem:** The gate required Nova's TTS to observably have started (`wasSpeakingRef.current === true`). If TTS was silently blocked (device muted, OS autoplay policy, network glitch) the mic **never** auto-started. Users on muted laptops or non-Chrome browsers had to click the mic manually with no visible indicator.
**Impact:** Interview flow silently stalled after Nova asked question 1.

### Bug C — `startMic` / `stopMic` not memoized (P1)
**File:** `app/(dashboard)/interview/page.jsx`.
**Problem:** Recreated on every render. LivePhase's auto-start `useEffect` had `startMic` in its dependency array, so it re-ran on every render, cancelling and rescheduling its own 700ms timer.
**Impact:** Race conditions, aborted timers, occasional missed auto-starts.

### Bug D — TTS/STT race condition (P1)
**File:** `packages/voice/browser-provider.js`, `listen()`.
**Problem:** `rec.start()` was called immediately after `speechSynthesis.cancel()`. Chrome/Edge sometimes throw `InvalidStateError` because the audio device is still held by the cancelled utterance for a few ms.
**Impact:** Intermittent "nothing happens" symptom on Chrome/Edge.

### Bug E — `skipPermissionCheck: true` broke iOS user-gesture chain (P1)
**File:** `app/(dashboard)/interview/page.jsx`.
**Problem:** `beginQuestioning` grabbed the mic permission inside a click handler and set `micGrantedRef.current = true`. Auto-start then passed `skipPermissionCheck: true`. However the mic was invoked inside a `setTimeout(..., 700)` which loses the user-gesture context iOS Safari requires. Skipping the getUserMedia call didn't preserve gesture — it just hid the failure.
**Impact:** iOS mic auto-start silently failed.

### Bug F — No inline diagnostics on `/interview` (P1)
**Problem:** A user whose browser cannot support SpeechRecognition (Firefox, some Android WebViews) sees only a generic "Voice unsupported" badge. No actionable guidance.
**Impact:** Users had no idea why voice didn't work.

### Bug G — Poor error message vocabulary
**Problem:** All SpeechRecognition errors surfaced as `Error('speech-recognition-failed')`. Codes like `network`, `no-speech`, `service-not-allowed`, `audio-capture` were lost.
**Impact:** Even when errors were shown, they weren't actionable.

## 3. Root Cause Summary

Browser-native SpeechRecognition **can** work on all major supported browsers (Chrome, Edge, Safari 14.5+). The observed failures were caused by our **application code**, not by a fundamental limitation of the Web Speech API:

1. Errors were being thrown into a `.catch` that never fires (Bug A) — the user saw nothing.
2. Auto-start required conditions that couldn't be met on many devices (Bug B).
3. Race conditions on cancel/start (Bug D) intermittently threw `InvalidStateError`.
4. iOS gesture handoff was broken (Bug E).

**Conclusion:** The architecture is sound. The implementation had 7 fixable bugs. Phase 1 fixes all 7 without changing architecture.
