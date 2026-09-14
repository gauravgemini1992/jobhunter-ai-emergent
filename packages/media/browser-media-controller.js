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
// ZERO recording, ZERO upload — was true through Phase C. There is still NO
// network call anywhere in this file (recording is local-only; see Phase D's
// directive §13/§15 — no upload endpoint exists and none is added here).
//
// UPDATE — Phase C: this file also owns real screen capture via
// `requestScreenShare()` (navigator.mediaDevices.getDisplayMedia()), added as
// a new method on this SAME contract exactly as originally planned — not a
// parallel screen-share module.
//
// UPDATE — Phase D: this file now also owns real LOCAL recording via
// `MediaRecorder`, on this SAME contract, as the last of the four capability
// groups the Phase B header originally sketched (microphone / camera /
// screen / recording). No upload, no persistent/cloud storage, no
// third-party media vendor — recording produces an in-memory Blob and a
// short-lived object URL, nothing else. See buildRecordingComposition()'s
// doc comment for the composition strategy per recording mode, and
// composeScreenAndCameraCanvas()'s for why only the camera+screen+mic mode
// needs canvas compositing at all.
//
// Contract:
//   controller.capabilities()                → { canGetMedia, canEnumerateDevices, canQueryPermissions, canShareScreen, canRecord, secureContext }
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
//   controller.isRecordingSupported()            → boolean  (Phase D — window.MediaRecorder exists)
//   controller.getSupportedRecordingMimeType(candidates?) → string | null  (first MediaRecorder.
//                                                    isTypeSupported() match; never hardcoded)
//   controller.buildRecordingComposition({ mode, cameraMicStream, screenStream })
//                                             → { stream, compositionUsed, cleanup() }  (throws a
//                                                    typed 'missing-tracks' error if the mode's
//                                                    required sources aren't active; see its own
//                                                    doc comment for what compositionUsed means)
//   controller.createMediaRecorder(stream, mimeType) → MediaRecorder  (throws typed errors)

function hasWindow() { return typeof window !== 'undefined' }
function hasMediaDevices() { return hasWindow() && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) }
function hasEnumerate() { return hasWindow() && !!(navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) }
function hasPermissionsApi() { return hasWindow() && !!navigator.permissions?.query }
function hasDisplayMedia() { return hasWindow() && !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) }
function hasMediaRecorder() { return hasWindow() && typeof window.MediaRecorder !== 'undefined' }

// Phase D — candidate recording containers/codecs, most-preferred first.
// Chosen at RUNTIME via MediaRecorder.isTypeSupported() (§3 of the
// directive) — never hardcoded/assumed. vp9 first (best compression), vp8
// as the near-universal Chromium/Firefox fallback, then a bare container
// with no codec string, then MP4/H.264 candidates for engines that support
// MediaRecorder but not the WebM container (contemporary Safari, in some
// versions) — UNVERIFIED in this sandbox (Chromium-only; see the Phase D
// report's "Real browser verification" section for exactly what has and
// has not been confirmed).
const RECORDING_MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4;codecs=h264,aac',
  'video/mp4',
]

// Phase E.1 — candidate containers for a SEPARATE, audio-only MediaRecorder
// (see buildRecordingComposition's sibling concept below and hooks/
// useMediaController.js's startRecording(mode, { extractAudio }) for the
// caller). Opus-in-WebM first — the exact same audio codec Phase D's own
// combined recording already negotiates via the candidates above, so this
// introduces no new codec, only a smaller container scope (audio track
// only, via bundleTracks() below — no new track, no new codec, no new
// dependency). Real-browser measurement (scripts/measure-real-audio-
// extraction.mjs, Phase E.1 Step 2) confirmed 'audio/webm;codecs=opus' is
// what a real fake-device Chromium actually picks here.
export const AUDIO_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
]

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
        canRecord: hasMediaRecorder(),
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
        // BUGFIX (2026-09-14) — this doc comment always promised "~10x/sec"
        // (see line 54) but the loop below emitted on every rAF tick
        // (~60x/sec) with no throttle. onLevel drives a React setState
        // (useMediaController's setMicLevel), so an unthrottled 60x/sec
        // emit re-renders the owning page continuously for as long as the
        // stream is live. The sibling copy of this function in
        // packages/video/browser-video-provider.js caused exactly this
        // shape of bug in production (a countdown UI frozen forever because
        // every render tore down and rescheduled its setTimeout before it
        // could fire) — fixing both copies for consistency before this
        // controller's own stream is live for an entire recording session.
        // Keep sampling every frame for a responsive RMS read, but only
        // emit to the caller at the doc-promised ~10x/sec.
        const EMIT_INTERVAL_MS = 100
        let lastEmit = 0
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
          const now = (hasWindow() && window.performance?.now) ? window.performance.now() : Date.now()
          if (now - lastEmit >= EMIT_INTERVAL_MS) {
            lastEmit = now
            onLevel?.(level)
          }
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
    // This returns a live MediaStream only — no upload, no network call.
    // See the Phase D methods below for where MediaRecorder now lives.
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

    // ────────────────────────────────────────────────────────────────
    // Phase D — real local recording. LOCAL ONLY (§13): the result is an
    // in-memory Blob + a short-lived object URL. No upload, no persistent
    // storage, no third-party media vendor — see this file's Phase D header
    // note and the Phase D report's storage-options section for what comes
    // later, deliberately not now.
    // ────────────────────────────────────────────────────────────────

    isRecordingSupported() {
      return hasMediaRecorder()
    },

    // Never hardcodes a codec (§3) — returns the first candidate the
    // CURRENT browser actually reports as supported, or null if none are
    // (which callers must treat as "recording unavailable here", not error
    // out with a confusing MediaRecorder constructor exception).
    getSupportedRecordingMimeType(candidates = RECORDING_MIME_CANDIDATES) {
      if (!hasMediaRecorder() || typeof MediaRecorder.isTypeSupported !== 'function') return null
      for (const type of candidates) {
        try { if (MediaRecorder.isTypeSupported(type)) return type } catch { /* keep trying */ }
      }
      return null
    },

    createMediaRecorder(stream, mimeType) {
      if (!hasMediaRecorder()) {
        const e = new Error('media-recorder-unavailable')
        e.code = 'unsupported'
        e.userMessage = 'Recording is not supported in this browser.'
        throw e
      }
      try {
        return mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      } catch (err) {
        const e = new Error(err?.name || 'mediarecorder-construction-failed')
        e.code = err?.name || 'start-failed'
        e.cause = err
        e.userMessage = 'Could not start recording with the selected format.'
        throw e
      }
    },

    // Wraps existing tracks into a NEW MediaStream object. Deliberately does
    // NOT create new tracks and does NOT take ownership of the tracks it is
    // given — the caller (buildRecordingComposition, below) is always
    // responsible for the ORIGINAL tracks' lifecycle; this just changes
    // which tracks are grouped together for MediaRecorder's benefit.
    bundleTracks(tracks) {
      return new MediaStream((tracks || []).filter(Boolean))
    },

    // Phase D §11 — the ONLY recording mode that needs real compositing.
    // Draws the screen video full-frame with the camera video as a
    // fixed-size picture-in-picture overlay in the bottom-right corner, onto
    // an in-memory <canvas> (never appended to the DOM — captureStream()
    // does not require that), at a capped frame rate to bound CPU use
    // (§18). This is the smallest approach that satisfies "screen as
    // primary + camera as PiP" in ONE combined video track: MediaRecorder
    // does not reliably record more than one video track passed in a single
    // MediaStream (undefined/inconsistent across browsers), so two
    // independent video tracks cannot simply be handed to one recorder —
    // compositing them into a single synthetic track first is the only
    // reliable way to get ONE combined recording with both visible.
    //
    // Returns a video track this caller now OWNS (must be stopped via
    // cleanup()) — unlike bundleTracks(), which never creates new tracks.
    composeScreenAndCameraCanvas({ screenStream, cameraStream, fps = 15, pipRatio = 0.28 }) {
      if (!hasWindow() || typeof document === 'undefined') {
        const e = new Error('canvas-unavailable'); e.code = 'unsupported'
        e.userMessage = 'Combined screen + camera recording is not available in this environment.'
        throw e
      }
      const screenVideoTrack = screenStream?.getVideoTracks?.()[0] || null
      const cameraVideoTrack = cameraStream?.getVideoTracks?.()[0] || null
      if (!screenVideoTrack) {
        const e = new Error('no-screen-track'); e.code = 'missing-tracks'
        e.userMessage = 'Screen sharing must be active to combine it with your camera.'
        throw e
      }

      const screenVideoEl = document.createElement('video')
      screenVideoEl.muted = true
      screenVideoEl.playsInline = true
      screenVideoEl.srcObject = new MediaStream([screenVideoTrack])

      const cameraVideoEl = document.createElement('video')
      if (cameraVideoTrack) {
        cameraVideoEl.muted = true
        cameraVideoEl.playsInline = true
        cameraVideoEl.srcObject = new MediaStream([cameraVideoTrack])
      }

      const settings = screenVideoTrack.getSettings?.() || {}
      const canvas = document.createElement('canvas')
      canvas.width = settings.width || 1280
      canvas.height = settings.height || 720
      const ctx = canvas.getContext('2d')

      screenVideoEl.play().catch(() => {})
      if (cameraVideoTrack) cameraVideoEl.play().catch(() => {})

      let stopped = false
      let raf = null
      let lastDrawTime = 0
      const frameInterval = 1000 / fps

      function draw(now) {
        if (stopped) return
        if (now - lastDrawTime >= frameInterval) {
          lastDrawTime = now
          // Screen source disappearing mid-recording (§9/§11): stop
          // painting that layer rather than throwing — the canvas simply
          // holds its last frame; the hook's own watchTrackEnded handling
          // is what actually ends the recording, not this loop.
          if (screenVideoTrack.readyState === 'live' && screenVideoEl.readyState >= 2) {
            ctx.drawImage(screenVideoEl, 0, 0, canvas.width, canvas.height)
          }
          // Camera disappearing mid-recording (§11): just stop drawing the
          // PiP overlay — never blanks or breaks the rest of the frame.
          if (cameraVideoTrack && cameraVideoTrack.readyState === 'live' && cameraVideoEl.readyState >= 2) {
            const pipW = Math.round(canvas.width * pipRatio)
            const camAspect = (cameraVideoEl.videoHeight && cameraVideoEl.videoWidth) ? cameraVideoEl.videoHeight / cameraVideoEl.videoWidth : 9 / 16
            const pipH = Math.round(pipW * camAspect)
            const margin = Math.round(canvas.width * 0.02)
            ctx.drawImage(cameraVideoEl, canvas.width - pipW - margin, canvas.height - pipH - margin, pipW, pipH)
          }
        }
        raf = window.requestAnimationFrame(draw)
      }
      raf = window.requestAnimationFrame(draw)

      const canvasStream = canvas.captureStream(fps)
      const videoTrack = canvasStream.getVideoTracks()[0]

      return {
        videoTrack,
        canvas,
        cleanup() {
          stopped = true
          try { if (raf) window.cancelAnimationFrame(raf) } catch {}
          try { videoTrack?.stop() } catch {}
          try { screenVideoEl.pause(); screenVideoEl.srcObject = null } catch {}
          try { cameraVideoEl.pause(); cameraVideoEl.srcObject = null } catch {}
        },
      }
    },

    // Phase D §2/§10/§11 — the composition-strategy decision point. Rather
    // than assuming multiple MediaStreams/tracks can just be handed to one
    // MediaRecorder, each mode gets the SMALLEST reliable treatment:
    //   camera_mic        → NO composition. The existing getUserMedia
    //                        stream already IS exactly camera video + mic
    //                        audio — recorded as-is.
    //   screen_mic        → bundleTracks() only. One real video track
    //                        (screen) + one real audio track (mic) is a
    //                        completely normal MediaStream for
    //                        MediaRecorder; no canvas needed.
    //   camera_screen_mic → composeScreenAndCameraCanvas() (the one case
    //                        with TWO video sources) + bundleTracks() to add
    //                        the mic audio track to the composited video.
    //
    // Never mints new getUserMedia()/getDisplayMedia() requests — recording
    // only ever uses tracks the candidate already granted and is already
    // previewing (cameraMicStream / screenStream are the SAME stream
    // objects hooks/useMediaController.js is already holding).
    //
    // `compositionUsed` ('none' | 'bundle' | 'canvas') is returned so the
    // hook/UI can report accurately what actually produced the recording,
    // rather than a single opaque "started".
    buildRecordingComposition({ mode, cameraMicStream, screenStream }) {
      const micTrack = cameraMicStream?.getAudioTracks?.()[0] || null
      const cameraTrack = cameraMicStream?.getVideoTracks?.()[0] || null
      const screenTrack = screenStream?.getVideoTracks?.()[0] || null

      if (mode === 'camera_mic') {
        if (!cameraTrack || !micTrack) {
          const e = new Error('missing-required-tracks'); e.code = 'missing-tracks'
          e.userMessage = 'Camera and microphone must both be active before recording.'
          throw e
        }
        return { stream: cameraMicStream, compositionUsed: 'none', cleanup() {} }
      }

      if (mode === 'screen_mic') {
        if (!screenTrack || !micTrack) {
          const e = new Error('missing-required-tracks'); e.code = 'missing-tracks'
          e.userMessage = 'Screen sharing and microphone must both be active before recording.'
          throw e
        }
        const stream = this.bundleTracks([screenTrack, micTrack])
        // bundleTracks() creates no new tracks — nothing for cleanup to own.
        return { stream, compositionUsed: 'bundle', cleanup() {} }
      }

      if (mode === 'camera_screen_mic') {
        if (!cameraTrack || !screenTrack || !micTrack) {
          const e = new Error('missing-required-tracks'); e.code = 'missing-tracks'
          e.userMessage = 'Camera, screen sharing, and microphone must all be active before recording.'
          throw e
        }
        const { videoTrack, cleanup: cleanupCanvas } = this.composeScreenAndCameraCanvas({ screenStream, cameraStream: cameraMicStream })
        const stream = this.bundleTracks([videoTrack, micTrack])
        return { stream, compositionUsed: 'canvas', cleanup: cleanupCanvas }
      }

      const e = new Error('unknown-recording-mode'); e.code = 'unsupported'
      e.userMessage = 'Unknown recording mode.'
      throw e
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
