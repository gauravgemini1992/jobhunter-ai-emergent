# Phase 1 · Mic Diagnostic Utility (`/mic-test`)

Rebuilt from scratch to be a complete diagnostic suite. Zero dependencies on Nova / interview code. Works standalone.

## What it verifies

| # | Check | Detail |
|---|-------|--------|
| 1 | Browser | Auto-detected from UA string |
| 2 | Operating System | Auto-detected from UA string |
| 3 | Origin | `location.origin` |
| 4 | Secure context | `window.isSecureContext` |
| 5 | `SpeechRecognition` | Presence of the W3C standard constructor |
| 6 | `webkitSpeechRecognition` | Presence of the Chrome-vendor prefix |
| 7 | Selected SR constructor | Which one we actually use |
| 8 | `getUserMedia` | `navigator.mediaDevices.getUserMedia` presence |
| 9 | `speechSynthesis` | `window.speechSynthesis` presence |
| 10 | Selected voice | Chosen after `voiceschanged` fires |
| 11 | Mic permission state | `navigator.permissions.query({name:'microphone'})` |
| 12 | onstart latency | ms between `.start()` call and `onstart` fire |
| 13 | First onresult latency | ms until the first transcript arrives |
| 14 | TTS latency | ms between `.speak()` call and `onstart` fire |
| 15 | Last error | Latest SR / getUserMedia error code |

## Verdict engine

Displays one of three banners at the top:

- **✅ Fully Supported** — All APIs present, permission granted or promptable, browser recognized.
- **⚠ Partially Supported** — Some APIs missing OR permission denied OR Firefox (no SR).
- **❌ Unsupported** — Insecure context, no SR constructor, or `getUserMedia` missing.

Each verdict is accompanied by a plain-English reason and remediation hint.

## Actions available

1. **Request mic permission** — calls `getUserMedia({audio:true})`, logs grant/deny and every track's `kind/label/readyState`.
2. **Start recording** — instantiates SpeechRecognition, wires every lifecycle event (`onaudiostart`, `onsoundstart`, `onspeechstart`, `onresult`, `onspeechend`, `onsoundend`, `onaudioend`, `onnomatch`, `onerror`, `onend`) and logs each with ms-precision timestamps.
3. **Stop recording** — clean `.stop()`.
4. **Test TTS** — plays a Nova sentence and records latency.
5. **Copy diagnostic** — copies a fully-formatted diagnostic dump to clipboard, ready to paste into support.

## Screenshot proof

See `mic-test-diagnostic.jpeg` in this directory. Rendered in Chrome/Linux (Playwright sandbox with mic denied by policy) — verdict correctly shows ⚠ **Blocked by permission** with the exact reason and remediation.

## How this closes the diagnostic gap

Before Phase 1: user reported "no mic options on preview". The old diagnostic page just showed the raw API detection line and 4 buttons. If the browser detected SR but permission was denied by policy, the user had no idea what to do.

After Phase 1: the verdict banner at the very top of the page tells them exactly what's wrong AND what to do about it — permission state, HTTPS state, browser compatibility, and a copy-diagnostic button that packages the full lifecycle log for support.
