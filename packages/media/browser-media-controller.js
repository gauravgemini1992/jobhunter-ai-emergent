// Phase B — Browser Media Controller (Microphone + Camera Foundation).
//
// This is the SINGLE owner of raw `getUserMedia`/`enumerateDevices` access for
// the future interview media pipeline. It intentionally mirrors the contract
// shape already established by packages/voice/browser-provider.js and
// packages/video/browser-video-provider.js (same discipline: a provider
// object, capabilities()/isSupported(), zero framework coupling) so swapping
// or extending providers later stays a configuration change, not a rewrite.
//
// Why a NEW file instead of extending packages/video/browser-video-provider.js:
// that file is Phase 9's already-shipped, already-tested, already-regression-
// guarded "video presence" layer for the live /interview page (System 1). It
// has a passing Playwright test asserting it NEVER constructs a MediaRecorder,
// and the interview page depends on its exact current shape. Phase B's job is
// to build the FOUNDATION future phases (screen share, recording,
// transcription) will extend — bolting that onto the existing, narrower
// "presence-only" provider would risk regressing a working, tested surface
// for a concern (device-disconnect detection, a richer permission state
// machine, mic-activity indication) that provider was never asked to own.
// This file supersedes browser-video-provider.js as the FOUNDATION for new
// work; the older file is untouched and keeps serving /interview exactly as
// it does today.
//
// ZERO recording, ZERO upload. There is no MediaRecorder and no network call
// anywhere in this file — deliberately, matching Phase 9's precedent.
//
// UPDATE — Phase C: this file now also owns real screen capture via
// `requestScreenShare()` (navigator.mediaDevices.getDisplayMedia()), added as
// a new method on this SAME contract exactly as originally planned (see that
// method's own doc comment below) — not a parallel screen-share module, and
// still zero recording/upload/storage/third-party media vendor. Phase D
// (real recording) remains the earliest a MediaRecorder or any upload path
// could be added.
//
// Contract:
//   controller.capabilities()                → { canGetMedia, canEnumerateDevices, canQueryPermissions, canShareScreen, secureContext }
//   controller.isSupported()                 → boolean
//   controller.queryPermission(name)         → Promise<'granted'|'denied'|'prompt'|'unavailable'>
//                                               ('microphone'|'camera'; NEVER fakes a state —
//                                               returns 'unavailable' when the browser can't tell us)
//   controller.watchPermission(name, onChange) → { stop() }  (Permissions API onchange, where supported)
//   controller.requestAccess({ video?, audio?, videoDeviceId?, audioDeviceId? })
//                                             → Promise<{ stream, videoTrack, audioTrack }>  (throws typed errors)
//   controller.listDevices()                 → Promise<{ cameras: [...], microphones: [...] }>
//   controller.stopStream(stream)            → void  (stops every track)
//   controller.attachLevelMeter(stream, onLevel) → { stop() }  (RMS mic level, 0-100, ~10x/sec)
//   controller.watchTrackEnded(track, onEnded)   → { stop() }  (fires when a track ends for ANY
//                                                    reason — device unplugged, permission revoked,
//                                                    OS-level device conflict — never faked)
//   controller.watchDeviceChange(onChange)       → { stop() }  (navigator.mediaDevices 'devicechange')
//   controller.requestScreenShare({ audio? })    → Promise<{ stream, screenTrack }>  (Phase C — throws
//                                                    typed errors; see requestScreenShare's own doc
//                                                    comment below for the getDisplayMedia() contract)

function hasWindow() { return typeof window !== 'undefined' }
function hasMediaDevices() { return hasWindow() && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) }
function hasEnumerate() { return hasWindow() && !!(navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) }
function hasPermissionsApi() { return hasWindow() && !!navigator.permissions?.query }
function hasDisplayMedia() { return hasWindow() && !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) }

// ────────────────────────────────────────────────────────────────
// Human-readable translation for getUserMedia error names. Same spirit (and
// largely the same mapping) as browser-video-provider.js's translateMediaError
// — kept as a sibling copy rather than a shared import so this file has no
// dependency on the Phase-9-specific module described above.
// See: https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#exceptions
// ────────────────────────────────────────────────────────────────
export function translateMediaError(name) {
  const n = String(name || '').toLowerCase()
  if (n === 'notallowederror' || n === 'permissiondeniederror' || n === 'securityerror') return 'Permission was denied. Click the camera/microphone icon in your browser\'s address bar → Allow, then retry.'
  if (n === 'notfounderror' || n === 'devicesnotfounderror') return 'No camera or microphone was found. Connect a device and retry.'
  if (n === 'notreadableerror' || n === 'trackstarterror') return 'Your camera or microphone is already in use by another app (Zoom, Teams, another tab). Close it and retry.'
  if (n === 'overconstrainederror' || n === 'constraintnotsatisfiederror') return 'The selected camera or microphone doesn\'t support the requested settings. Try a different device.'
  if (n === 'abortederror') return 'Setup was interrupted. Please retry.'
  if (n === 'typeerror') return 'This browser cannot access camera/microphone in this context (must be HTTPS or localhost).'
  return `Could not access your camera/microphone (${name || 'unknown error'}). Try reloading the page.`
}

// Classifies a getUserMedia rejection into one of the four "problem" buckets
// the Media Controller's permission state machine understands. Kept as a
// pure function (no state) so hooks/useMediaController.js can reuse it for
// its own PermissionState transitions without re-deriving the mapping.
export function classifyMediaError(err) {
  const name = err?.name || err?.code || 'unknown'
  const n = String(name).toLowerCase()
  if (n === 'notallowederror' || n === 'permissiondeniederror' || n === 'securityerror') return 'denied'
  if (n === 'notfounderror' || n === 'devicesnotfounderror') return 'unavailable'
  return 'error'
}

// ────────────────────────────────────────────────────────────────
// Phase C — getDisplayMedia() error translation/classification.
//
// IMPORTANT, stated honestly: per the Screen Capture spec, the browser does
// NOT distinguish "the user explicitly clicked Block/Deny" from "the user
// closed the native picker without choosing anything" — BOTH surface as the
// exact same `NotAllowedError`. There is no reliable way to tell "denied"
// apart from "cancelled" from the rejection alone, in any browser. Code that
// needs to react to this (the hook, the UI) must treat NotAllowedError as a
// single "not sharing right now" outcome and use the SAME neutral copy for
// both — never claim to know which one happened.
// See: https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia#exceptions
// ────────────────────────────────────────────────────────────────
export function translateScreenShareError(name) {
  const n = String(name || '').toLowerCase()
  if (n === 'notallowederror' || n === 'permissiondeniederror' || n === 'securityerror') return 'Screen sharing was cancelled. Start sharing again to continue.'
  if (n === 'notfounderror') return 'No shareable screen, window, or tab was found.'
  if (n === 'notreadableerror') return 'Could not capture the screen — it may be blocked by another app. Try again.'
  if (n === 'invalidstateerror') return 'Screen sharing isn\'t available right now. Try again in a moment.'
  if (n === 'abortederror') return 'Screen sharing setup was interrupted. Please retry.'
  if (n === 'typeerror') return 'This browser cannot share your screen in this context (must be HTTPS or localhost).'
  return `Could not start screen sharing (${name || 'unknown error'}). Try again.`
}

export function classifyScreenShareError(err) {
  const name = err?.name || err?.code || 'unknown'
  const n = String(name).toLowerCase()
  if (n === 'notallowederror' || n === 'permissiondeniederror' || n === 'securityerror') return 'denied'
  if (n === 'notfounderror') return 'unavailable'
  return 'error'
}

export function createBrowserMediaController() {
  const controller = {
    name: 'browser',

    capabilities() {
      return {
        provider: 'browser',
        canGetMedia: hasMediaDevices(),
        canEnumerateDevices: hasEnumerate(),
        canQueryPermissions: hasPermissionsApi(),
        canShareScreen: hasDisplayMedia(),
        secureContext: hasWindow() ? !!window.isSecureContext : false,
        free: true,
      }
    },

    isSupported() {
      return hasMediaDevices()
    },

    // Best-effort, NEVER-faked permission read. Returns 'unavailable' (not
    // 'denied' and not 'granted') whenever the browser genuinely cannot tell
    // us — e.g. Safari/Firefox versions that don't expose 'camera'/
    // 'microphone' to navigator.permissions.query. Callers must treat
    // 'unavailable' as "ask requestAccess() to find out", never as a denial.
    async queryPermission(name) {
      if (!hasPermissionsApi()) return 'unavailable'
      try {
        const status = await navigator.permissions.query({ name })
        return status.state // 'granted' | 'denied' | 'prompt'
      } catch {
        return 'unavailable'
      }
    },

    watchPermission(name, onChange) {
      if (!hasPermissionsApi()) return { stop() {} }
      let status = null
      navigator.permissions.query({ name }).then((s) => {
        status = s
        status.onchange = () => onChange?.(status.state)
      }).catch(() => {})
      return { stop() { try { if (status) status.onchange = null } catch {} } }
    },

    async requestAccess({ videoDeviceId, audioDeviceId, video = true, audio = true } = {}) {
      if (!hasMediaDevices()) {
        const e = new Error('media-devices-unavailable')
        e.code = 'unsupported'
        e.userMessage = 'Your browser does not support camera/microphone access. Use a recent Chrome, Edge, Firefox, or Safari.'
        throw e
      }
      const constraints = {
        video: video ? (videoDeviceId ? { deviceId: { exact: videoDeviceId } } : true) : false,
        audio: audio ? (audioDeviceId ? { deviceId: { exact: audioDeviceId } } : true) : false,
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints)
        return {
          stream,
          videoTrack: stream.getVideoTracks?.()[0] || null,
          audioTrack: stream.getAudioTracks?.()[0] || null,
        }
      } catch (err) {
        const e = new Error(err?.name || 'getUserMedia-failed')
        e.code = err?.name || 'unknown'
        e.cause = err
        e.userMessage = translateMediaError(err?.name)
        throw e
      }
    },

    // Device labels only populate after a permission grant in this origin —
    // callers should call this again after requestAccess() resolves.
    async listDevices() {
      if (!hasEnumerate()) return { cameras: [], microphones: [] }
      const all = await navigator.mediaDevices.enumerateDevices()
      const cameras = all.filter((d) => d.kind === 'videoinput').map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }))
      const microphones = all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` }))
      return { cameras, microphones }
    },

    stopStream(stream) {
      try { stream?.getTracks?.().forEach((t) => t.stop()) } catch {}
    },

    // Live mic-level meter. A DEVICE/VOLUME indicator only — it measures RMS
    // amplitude of the raw audio track, nothing more. It is NOT speech
    // detection, NOT a voice-activity detector, and must never be presented
    // as either; a loud room tone or a bump of the desk will register as
    // "level" exactly the same as speech. UI built on this must only ever
    // claim "the microphone is picking up sound," never "the candidate is
    // speaking." Creates its own AudioContext tap; never touches
    // SpeechRecognition's internal stream; captures/stores nothing.
    attachLevelMeter(stream, onLevel) {
      if (!hasWindow() || !stream?.getAudioTracks?.().length) return { stop() {} }
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      if (!AudioCtx) return { stop() {} }
      let ctx, source, analyser, raf, stopped = false
      try {
        ctx = new AudioCtx()
        source = ctx.createMediaStreamSource(stream)
        analyser = ctx.createAnalyser()
        analyser.fftSize = 512
        source.connect(analyser)
        const data = new Uint8Array(analyser.frequencyBinCount)
        const tick = () => {
          if (stopped) return
          analyser.getByteTimeDomainData(data)
          let sumSquares = 0
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128
            sumSquares += v * v
          }
          const rms = Math.sqrt(sumSquares / data.length)
          const level = Math.min(100, Math.round(rms * 100 * 3.2))
          onLevel?.(level)
          raf = window.requestAnimationFrame(tick)
        }
        raf = window.requestAnimationFrame(tick)
      } catch {
        return { stop() {} }
      }
      return {
        stop() {
          stopped = true
          try { if (raf) window.cancelAnimationFrame(raf) } catch {}
          try { source?.disconnect() } catch {}
          try { analyser?.disconnect() } catch {}
          try { ctx?.close() } catch {}
        },
      }
    },

    // NEW for Phase B — device-failure / disconnect detection. Browsers fire
    // `ended` on a MediaStreamTrack when: the user unplugs the device, the OS
    // revokes the permission mid-session, or another process forcibly takes
    // the device. This was a real, confirmed gap in the existing Phase 9
    // video-presence layer (it never listens for this). Never assume a track
    // is alive just because we once got a stream — always trust `readyState`.
    watchTrackEnded(track, onEnded) {
      if (!track) return { stop() {} }
      const handler = () => onEnded?.(track)
      track.addEventListener('ended', handler)
      return { stop() { try { track.removeEventListener('ended', handler) } catch {} } }
    },

    // NEW for Phase B — device list change detection (device plugged in,
    // unplugged, or OS default changed). Does not by itself prove the
    // ACTIVE stream died (that's watchTrackEnded's job) — this is for
    // keeping the device picker honest and prompting a re-enumeration.
    watchDeviceChange(onChange) {
      if (!hasEnumerate() || !navigator.mediaDevices.addEventListener) return { stop() {} }
      const handler = () => onChange?.()
      navigator.mediaDevices.addEventListener('devicechange', handler)
      return { stop() { try { navigator.mediaDevices.removeEventListener('devicechange', handler) } catch {} } }
    },

    // ────────────────────────────────────────────────────────────────
    // Phase C — real screen sharing. Same shape/discipline as requestAccess()
    // above: a typed-error-throwing method that returns the raw stream/track
    // so the caller (hooks/useMediaController.js) owns all state. Reuses
    // stopStream() and watchTrackEnded() as-is — no parallel screen-share
    // module, no separate stop/cleanup path.
    //
    // `audio` defaults to false deliberately (§6 of the Phase C directive):
    // requesting system/tab audio changes the OS-level picker's behavior and
    // browser support for it is inconsistent — establishing reliable video
    // capture comes first. A future phase can pass `audio: true` without any
    // change here.
    //
    // ZERO recording: this returns a live MediaStream only. There is still no
    // MediaRecorder, no upload, and no network call anywhere in this file.
    async requestScreenShare({ audio = false } = {}) {
      if (!hasDisplayMedia()) {
        const e = new Error('display-media-unavailable')
        e.code = 'unsupported'
        e.userMessage = 'Your browser does not support screen sharing. Use a recent desktop Chrome or Edge.'
        throw e
      }
      try {
        // `video: true` (rather than a constrained object) deliberately
        // leaves source selection (entire screen / window / browser tab)
        // entirely to the browser's own native picker — see this file's
        // header and the hook's doc comment for why we never attempt to
        // build a custom source picker.
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio })
        return {
          stream,
          screenTrack: stream.getVideoTracks?.()[0] || null,
        }
      } catch (err) {
        const e = new Error(err?.name || 'getDisplayMedia-failed')
        e.code = err?.name || 'unknown'
        e.cause = err
        e.userMessage = translateScreenShareError(err?.name)
        throw e
      }
    },
  }

  return controller
}

let _singleton = null
export function getBrowserMediaController() {
  if (_singleton) return _singleton
  _singleton = createBrowserMediaController()
  return _singleton
}
