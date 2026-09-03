'use client'
// Phase B (Microphone + Camera) / Phase C (+ Screen Sharing) /
// Phase D (+ Recording + Playback) — useMediaController() React hook.
//
// The Media FOUNDATION future phases (transcription, AI voice, fuller
// integrity monitoring) will extend. One hook owns:
//   - the MediaStream and its audio/video tracks (mic + camera)
//   - the screen-share MediaStream and its video track (Phase C)
//   - the recording lifecycle: composing a source stream, running
//     MediaRecorder, and producing a playable local Blob (Phase D)
//   - an explicit permission state machine per device kind (mic/camera/screen)
//   - device enumeration + selection
//   - active/inactive state derived from REAL track.readyState, never assumed
//   - mic activity (device/volume only — never claims to detect speech)
//   - device-disconnect / track-ended recovery, incl. the browser's native
//     "Stop sharing" control for screen share, and recognizing when a
//     recording's own source track ends mid-recording
//   - cleanup (unmount, navigation, explicit stop) — including revoking
//     every Blob object URL this hook ever creates
//
// LOCAL-ONLY recording (Phase D §13): there is still no upload and no
// network call anywhere in this file or in
// packages/media/browser-media-controller.js. A finished recording is an
// in-memory Blob plus a short-lived `URL.createObjectURL()` reference —
// nothing is written to disk, a database, or any storage service.
//
// Returns:
//   supported            boolean — getUserMedia exists in this browser
//   secureContext        boolean — HTTPS/localhost (getUserMedia requires it)
//   starting              boolean — requestAccess() in flight
//   stream                MediaStream | null
//   mic     { permission, active, level, activity, deviceId, error }
//   camera  { permission, active, deviceId, error }
//   devices { cameras: [{deviceId,label}], microphones: [...] }
//   requestAccess({ video?, audio? })   → mints (or re-mints) the stream
//   stop()                              → stops every track, resets state
//   selectCamera(deviceId) / selectMic(deviceId)
//   refreshDevices()
//   screenShare { supported, starting, stream, permission, active, stopped,
//                 stopReason, error, lastIntegrityEvent }  — Phase C, see below
//   requestScreenShare()                 → mints (or re-mints) the screen stream
//   stopScreenShare()                    → stops the screen track, resets state
//   recording { supported, state, mode, mimeType, compositionUsed,
//               startedAt, stoppedAt, durationMs, chunkCount, sizeBytes,
//               blobUrl, endedEarlyReason, error }  — Phase D, see below
//   startRecording(mode)                 → begins recording that mode's composed stream
//   stopRecording()                      → ends recording; onstop finalizes the Blob
//   resetRecording()                     → revokes the blob URL, returns recording to IDLE
//
// PermissionState values: UNKNOWN, REQUESTING, GRANTED, DENIED, UNAVAILABLE, ERROR.
// UNKNOWN means "we haven't asked, or the browser won't tell us" — it is NEVER
// used as a stand-in for DENIED or GRANTED. UNAVAILABLE means "no such device
// exists," distinct from DENIED ("a device exists but access was refused").
//
// Phase C — screen sharing. `screenShare.permission` reuses the SAME
// PermissionState enum as mic/camera, but note one real difference: the
// Permissions API has no reliable, cross-browser way to query or watch a
// screen-share permission ahead of time (unlike 'camera'/'microphone') — the
// browser always shows its native picker fresh on every requestScreenShare()
// call. So `screenShare.permission` only ever changes as a DIRECT result of
// calling requestScreenShare() (REQUESTING → GRANTED/DENIED/UNAVAILABLE/
// ERROR), never from a passive query. `screenShare.active` / `.stopped` /
// `.stopReason` are the separate LIFECYCLE signals the directive asked for
// on top of that: `active` is true only while the real screen
// MediaStreamTrack is live; once a share that was active ends, `stopped`
// becomes true and `stopReason` records why — 'user_action' (this app's own
// "Stop sharing" control) or 'browser_native_stop' (the browser's native
// stop control, or the shared window/tab/source disappearing — see
// requestScreenShare below for why these two are reliably distinguishable).
// `lastIntegrityEvent` holds the most recent services/interview/
// media-integrity-events.js SCREEN_SHARE_STOPPED event object (or null) —
// built, not persisted; see that module's header for why.
//
// Phase D — recording. `recording.state` is RecordingState (IDLE →
// STARTING → RECORDING → STOPPING → READY, or ERROR at any point).
// `startRecording(mode)` (mode: RECORDING_MODES.CAMERA_MIC / SCREEN_MIC /
// CAMERA_SCREEN_MIC) verifies the required source tracks are ACTUALLY
// active first (§5) — it never lets MediaRecorder attempt to start against
// a stream missing a required track. `recording.state` only ever becomes
// READY after MediaRecorder's real `onstop` has fired AND the resulting
// Blob has non-zero size (§7) — never merely because stop() was called.
// If a track feeding the CURRENT recording ends externally while
// RECORDING (mic disconnected, camera/screen stopped — including the
// browser's native screen-share stop button), the hook stops the recorder
// itself and marks `recording.endedEarlyReason` — the Blob up to that point
// is still finalized and still playable (§9: a recording can be valid
// despite ending early; this is that documented behavior, not a bug). A
// recording that never emits a non-empty Blob goes to ERROR, never READY —
// see `recording.error` for the classified reason (see §17 of the
// directive for the full error taxonomy this covers).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getMediaController, NULL_MEDIA_CONTROLLER } from '@/packages/media'
import { buildScreenShareStoppedEvent, SCREEN_SHARE_STOP_REASONS } from '@/services/interview/media-integrity-events'

export const PermissionState = Object.freeze({
  UNKNOWN: 'unknown',
  REQUESTING: 'requesting',
  GRANTED: 'granted',
  DENIED: 'denied',
  UNAVAILABLE: 'unavailable',
  ERROR: 'error',
})

// Phase D — recording lifecycle state. READY means "a valid, non-empty,
// playable Blob exists" — never set merely because MediaRecorder.stop()
// was called (see stopRecording()/the recorder's onstop handler below).
export const RecordingState = Object.freeze({
  IDLE: 'idle',
  STARTING: 'starting',
  RECORDING: 'recording',
  STOPPING: 'stopping',
  READY: 'ready',
  ERROR: 'error',
})

// Phase D §2 — the three recording modes the product needs. Each maps to a
// specific, documented composition strategy in
// packages/media/browser-media-controller.js's buildRecordingComposition().
export const RECORDING_MODES = Object.freeze({
  CAMERA_MIC: 'camera_mic',
  SCREEN_MIC: 'screen_mic',
  CAMERA_SCREEN_MIC: 'camera_screen_mic',
})

// Phase D §18 — local Blob recording keeps every chunk in memory for the
// life of the recording; there is no disk spooling or streaming upload in
// this phase (deliberately — see §13/§14 of the directive). Auto-stopping
// at a bounded duration is the honest mitigation for THIS phase: it caps
// worst-case memory growth and gives every recording a documented, testable
// upper bound, rather than silently allowing unbounded growth and calling
// that "handled." Real long-duration interviews need real upload/streaming
// storage architecture — see the Phase D report's storage-options section;
// this constant is not a substitute for that, it is what makes local-only
// recording safe to ship AT ALL before that architecture exists.
export const MAX_RECORDING_DURATION_MS = 15 * 60 * 1000 // 15 minutes

// Mic-activity threshold — a DEVICE/VOLUME signal only. Chosen conservatively
// (well above typical room-tone noise floor observed in browser mic level
// meters, well below normal speech volume) so it reads as "the mic is
// picking something up," not a speech/silence classifier. Never used for
// scoring, never persisted, never sent to a server.
const MIC_ACTIVITY_THRESHOLD = 8

function mapPermissionApiState(state) {
  if (state === 'granted') return PermissionState.GRANTED
  if (state === 'denied') return PermissionState.DENIED
  // 'prompt' means "not yet decided" — that IS unknown, not a real state.
  return PermissionState.UNKNOWN
}

export function useMediaController({ onScreenShareIntegrityEvent } = {}) {
  const controller = useMemo(() => (typeof window !== 'undefined' ? getMediaController() : NULL_MEDIA_CONTROLLER), [])
  const caps = useMemo(() => controller.capabilities(), [controller])

  const [supported, setSupported] = useState(false)
  const [secureContext, setSecureContext] = useState(true)
  const [starting, setStarting] = useState(false)
  const [stream, setStream] = useState(null)

  // Phase C — screen sharing state. Kept fully separate from mic/camera
  // state above (own stream, own ref, own watcher) — a candidate can share
  // their screen independently of camera/mic, and tearing one down must
  // never affect the other.
  const [screenSupported, setScreenSupported] = useState(false)
  const [screenStarting, setScreenStarting] = useState(false)
  const [screenStream, setScreenStream] = useState(null)
  const [screenPermission, setScreenPermission] = useState(PermissionState.UNKNOWN)
  const [screenActive, setScreenActive] = useState(false)
  const [screenStopped, setScreenStopped] = useState(false)
  const [screenStopReason, setScreenStopReason] = useState(null)
  const [screenError, setScreenError] = useState(null)
  const [screenIntegrityEvent, setScreenIntegrityEvent] = useState(null)
  const screenStreamRef = useRef(null)
  const screenWatcherRef = useRef(null)

  const [micPermission, setMicPermission] = useState(PermissionState.UNKNOWN)
  const [micActive, setMicActive] = useState(false)
  const [micLevel, setMicLevel] = useState(0)
  const [micDeviceId, setMicDeviceId] = useState(null)
  const [micError, setMicError] = useState(null)

  const [cameraPermission, setCameraPermission] = useState(PermissionState.UNKNOWN)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraDeviceId, setCameraDeviceId] = useState(null)
  const [cameraError, setCameraError] = useState(null)

  const [devices, setDevices] = useState({ cameras: [], microphones: [] })

  // Phase D — recording state. Independent of mic/camera/screen state above
  // (recording READS those streams but owns none of their lifecycle) —
  // stopping a recording never stops the camera/mic/screen preview, and
  // stopping the camera/mic/screen preview mid-recording is itself one of
  // the "source track ended" cases recording must react to honestly (§9).
  const [recordingSupported, setRecordingSupported] = useState(false)
  const [recordingState, setRecordingState] = useState(RecordingState.IDLE)
  const [recordingMode, setRecordingMode] = useState(null)
  const [recordingMimeType, setRecordingMimeType] = useState(null)
  const [recordingCompositionUsed, setRecordingCompositionUsed] = useState(null)
  const [recordingStartedAt, setRecordingStartedAt] = useState(null)
  const [recordingStoppedAt, setRecordingStoppedAt] = useState(null)
  const [recordingDurationMs, setRecordingDurationMs] = useState(0)
  const [recordingChunkCount, setRecordingChunkCount] = useState(0)
  const [recordingSizeBytes, setRecordingSizeBytes] = useState(0)
  const [recordingBlobUrl, setRecordingBlobUrl] = useState(null)
  const [recordingEndedEarlyReason, setRecordingEndedEarlyReason] = useState(null)
  const [recordingError, setRecordingError] = useState(null)

  const mediaRecorderRef = useRef(null)
  const recordingChunksRef = useRef([])
  const recordingCompositionCleanupRef = useRef(() => {})
  const recordingWatchersRef = useRef([])
  const recordingBlobUrlRef = useRef(null)
  const recordingStartedAtRef = useRef(null)
  const recordingTickRef = useRef(null)

  const streamRef = useRef(null)
  const levelMeterRef = useRef(null)
  const trackWatchersRef = useRef([])
  const permWatchersRef = useRef([])
  const deviceWatcherRef = useRef(null)

  // Hydrate client-only state after mount so SSR does not thrash.
  useEffect(() => {
    setSupported(controller.isSupported())
    setSecureContext(caps.secureContext)
    setScreenSupported(!!caps.canShareScreen)
    setRecordingSupported(!!caps.canRecord)
  }, [controller, caps])

  // Best-effort initial permission read + live updates — NEVER fakes a
  // state; if the browser can't answer, we stay at UNKNOWN until
  // requestAccess() actually finds out.
  useEffect(() => {
    if (!controller.isSupported()) return
    controller.queryPermission('microphone').then((s) => setMicPermission(s === 'unavailable' ? PermissionState.UNKNOWN : mapPermissionApiState(s))).catch(() => {})
    controller.queryPermission('camera').then((s) => setCameraPermission(s === 'unavailable' ? PermissionState.UNKNOWN : mapPermissionApiState(s))).catch(() => {})
    const micWatch = controller.watchPermission('microphone', (s) => setMicPermission(mapPermissionApiState(s)))
    const camWatch = controller.watchPermission('camera', (s) => setCameraPermission(mapPermissionApiState(s)))
    permWatchersRef.current = [micWatch, camWatch]
    return () => { permWatchersRef.current.forEach((w) => w.stop()); permWatchersRef.current = [] }
  }, [controller])

  const refreshDevices = useCallback(async () => {
    try {
      const d = await controller.listDevices()
      setDevices(d)
      return d
    } catch { return { cameras: [], microphones: [] } }
  }, [controller])

  // Device plugged/unplugged/OS-default-changed — keep the picker honest.
  useEffect(() => {
    if (!controller.isSupported()) return
    deviceWatcherRef.current = controller.watchDeviceChange(() => { refreshDevices() })
    return () => { deviceWatcherRef.current?.stop(); deviceWatcherRef.current = null }
  }, [controller, refreshDevices])

  const teardownTrackWatchers = useCallback(() => {
    trackWatchersRef.current.forEach((w) => w.stop())
    trackWatchersRef.current = []
  }, [])

  const stop = useCallback(() => {
    try { levelMeterRef.current?.stop() } catch {}
    levelMeterRef.current = null
    teardownTrackWatchers()
    try { controller.stopStream(streamRef.current) } catch {}
    streamRef.current = null
    setStream(null)
    setMicActive(false)
    setMicLevel(0)
    setCameraActive(false)
  }, [controller, teardownTrackWatchers])

  const requestAccess = useCallback(async ({ video = true, audio = true } = {}) => {
    setStarting(true)
    if (audio) setMicPermission(PermissionState.REQUESTING)
    if (video) setCameraPermission(PermissionState.REQUESTING)
    setMicError(null); setCameraError(null)
    try {
      // Tear down any prior stream before requesting a new one (e.g.
      // switching devices) so we never hold two device locks at once.
      stop()
      const { stream: s, videoTrack, audioTrack } = await controller.requestAccess({
        video, audio,
        videoDeviceId: cameraDeviceId || undefined,
        audioDeviceId: micDeviceId || undefined,
      })
      streamRef.current = s
      setStream(s)

      if (audioTrack) {
        setMicPermission(PermissionState.GRANTED)
        setMicActive(audioTrack.readyState === 'live' && audioTrack.enabled)
        setMicDeviceId(audioTrack.getSettings?.().deviceId || micDeviceId)
        const micWatcher = controller.watchTrackEnded(audioTrack, () => {
          // A REAL disconnect/revocation — never keep claiming "active".
          setMicActive(false)
          setMicError(Object.assign(new Error('mic-track-ended'), { code: 'device-ended', userMessage: 'Microphone disconnected or access was revoked.' }))
        })
        trackWatchersRef.current.push(micWatcher)
        levelMeterRef.current = controller.attachLevelMeter(s, (lvl) => setMicLevel(lvl))
      } else if (audio) {
        setMicActive(false)
      }

      if (videoTrack) {
        setCameraPermission(PermissionState.GRANTED)
        setCameraActive(videoTrack.readyState === 'live' && videoTrack.enabled)
        setCameraDeviceId(videoTrack.getSettings?.().deviceId || cameraDeviceId)
        const camWatcher = controller.watchTrackEnded(videoTrack, () => {
          setCameraActive(false)
          setCameraError(Object.assign(new Error('camera-track-ended'), { code: 'device-ended', userMessage: 'Camera disconnected or access was revoked.' }))
        })
        trackWatchersRef.current.push(camWatcher)
      } else if (video) {
        setCameraActive(false)
      }

      // Device labels only populate after a permission grant — refresh now.
      refreshDevices()
      return s
    } catch (e) {
      const bucket = e?.code === 'notallowederror' || e?.code === 'NotAllowedError' || e?.code === 'SecurityError' ? PermissionState.DENIED
        : e?.code === 'NotFoundError' || e?.code === 'DevicesNotFoundError' ? PermissionState.UNAVAILABLE
        : e?.code === 'unsupported' ? PermissionState.UNAVAILABLE
        : PermissionState.ERROR
      if (audio) { setMicPermission(bucket); setMicError(e) }
      if (video) { setCameraPermission(bucket); setCameraError(e) }
      throw e
    } finally {
      setStarting(false)
    }
  }, [controller, stop, refreshDevices, micDeviceId, cameraDeviceId])

  const selectCamera = useCallback((deviceId) => { setCameraDeviceId(deviceId) }, [])
  const selectMic = useCallback((deviceId) => { setMicDeviceId(deviceId) }, [])

  // Phase C — stop the screen share. This is the app's OWN deliberate stop
  // (the "Stop sharing" button in the UI, or cleanup on unmount/navigation).
  // Per the MediaStreamTrack spec (confirmed empirically in Phase B),
  // track.stop() does NOT fire the 'ended' EVENT — so calling this never
  // triggers the watchTrackEnded handler registered in requestScreenShare
  // below. That is exactly what makes stopReason reliable: any time THIS
  // function runs, the reason is 'user_action'; any time the watcher fires
  // instead, it is definitionally an external cause. No flag/guard needed.
  const stopScreenShare = useCallback(() => {
    if (screenWatcherRef.current) { screenWatcherRef.current.stop(); screenWatcherRef.current = null }
    const hadStream = !!screenStreamRef.current
    try { controller.stopStream(screenStreamRef.current) } catch {}
    screenStreamRef.current = null
    setScreenStream(null)
    setScreenActive(false)
    if (hadStream) {
      setScreenStopped(true)
      setScreenStopReason(SCREEN_SHARE_STOP_REASONS.USER_ACTION)
    }
  }, [controller])

  const requestScreenShare = useCallback(async () => {
    setScreenStarting(true)
    setScreenPermission(PermissionState.REQUESTING)
    setScreenError(null)
    setScreenIntegrityEvent(null)
    try {
      // Tear down any prior screen stream first (switching source, or a
      // Retry after Stop) so we never hold two capture sessions at once —
      // same "stop() before minting" discipline as requestAccess() above.
      stopScreenShare()
      const { stream: s, screenTrack } = await controller.requestScreenShare({ audio: false })
      screenStreamRef.current = s
      setScreenStream(s)
      setScreenStopped(false)
      setScreenStopReason(null)

      if (screenTrack) {
        setScreenPermission(PermissionState.GRANTED)
        setScreenActive(screenTrack.readyState === 'live')
        screenWatcherRef.current = controller.watchTrackEnded(screenTrack, () => {
          // Reachable ONLY for a genuine external end — the browser's native
          // "Stop sharing" control, the shared window/tab/screen going away,
          // or the OS reclaiming the capture. Our own stopScreenShare() above
          // never reaches this handler (see its comment). Never described as
          // "cheating" — see media-integrity-events.js's header.
          screenStreamRef.current = null
          setScreenStream(null)
          setScreenActive(false)
          setScreenStopped(true)
          setScreenStopReason(SCREEN_SHARE_STOP_REASONS.BROWSER_NATIVE_STOP)
          const event = buildScreenShareStoppedEvent({ reason: SCREEN_SHARE_STOP_REASONS.BROWSER_NATIVE_STOP })
          setScreenIntegrityEvent(event)
          try { onScreenShareIntegrityEvent?.(event) } catch {}
        })
      } else {
        setScreenActive(false)
      }
      return s
    } catch (e) {
      const bucket = e?.code === 'NotAllowedError' || e?.code === 'PermissionDeniedError' || e?.code === 'SecurityError' ? PermissionState.DENIED
        : e?.code === 'NotFoundError' ? PermissionState.UNAVAILABLE
        : e?.code === 'unsupported' ? PermissionState.UNAVAILABLE
        : PermissionState.ERROR
      setScreenPermission(bucket)
      setScreenError(e)
      throw e
    } finally {
      setScreenStarting(false)
    }
  }, [controller, stopScreenShare, onScreenShareIntegrityEvent])

  const teardownRecordingWatchers = useCallback(() => {
    recordingWatchersRef.current.forEach((w) => w.stop())
    recordingWatchersRef.current = []
  }, [])

  const clearRecordingTick = useCallback(() => {
    if (recordingTickRef.current) { clearInterval(recordingTickRef.current); recordingTickRef.current = null }
  }, [])

  const revokeRecordingBlobUrl = useCallback(() => {
    if (recordingBlobUrlRef.current) {
      try { URL.revokeObjectURL(recordingBlobUrlRef.current) } catch {}
      recordingBlobUrlRef.current = null
    }
  }, [])

  // Phase D §7/§9 — stops the ACTIVE MediaRecorder. This only asks the
  // recorder to stop; it does NOT itself finalize the Blob or set READY —
  // that happens in the recorder's own `onstop` handler (registered in
  // startRecording below), once the browser has genuinely finished
  // flushing the final chunk. Safe to call when nothing is recording.
  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current
    if (!recorder || (recorder.state !== 'recording' && recorder.state !== 'paused')) return
    setRecordingState(RecordingState.STOPPING)
    try {
      recorder.stop()
    } catch (err) {
      setRecordingState(RecordingState.ERROR)
      setRecordingError(Object.assign(new Error('stop-failed'), { code: 'stop-failed', userMessage: 'Could not stop the recording cleanly.', cause: err }))
    }
  }, [])

  // Phase D §5/§6/§7 — starts recording `mode`'s composed stream. Verifies
  // required source tracks are active FIRST (via
  // controller.buildRecordingComposition, which throws a typed
  // 'missing-tracks' error otherwise) — MediaRecorder is never even
  // constructed against an incomplete source.
  const startRecording = useCallback(async (mode) => {
    if (recordingState === RecordingState.RECORDING || recordingState === RecordingState.STARTING) return
    setRecordingState(RecordingState.STARTING)
    setRecordingError(null)
    setRecordingEndedEarlyReason(null)
    revokeRecordingBlobUrl()
    setRecordingBlobUrl(null)
    recordingChunksRef.current = []
    setRecordingChunkCount(0)
    setRecordingSizeBytes(0)
    setRecordingStartedAt(null)
    setRecordingStoppedAt(null)
    setRecordingDurationMs(0)
    setRecordingMode(mode)

    try {
      const { stream: recordingStream, compositionUsed, cleanup } = controller.buildRecordingComposition({
        mode,
        cameraMicStream: streamRef.current,
        screenStream: screenStreamRef.current,
      })
      recordingCompositionCleanupRef.current = cleanup
      setRecordingCompositionUsed(compositionUsed)

      const mimeType = controller.getSupportedRecordingMimeType()
      if (!mimeType) {
        const e = new Error('no-supported-mime-type')
        e.code = 'unsupported'
        e.userMessage = 'This browser does not support any recordable video format.'
        throw e
      }

      const recorder = controller.createMediaRecorder(recordingStream, mimeType)
      mediaRecorderRef.current = recorder
      setRecordingMimeType(mimeType)

      // §6 — handle EVERY dataavailable event, never assume just one; order
      // is guaranteed by the browser (events fire in sequence for a single
      // recorder), so a plain push() keeps chunks deterministically ordered.
      recorder.ondataavailable = (e) => {
        try {
          if (e.data && e.data.size > 0) {
            recordingChunksRef.current.push(e.data)
            setRecordingChunkCount((c) => c + 1)
            setRecordingSizeBytes((s) => s + e.data.size)
          }
        } catch (err) {
          setRecordingState(RecordingState.ERROR)
          setRecordingError(Object.assign(new Error('dataavailable-failed'), { code: 'dataavailable-failed', userMessage: 'A problem occurred while recording.', cause: err }))
        }
      }

      recorder.onerror = (e) => {
        clearRecordingTick()
        teardownRecordingWatchers()
        try { recordingCompositionCleanupRef.current() } catch {}
        recordingCompositionCleanupRef.current = () => {}
        setRecordingState(RecordingState.ERROR)
        setRecordingError(Object.assign(new Error('mediarecorder-error'), { code: 'recorder-error', userMessage: 'Recording failed unexpectedly.', cause: e?.error }))
      }

      // §7 — the Blob is built HERE, only after the real onstop fires
      // (which the spec guarantees follows the final dataavailable) —
      // never earlier, and READY is only set if the Blob is non-empty.
      recorder.onstop = () => {
        clearRecordingTick()
        teardownRecordingWatchers()
        try { recordingCompositionCleanupRef.current() } catch {}
        recordingCompositionCleanupRef.current = () => {}
        const stoppedAt = Date.now()
        setRecordingStoppedAt(stoppedAt)
        setRecordingDurationMs(stoppedAt - (recordingStartedAtRef.current || stoppedAt))

        let blob
        try {
          blob = new Blob(recordingChunksRef.current, { type: mimeType })
        } catch (err) {
          setRecordingState(RecordingState.ERROR)
          setRecordingError(Object.assign(new Error('blob-creation-failed'), { code: 'blob-creation-failed', userMessage: 'Could not finalize the recording.', cause: err }))
          return
        }
        if (!blob.size) {
          setRecordingState(RecordingState.ERROR)
          setRecordingError(Object.assign(new Error('empty-recording'), { code: 'empty-recording', userMessage: 'The recording was empty. Try again.' }))
          return
        }
        const url = URL.createObjectURL(blob)
        recordingBlobUrlRef.current = url
        setRecordingBlobUrl(url)
        setRecordingState(RecordingState.READY)
      }

      // §9 — watch every real source track feeding THIS recording. If any
      // ends externally while actually recording, stop early rather than
      // silently keep "recording" a dead source. The Blob captured up to
      // that point is still finalized and still playable via the SAME
      // onstop handler above — an early-ended recording is a valid,
      // documented outcome, not a failure, and is labeled as such via
      // recordingEndedEarlyReason (not conflated with recordingError).
      const tracksToWatch = recordingStream.getTracks()
      recordingWatchersRef.current = tracksToWatch.map((t) => controller.watchTrackEnded(t, () => {
        if (mediaRecorderRef.current?.state === 'recording') {
          setRecordingEndedEarlyReason(t.kind === 'audio' ? 'microphone_ended' : 'video_source_ended')
          stopRecording()
        }
      }))

      recorder.start(1000) // 1s timeslice — proves multiple dataavailable events are handled (§6), not just a single final blob
      recordingStartedAtRef.current = Date.now()
      setRecordingStartedAt(recordingStartedAtRef.current)
      setRecordingState(RecordingState.RECORDING)

      // §18 — bound worst-case memory growth for this local-Blob-only
      // phase; also drives the live duration display.
      recordingTickRef.current = setInterval(() => {
        const elapsed = Date.now() - (recordingStartedAtRef.current || Date.now())
        setRecordingDurationMs(elapsed)
        if (elapsed >= MAX_RECORDING_DURATION_MS) {
          setRecordingEndedEarlyReason('max_duration_reached')
          stopRecording()
        }
      }, 250)
    } catch (e) {
      try { recordingCompositionCleanupRef.current() } catch {}
      recordingCompositionCleanupRef.current = () => {}
      setRecordingState(RecordingState.ERROR)
      setRecordingError(e)
      throw e
    }
  }, [controller, recordingState, revokeRecordingBlobUrl, clearRecordingTick, teardownRecordingWatchers, stopRecording])

  // Returns recording to IDLE and revokes the Blob object URL (§8 — "clean
  // up object URLs when no longer needed," never leaked). Safe to call
  // whether or not a recording exists.
  const resetRecording = useCallback(() => {
    revokeRecordingBlobUrl()
    setRecordingBlobUrl(null)
    setRecordingState(RecordingState.IDLE)
    setRecordingMode(null)
    setRecordingMimeType(null)
    setRecordingCompositionUsed(null)
    setRecordingError(null)
    setRecordingEndedEarlyReason(null)
    setRecordingChunkCount(0)
    setRecordingSizeBytes(0)
    setRecordingDurationMs(0)
    setRecordingStartedAt(null)
    setRecordingStoppedAt(null)
    recordingChunksRef.current = []
  }, [revokeRecordingBlobUrl])

  // Cleanup on unmount / navigation — never leave a camera/mic light on.
  useEffect(() => {
    return () => {
      try { levelMeterRef.current?.stop() } catch {}
      teardownTrackWatchers()
      try { controller.stopStream(streamRef.current) } catch {}
      // Phase C — never leave a screen-share session running past unmount.
      try { screenWatcherRef.current?.stop() } catch {}
      try { controller.stopStream(screenStreamRef.current) } catch {}
      // Phase D — never leave a MediaRecorder running, or a Blob object URL
      // alive, past unmount (§8's "never leak Blob URLs" applies here too).
      try { if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') mediaRecorderRef.current.stop() } catch {}
      recordingWatchersRef.current.forEach((w) => { try { w.stop() } catch {} })
      recordingWatchersRef.current = []
      try { recordingCompositionCleanupRef.current() } catch {}
      if (recordingTickRef.current) { try { clearInterval(recordingTickRef.current) } catch {} }
      if (recordingBlobUrlRef.current) { try { URL.revokeObjectURL(recordingBlobUrlRef.current) } catch {} }
    }
  }, [controller, teardownTrackWatchers])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onBeforeUnload = () => {
      try { controller.stopStream(streamRef.current) } catch {}
      try { controller.stopStream(screenStreamRef.current) } catch {}
      try { if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') mediaRecorderRef.current.stop() } catch {}
      if (recordingBlobUrlRef.current) { try { URL.revokeObjectURL(recordingBlobUrlRef.current) } catch {} }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onBeforeUnload)
    }
  }, [controller])

  // A device/volume indicator only — see the threshold's own doc comment.
  // Never claims to detect speech, and is only meaningful while the mic is
  // actually active (a live, enabled, un-ended audio track).
  const micActivity = micActive && micLevel > MIC_ACTIVITY_THRESHOLD ? 'active' : micActive ? 'ready' : 'inactive'

  return useMemo(() => ({
    supported, secureContext, starting, stream,
    mic: { permission: micPermission, active: micActive, level: micLevel, activity: micActivity, deviceId: micDeviceId, error: micError },
    camera: { permission: cameraPermission, active: cameraActive, deviceId: cameraDeviceId, error: cameraError },
    devices,
    requestAccess, stop, selectCamera, selectMic, refreshDevices,
    // Phase C
    screenShare: {
      supported: screenSupported,
      starting: screenStarting,
      stream: screenStream,
      permission: screenPermission,
      active: screenActive,
      stopped: screenStopped,
      stopReason: screenStopReason,
      error: screenError,
      lastIntegrityEvent: screenIntegrityEvent,
    },
    requestScreenShare, stopScreenShare,
    // Phase D
    recording: {
      supported: recordingSupported,
      state: recordingState,
      mode: recordingMode,
      mimeType: recordingMimeType,
      compositionUsed: recordingCompositionUsed,
      startedAt: recordingStartedAt,
      stoppedAt: recordingStoppedAt,
      durationMs: recordingDurationMs,
      chunkCount: recordingChunkCount,
      sizeBytes: recordingSizeBytes,
      blobUrl: recordingBlobUrl,
      endedEarlyReason: recordingEndedEarlyReason,
      error: recordingError,
    },
    startRecording, stopRecording, resetRecording,
    provider_name: controller.name,
  }), [
    supported, secureContext, starting, stream,
    micPermission, micActive, micLevel, micActivity, micDeviceId, micError,
    cameraPermission, cameraActive, cameraDeviceId, cameraError,
    devices,
    requestAccess, stop, selectCamera, selectMic, refreshDevices,
    screenSupported, screenStarting, screenStream, screenPermission, screenActive, screenStopped, screenStopReason, screenError, screenIntegrityEvent,
    requestScreenShare, stopScreenShare,
    recordingSupported, recordingState, recordingMode, recordingMimeType, recordingCompositionUsed,
    recordingStartedAt, recordingStoppedAt, recordingDurationMs, recordingChunkCount, recordingSizeBytes,
    recordingBlobUrl, recordingEndedEarlyReason, recordingError,
    startRecording, stopRecording, resetRecording,
    controller,
  ])
}
