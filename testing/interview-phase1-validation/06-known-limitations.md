# Phase 1 · Known Limitations

Documented honestly to set correct expectations.

## 1. Firefox has no SpeechRecognition

Mozilla has never shipped `SpeechRecognition`. Our code detects this and:

- Shows a red "Browser does not support Web Speech Recognition" banner with the recommendation to use Chrome/Edge/Safari 14.5+.
- Text-mode input is offered as a full fallback.

Nothing further can be done at the browser-native layer. If we later need Firefox support, the ONLY path is a server-side transcription fallback (MediaRecorder → Whisper).

## 2. Chrome/Edge require internet

`SpeechRecognition` in Chrome/Edge uses Google's cloud service. If the user is offline, they will see `network` error → toast: "Speech recognition needs internet — check your connection." There is no offline fallback.

## 3. iOS Safari user-gesture rule

iOS Safari only permits recognition when started from a user gesture. Our mic button click satisfies that. HOWEVER: if the auto-start 3.5-second fallback fires (because TTS didn't play), iOS Safari **may** reject the recognition. To mitigate: the user simply taps the mic manually — which is always visible.

## 4. In-app browsers (Instagram / WeChat)

WebViews inside social apps often strip out Web Speech APIs. Our diagnostic tells the user to "Open in the system browser". This is a webview limitation, not our code.

## 5. CI cannot verify actual transcription

Playwright's Chromium can invoke `.start()` and fire lifecycle events but cannot produce transcripts from silence. Our automated tests therefore verify:

- The full text-mode journey works E2E (Q1 → Q2 → Q3 → report).
- The voice code path is invoked without throwing.
- The diagnostic banner shows the correct verdict for the sandbox environment.
- Error banner surfaces when permission is denied by policy.

Actual voice recognition is verified manually on a real device by the founder.

## 6. What we do NOT claim

- We do NOT claim that all browsers work perfectly.
- We do NOT claim zero failures.
- We DO claim that every failure is now surfaced to the user with a human-readable reason and a specific remediation.

## 7. Phase 2 trigger

If Phase 1 in the wild (founder + 5-10 beta users) shows that > 20 % of interview sessions cannot complete via voice on a supported browser, we will implement the MediaRecorder + Whisper server-side fallback as a secondary tier (never a primary replacement). Until then, Phase 1 stands.
