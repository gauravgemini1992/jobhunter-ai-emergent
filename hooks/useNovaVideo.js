'use client'
// Phase 9 — useNovaVideo() React hook.
//
// The camera/mic "presence" counterpart to hooks/useNovaVoice.js. Wraps
// whichever video provider is configured (packages/video); business code
// never touches the provider directly. This hook is ADDITIVE to, not a
// replacement for, useNovaVoice -- a video-mode interview still uses
// useNovaVoice for speech-to-text/text-to-speech exactly as audio mode
// does. This hook only owns the camera preview + mic-level meter + device
// selection + permission/network state needed to render "live presence."
//
// Learned from Phase 8's useNovaVoice fix, applied here from the start: the
// returned object is memoized against its own dependencies so a consumer
// that lists the whole hook return value in an effect/callback dependency
// array does not see a "changed" identity on every unrelated render.
//
// Returns:
//   supported          boolean — getUserMedia exists in this browser
//   secureContext      boolean — HTTPS/localhost (getUserMedia requires it)
//   permission          { camera: 'unknown'|'granted'|'denied'|'prompt', microphone: same }
//   devices             { cameras: [{deviceId,label}], microphones: [...] }
//   selectedCameraId / selectedMicId
//   stream              MediaStream | null — the live preview stream
//   starting            boolean — requestAccess() in flight
//   cameraOn / micOn    boolean — track-enabled toggles on the preview stream
//   micLevel            number 0-100 — live input-level meter
//   error               Error | null
//   online              boolean — navigator.onLine, kept live via events
//   requestAccess({ video?, audio? })
//   stopPreview()
//   toggleCamera() / toggleMic()
//   selectCamera(deviceId) / selectMic(deviceId)
//   refreshDevices()
//
// ZERO recording: there is no MediaRecorder call anywhere in this file or
// in packages/video. The stream exists only to feed a <video> preview
// element and the level meter; stopPreview()/unmount always stop every
// track.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getVideoProvider, NULL_VIDEO_PROVIDER } from '@/packages/video'

export function useNovaVideo() {
  const provider = useMemo(() => (typeof window !== 'undefined' ? getVideoProvider() : NULL_VIDEO_PROVIDER), [])
  const caps = useMemo(() => provider.capabilities(), [provider])

  const [supported, setSupported] = useState(false)
  const [secureContext, setSecureContext] = useState(true)
  const [permission, setPermission] = useState({ camera: 'unknown', microphone: 'unknown' })
  const [devices, setDevices] = useState({ cameras: [], microphones: [] })
  const [selectedCameraId, setSelectedCameraId] = useState(null)
  const [selectedMicId, setSelectedMicId] = useState(null)
  const [stream, setStream] = useState(null)
  const [starting, setStarting] = useState(false)
  const [cameraOn, setCameraOn] = useState(true)
  const [micOn, setMicOn] = useState(true)
  const [micLevel, setMicLevel] = useState(0)
  const [error, setError] = useState(null)
  const [online, setOnline] = useState(true)

  const streamRef = useRef(null)
  const levelMeterRef = useRef(null)

  // Hydrate client-only state after mount so SSR does not thrash.
  useEffect(() => {
    setSupported(provider.isSupported())
    setSecureContext(caps.secureContext)
    setOnline(typeof navigator !== 'undefined' ? navigator.onLine : true)
  }, [provider, caps])

  // Watch Permissions API where available (Chrome/Edge). Safari/Firefox
  // don't expose 'camera'/'microphone' to navigator.permissions.query in
  // all versions -- when unsupported this simply leaves permission at
  // 'unknown' until requestAccess() is actually tried, which is a safe,
  // honest fallback (never claim a permission state we can't verify).
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return
    let cameraStatus, micStatus
    navigator.permissions.query({ name: 'camera' }).then((p) => {
      cameraStatus = p
      setPermission((cur) => ({ ...cur, camera: p.state }))
      p.onchange = () => setPermission((cur) => ({ ...cur, camera: p.state }))
    }).catch(() => {})
    navigator.permissions.query({ name: 'microphone' }).then((p) => {
      micStatus = p
      setPermission((cur) => ({ ...cur, microphone: p.state }))
      p.onchange = () => setPermission((cur) => ({ ...cur, microphone: p.state }))
    }).catch(() => {})
    return () => { try { if (cameraStatus) cameraStatus.onchange = null } catch {}; try { if (micStatus) micStatus.onchange = null } catch {} }
  }, [])

  // Network status — surfaced in the UI so a candidate mid-interview knows
  // WHY things stalled (evaluate/complete calls) rather than guessing.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  const refreshDevices = useCallback(async () => {
    try {
      const d = await provider.listDevices()
      setDevices(d)
      return d
    } catch { return { cameras: [], microphones: [] } }
  }, [provider])

  const stopPreview = useCallback(() => {
    try { levelMeterRef.current?.stop() } catch {}
    levelMeterRef.current = null
    try { provider.stopStream(streamRef.current) } catch {}
    streamRef.current = null
    setStream(null)
    setMicLevel(0)
  }, [provider])

  const requestAccess = useCallback(async ({ video = true, audio = true } = {}) => {
    setStarting(true); setError(null)
    try {
      // Tear down any prior preview stream before requesting a new one
      // (e.g. switching cameras) so we never hold two device locks at once.
      stopPreview()
      const { stream: s } = await provider.requestAccess({
        video, audio,
        videoDeviceId: selectedCameraId || undefined,
        audioDeviceId: selectedMicId || undefined,
      })
      streamRef.current = s
      setStream(s)
      setCameraOn(!!s.getVideoTracks?.()[0]?.enabled)
      setMicOn(!!s.getAudioTracks?.()[0]?.enabled)
      setPermission({ camera: video ? 'granted' : 'unknown', microphone: audio ? 'granted' : 'unknown' })
      if (audio) {
        levelMeterRef.current = provider.attachLevelMeter(s, (lvl) => setMicLevel(lvl))
      }
      // Device labels only populate after a permission grant — refresh now.
      refreshDevices()
      return s
    } catch (e) {
      setError(e)
      if (e?.code === 'NotAllowedError' || e?.code === 'PermissionDeniedError' || e?.code === 'SecurityError') {
        setPermission({
          camera: video ? 'denied' : 'unknown',
          microphone: audio ? 'denied' : 'unknown',
        })
      }
      throw e
    } finally {
      setStarting(false)
    }
  }, [provider, selectedCameraId, selectedMicId, stopPreview, refreshDevices])

  const toggleCamera = useCallback(() => {
    const track = streamRef.current?.getVideoTracks?.()[0]
    if (!track) return
    track.enabled = !track.enabled
    setCameraOn(track.enabled)
  }, [])

  const toggleMic = useCallback(() => {
    const track = streamRef.current?.getAudioTracks?.()[0]
    if (!track) return
    track.enabled = !track.enabled
    setMicOn(track.enabled)
  }, [])

  const selectCamera = useCallback((deviceId) => { setSelectedCameraId(deviceId) }, [])
  const selectMic = useCallback((deviceId) => { setSelectedMicId(deviceId) }, [])

  // Re-request the preview stream whenever the user picks a different
  // device WHILE a preview is already live — a no-op if nothing is running
  // yet (the next manual requestAccess() call will pick up the selection).
  useEffect(() => {
    if (!streamRef.current) return
    requestAccess({ video: !!streamRef.current.getVideoTracks?.().length, audio: !!streamRef.current.getAudioTracks?.().length }).catch(() => {})
    // Intentionally NOT depending on requestAccess itself (it changes identity
    // whenever selectedCameraId/selectedMicId change, which would loop) --
    // only re-run when the user explicitly picks a new device id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCameraId, selectedMicId])

  // Cleanup on unmount / navigation — never leave a camera/mic light on.
  useEffect(() => {
    return () => {
      try { levelMeterRef.current?.stop() } catch {}
      try { provider.stopStream(streamRef.current) } catch {}
    }
  }, [provider])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onBeforeUnload = () => { try { provider.stopStream(streamRef.current) } catch {} }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onBeforeUnload)
    }
  }, [provider])

  return useMemo(() => ({
    supported, secureContext, permission, devices,
    selectedCameraId, selectedMicId, stream, starting,
    cameraOn, micOn, micLevel, error, online,
    requestAccess, stopPreview, toggleCamera, toggleMic,
    selectCamera, selectMic, refreshDevices,
    provider_name: provider.name,
  }), [
    supported, secureContext, permission, devices,
    selectedCameraId, selectedMicId, stream, starting,
    cameraOn, micOn, micLevel, error, online,
    requestAccess, stopPreview, toggleCamera, toggleMic,
    selectCamera, selectMic, refreshDevices,
    provider,
  ])
}
