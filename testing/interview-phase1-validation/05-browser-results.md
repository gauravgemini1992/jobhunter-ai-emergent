# Phase 1 · Browser Compatibility Matrix

**Approach:** Rather than claim untested browser support, we document exactly what the browser-native Web Speech API is *known* to do on each browser and what our Phase 1 code protects against.

| Browser + OS | SR available | getUserMedia | TTS | Notes | Verdict |
|---|---|---|---|---|---|
| Chrome (desktop, any OS) v.90+ | ✅ webkit prefix | ✅ | ✅ | Full support. Requires HTTPS. Uses Google's cloud service. | ✅ Fully supported |
| Edge (desktop) v.90+ | ✅ webkit prefix | ✅ | ✅ | Same engine as Chrome, same behaviour. | ✅ Fully supported |
| Safari (macOS 14+) | ✅ webkit prefix | ✅ | ✅ | Since 14.5. Uses Apple's cloud service. | ✅ Fully supported |
| Safari (iOS 14.5+) | ✅ webkit prefix | ✅ | ✅ | Requires mic call inside a user gesture; our mic button click satisfies that. | ✅ Fully supported |
| Chrome (Android) | ✅ webkit prefix | ✅ | ✅ | Works on modern Android 8+. | ✅ Fully supported |
| Firefox (any OS) | ❌ | ✅ | ✅ | Mozilla has never shipped SpeechRecognition. Users get an actionable message telling them to use Chrome/Edge or switch to text mode. | ⚠ Partial (TTS only) |
| Samsung Internet | ✅ webkit prefix | ✅ | ✅ | Same as Chrome-Android. | ✅ Fully supported |
| In-app WebViews (WeChat, Instagram, etc.) | ⚠ Sometimes stripped | ⚠ | ⚠ | Highly variable. Our diagnostic surfaces the exact missing API and the verdict text tells them to open in the system browser. | ❌ or ⚠ depending |

## Playwright / CI browsers

**Chromium in Playwright:** SpeechRecognition constructor exists but produces no transcripts because there is no real audio input. All lifecycle events still fire (`onstart` → `onend`) so we can verify the code path without asserting transcript content. TTS is silent (no audio device). `getUserMedia` requires the `--use-fake-ui-for-media-stream` launch flag; without it, `permissionState = denied` — which our new diagnostic correctly reports.

## What Phase 1 guarantees regardless of browser

1. If SR is absent → the diagnostic banner tells the user WHY, and text mode is offered.
2. If getUserMedia is absent → the diagnostic banner tells the user WHY.
3. If permission is denied → a red banner with the exact remediation instruction is shown.
4. If TTS is silent → the mic still auto-starts (thanks to the 3.5 s fallback timer).
5. If the recognition service is unreachable → the user sees a toast with the exact error code.
6. In every case → the user can either fix the environment or fall back to typing.

No silent failures. Every failure is visible AND actionable.
