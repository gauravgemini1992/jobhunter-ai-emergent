# Phase 1 · Fixes Applied

## Bug A — Silent error swallowing (FIXED)

**File:** `/app/app/(dashboard)/interview/page.jsx`

**Change:** Moved `startMic` / `stopMic` into `useCallback` and pass the `onError` callback into `voice.startListen`. Every failure now toasts a human-readable message and, for terminal failures (unsupported browser, no mic hardware), auto-falls back to text mode.

```js
const startMic = useCallback(() => {
  voice.startListen({
    continuous: true,
    onFinal: (f) => setTranscript(f || ''),
    onError: (err) => {
      const msg = err?.userMessage || err?.message || 'Could not start the microphone.'
      toast.error(msg)
      if (err?.code === 'unsupported' || err?.code === 'audio-capture' || err?.code === 'NotFoundError') {
        setTextMode(true)
      }
    },
  })
}, [voice])
```

## Bug B — Auto-start gate loosened (FIXED)

**File:** `/app/app/(dashboard)/interview/page.jsx`

**Change:** Removed the `wasSpeakingRef` gate. Now:
- If TTS was observed → mic auto-starts 700 ms after `isSpeaking` transitions to false.
- Otherwise → mic auto-starts after a 3.5-second **fallback timer** per question.
- User can always tap the mic manually to skip either delay.

## Bug C — startMic/stopMic memoized (FIXED)

**File:** `/app/app/(dashboard)/interview/page.jsx`

**Change:** Both wrapped in `useCallback([voice])`. The LivePhase auto-start effect no longer re-runs on every render.

## Bug D — TTS/STT race condition (FIXED)

**File:** `/app/packages/voice/browser-provider.js`

**Change:**
1. `listen()` explicitly cancels any pending TTS BEFORE creating the recognition instance.
2. `rec.start()` is invoked via `setTimeout(..., 50)` so the audio device has time to release.
3. Added restart-loop guard (`restartCount < 30`) to prevent infinite reconnection when the SR service is unreachable.

## Bug E — Removed stale skipPermissionCheck (FIXED)

**File:** `/app/app/(dashboard)/interview/page.jsx`

**Change:** No longer pass `skipPermissionCheck: true`. The hook always attempts `getUserMedia` before recognition. This causes the browser to show the permission dialog in the correct user-gesture context (the mic-button click).

## Bug F — Inline diagnostics on /interview (ADDED)

**File:** `/app/app/(dashboard)/interview/page.jsx`

**Change:** Added `VoiceDiagnosticsPanel` inside the SetupPhase card. Shows:
- Secure context (HTTPS)
- SpeechRecognition available (Y/N)
- SpeechSynthesis available (Y/N)
- getUserMedia available (Y/N)
- Live permission state (updates when user grants/denies)
- Green / amber / red verdict banner with actionable text.

Also surfaces a **prominent voice-error banner** at the top of LivePhase whenever `voice.error` is set, with three actions: Retry / Switch to typing / Run diagnostics.

## Bug G — Human-readable error messages (ADDED)

**File:** `/app/packages/voice/browser-provider.js`

**Change:** New `translateRecognitionError(code)` helper. Every `SpeechRecognition` error code now carries a `userMessage` field that tells the user exactly what to do:
- `not-allowed` → "Microphone permission denied. Click the mic icon in your browser's address bar → Allow, then reload the page."
- `service-not-allowed` → "Your browser blocked the speech service. Try a normal Chrome or Edge window."
- `audio-capture` → "No microphone detected."
- `network` → "Speech recognition needs internet."
- `no-speech` → "No speech detected. Speak a little louder."
- `InvalidStateError` → "Recognition already running. Wait a second and retry."

## Additional hardening (bonus)

- The hook's `mic-permission-denied` branch now differentiates NotFoundError / NotReadableError / NotAllowedError with distinct messages.
- The `no-speech` and `aborted` events are silently absorbed inside `listen()` — they are transient and should not surface as user-facing errors.
- The continuous-mode auto-restart is bounded (30 restarts max) to prevent runaway loops if the SR service is unreachable.
