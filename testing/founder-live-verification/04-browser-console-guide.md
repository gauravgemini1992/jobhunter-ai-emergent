# 04 · Browser Console Guide

How to open DevTools, what to filter, and what to copy when reporting a failure.

---

## Opening DevTools

- **Mac (Chrome/Edge):** `Cmd + Opt + I`
- **Windows/Linux (Chrome/Edge):** `F12` or `Ctrl + Shift + I`
- **Safari macOS:** Enable via `Preferences → Advanced → Show Develop menu`, then `Cmd + Opt + I`
- **iPhone Safari:** Connect to a Mac via USB, enable Web Inspector on iPhone (`Settings → Safari → Advanced`), then open the Mac Safari `Develop` menu → your iPhone → the tab

---

## Panels To Use

### Console
Captures all `console.log`, `console.warn`, `console.error` and uncaught exceptions.

**Filter tips:**
- Click the filter dropdown → check only **Errors** and **Warnings** to reduce noise
- Use the filter box (top of the panel) to search: type `nova` to see all Nova-tagged logs, `voice` for voice hook logs, `Interview` for the page component

### Network
Captures every HTTP request the page makes.

**Setup:**
- Check **Preserve log** so requests persist across navigations (Chrome: top-left of Network panel)
- Filter to **XHR/Fetch** to hide static assets
- Look for `/api/interview/*`, `/api/nova/*`, `/sign-in?__clerk_*` requests

### Application
- **Storage → Cookies → notcookedjobs.com** — verify `__clerk_*` cookies are present when signed in
- **Storage → Local Storage** — Nova stores tour progress here as `nova.tour.dashboard-v3`

---

## Things To Copy When Reporting A Bug

1. **All red errors from Console** — right-click → "Copy stack trace" or select-all + copy
2. **The failing Network request:**
   - Right-click the row → **Copy → Copy as fetch** (gives us a reproducible curl-equivalent)
   - Also copy the **Response** tab body if the response is JSON
3. **Timestamp** — the exact time you saw the error (helps correlate with server logs)
4. **Browser + version + OS** — Chrome version can be found in `chrome://version/`
5. **Screenshot of the visible UI at the moment of failure**

---

## Specific Log Signals For The Voice Interview

| Log/Event | What It Means |
|---|---|
| `nova_voice_started { mode: "continuous" }` | `startListen` was invoked. |
| `nova_voice_permission_denied` | User denied the mic OR system-level block. See `03-debug-guide.md` § Step 6. |
| `nova_voice_recognition_failed { message: "..." }` | Speech recognition threw. Common reasons: `no-speech`, `network`, `service-not-allowed`. |
| `nova_voice_completed { duration_ms, chars }` | Session ended cleanly. |
| `NotAllowedError: Permission denied` | User blocked the mic. |
| `NotFoundError: Requested device not found` | No mic hardware. |
| Uncaught (in promise) TypeError | React state bug — screenshot + copy full trace. |

---

## Handy Console Commands (paste in Console to inspect state manually)

**Check whether SpeechRecognition is available:**
```js
!!(window.SpeechRecognition || window.webkitSpeechRecognition)
```

**Check whether Speech Synthesis is available:**
```js
!!window.speechSynthesis
```

**List available TTS voices (before Nova speaks the first time this may be empty):**
```js
speechSynthesis.getVoices().map(v => v.name)
```

**Force-check mic permission status (Chrome):**
```js
navigator.permissions.query({ name: 'microphone' }).then(p => console.log(p.state))
// → 'granted' | 'prompt' | 'denied'
```

**Test TTS directly (should hear Nova speak):**
```js
speechSynthesis.speak(new SpeechSynthesisUtterance('Hello from Nova.'))
```

**Test mic access directly (should trigger permission dialog):**
```js
navigator.mediaDevices.getUserMedia({ audio: true }).then(s => { console.log('OK'); s.getTracks().forEach(t => t.stop()) }).catch(e => console.error(e))
```
