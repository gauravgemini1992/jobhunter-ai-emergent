// Phase 9 — Browser Video Presence Provider.
//
// Mirrors packages/voice/browser-provider.js's contract on purpose: any
// future provider (should this ever grow beyond the browser's own APIs)
// must implement the SAME shape, so swapping providers stays a
// configuration change, not a code change -- exactly the pattern Phase 6-8
// already established for voice.
//
//   provider.capabilities()          → { canGetMedia, canEnumerateDevices, secureContext }
//   provider.isSupported()           → boolean
//   provider.requestAccess(opts)     → Promise<{ stream, videoTrack, audioTrack }>  (throws on denial/failure)
//   provider.listDevices()           → Promise<{ cameras: [...], microphones: [...] }>
//   provider.stopStream(stream)      → void
//   provider.attachLevelMeter(stream, onLevel) → { stop() }  (RMS mic level, 0-100, ~10x/sec)
//
// ZERO cost. Uses only getUserMedia / enumerateDevices / Web Audio's
// AnalyserNode -- all built into the browser. Nothing here uploads, records
// to disk, or streams to any server. There is no MediaRecorder anywhere in
// this file, deliberately -- Phase 9 is presence-only.

function hasWindow() { return typeof window !== 'undefined' }
function hasMediaDevices() { return hasWindow() && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) }
function hasEnumerate() { return hasWindow() && !!(navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) }

// ────────────────────────────────────────────────────────────────
// Human-readable translation for getUserMedia error names. Same spirit as
// packages/voice/browser-provider.js's translateRecognitionError.
// See: https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#exceptions
// ────────────────────────────────────────────────────────────────
export function translateMediaError(name) {
  const n = String(name || '').toLowerCase()
  if (n === 'notallowederror' || n === 'permissiondeniederror' || n === 'securityerror') return 'Camera or microphone permission was denied. Click the camera icon in your browser\'s address bar → Allow, then retry.'
  if (n === 'notfounderror' || n === 'devicesnotfounderror') return 'No camera or microphone was found. Connect a device and retry.'
  if (n === 'notreadableerror' || n === 'trackstarterror') return 'Your camera or microphone is already in use by another app (Zoom, Teams, another tab). Close it and retry.'
  if (n === 'overconstrainederror' || n === 'constraintnotsatisfiederror') return 'The selected camera or microphone doesn\'t support the requested settings. Try a different device.'
  if (n === 'abortederror') return 'Camera/microphone setup was interrupted. Please retry.'
  if (n === 'typeerror') return 'This browser cannot access camera/microphone in this context (must be HTTPS or localhost).'
  return `Could not access your camera/microphone (${name || 'unknown error'}). Try reloading the page.`
}

export function createBrowserVideoProvider() {
  const provider = {
    name: 'browser',

    capabilities() {
      return {
        provider: 'browser',
        canGetMedia: hasMediaDevices(),
        canEnumerateDevices: hasEnumerate(),
        secureContext: hasWindow() ? !!window.isSecureContext : false,
        free: true,
      }
    },

    isSupported() {
      return hasMediaDevices()
    },

    // Requests a combined video+audio preview stream. Callers that only want
    // the mic-level meter (no camera) can pass { video: false }.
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

    // Device labels are only populated by the browser AFTER permission has
    // been granted at least once in this origin -- before that, devices are
    // still enumerable but arrive with empty labels (by design, to prevent
    // fingerprinting). Callers should call this again after requestAccess()
    // resolves to get real labels.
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

    // Live mic-level meter for the "input level indicator" UI requirement.
    // Reads RMS amplitude off the SAME preview stream's audio track --
    // creates its own AudioContext tap, never touches SpeechRecognition's
    // internal stream, and captures/stores nothing.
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
        // but the loop below emitted on every rAF tick (~60x/sec) with no
        // throttle at all. onLevel ultimately drives a React setState
        // (useNovaVideo's setMicLevel / useMediaController's setMicLevel),
        // so an unthrottled 60x/sec emit re-renders the ENTIRE owning page
        // continuously for as long as the stream is live — in production
        // this froze the video-mode "starting in 3…" countdown forever,
        // because every one of those renders tore down and rescheduled the
        // countdown's setTimeout before it could ever fire (see the
        // VideoCountdown fix in packages/ui/nova/NovaVideoPresence.jsx).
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
          // Scale to a 0-100 UI-friendly range; RMS for normal speech tops
          // out well under 1.0, so amplify for a visually responsive meter.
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
  }

  return provider
}

let _singleton = null
export function getBrowserVideoProvider() {
  if (_singleton) return _singleton
  _singleton = createBrowserVideoProvider()
  return _singleton
}
