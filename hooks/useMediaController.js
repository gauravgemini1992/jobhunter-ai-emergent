'use client'
// Phase B — useMediaController() React hook.
//
// The Microphone + Camera FOUNDATION future phases (screen share, recording,
// transcription, AI voice, integrity monitoring) will extend. One hook owns:
//   - the MediaStream and its audio/video tracks
//   - an explicit permission state machine per device kind (mic vs camera)
//   - device enumeration + selection
//   - active/inactive state derived from REAL track.readyState, never assumed
//   - mic activity (device/volume only — never claims to detect speech)
//   - device-disconnect / track-ended recovery
//   - cleanup (unmount, navigation, explicit stop)
//
// ZERO recording. There is no MediaRecorder call anywhere in this file or in
// packages/media/browser-media-controller.js. The stream exists only to feed
// a <video> preview element and the level meter; stop()/unmount always stops
// every track. See packages/media/browser-media-controller.js's header for
// why this is a NEW foundation rather than an extension of hooks/
// useNovaVideo.js (Phase 9's existing, separately-tested, unmodified layer).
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
//
// PermissionState values: UNKNOWN, REQUESTING, GRANTED, DENIED, UNAVAILABLE, ERROR.
// UNKNOWN means "we haven't asked, or the browser won't tell us" — it is NEVER
// used as a stand-in for DENIED or GRANTED. UNAVAILABLE means "no such device
// exists," distinct from DENIED ("a device exists but access was refused").

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getMediaController, NULL_MEDIA_CONTROLLER } from '@/packages/media'

export const PermissionState = Object.freeze({
  UNKNOWN: 'unknown',
  REQUESTING: 'requesting',
  GRANTED: 'granted',
  DENIED: 'denied',
  UNAVAILABLE: 'unavailable',
  ERROR: 'error',
})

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

export function useMediaController() {
  const controller = useMemo(() => (typeof window !== 'undefined' ? getMediaController() : NULL_MEDIA_CONTROLLER), [])
  const caps = useMemo(() => controller.capabilities(), [controller])

  const [supported, setSupported] = useState(false)
  const [secureContext, setSecureContext] = useState(true)
  const [starting, setStarting] = useState(false)
  const [stream, setStream] = useState(null)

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

  const streamRef = useRef(null)
  const levelMeterRef = useRef(null)
  const trackWatchersRef = useRef([])
  const permWatchersRef = useRef([])
  const deviceWatcherRef = useRef(null)

  // Hydrate client-only state after mount so SSR does not thrash.
  useEffect(() => {
    setSupported(controller.isSupported())
    setSecureContext(caps.secureContext)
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

  // Cleanup on unmount / navigation — never leave a camera/mic light on.
  useEffect(() => {
    return () => {
      try { levelMeterRef.current?.stop() } catch {}
      teardownTrackWatchers()
      try { controller.stopStream(streamRef.current) } catch {}
    }
  }, [controller, teardownTrackWatchers])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onBeforeUnload = () => { try { controller.stopStream(streamRef.current) } catch {} }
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
    provider_name: controller.name,
  }), [
    supported, secureContext, starting, stream,
    micPermission, micActive, micLevel, micActivity, micDeviceId, micError,
    cameraPermission, cameraActive, cameraDeviceId, cameraError,
    devices,
    requestAccess, stop, selectCamera, selectMic, refreshDevices,
    controller,
  ])
}
