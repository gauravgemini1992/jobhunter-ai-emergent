'use client'
// Phase 9 — NovaVideoPresence.
//
// Reusable video-presence UI built on hooks/useNovaVideo.js, styled to match
// the existing NotCookedJobs interview design language (glass cards,
// rounded-2xl/3xl, the same purple "interview" room accent, framer-motion
// fades) rather than a generic Zoom/Teams-style call UI.
//
// This file owns ONLY presentation + the small amount of local state needed
// to sequence consent → preview → countdown. It never itself talks to the
// network or touches MediaRecorder, and never evaluates anything about what
// the camera sees -- all scoring stays on
// services/interview/interview.service.js's existing transcript/answer
// pipeline, untouched by this file.
//
// Sept 2026 fix ("FINAL INTERVIEW + ADMIN ACCESS FIX", Section 2): video-mode
// interviews ARE now recorded and uploaded for later review — see
// app/(dashboard)/interview/page.jsx's separate hooks/useInterviewRecording.js
// integration (Phase F.1), which opens its OWN independent camera+mic stream
// alongside this component's preview-only one. That means the consent copy
// below — previously "Nothing is recorded, uploaded, or stored" — was no
// longer true and has been corrected. This file still never performs the
// recording/upload itself; it just must never again claim, on the product's
// behalf, that nothing does.

import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Camera, CameraOff, Mic, MicOff, WifiOff, ShieldCheck,
  AlertTriangle, Loader2, Pause, Play, Video,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/packages/utils/cn'

// ---------------------------------------------------------------------------
// Consent gate — shown BEFORE any getUserMedia call. Per the Phase 9 spec:
// explicitly name Camera + Microphone and state that nothing is recorded.
// ---------------------------------------------------------------------------
export function VideoConsentGate({ video, onEnable, onUseAudioInstead }) {
  const denied = video.permission.camera === 'denied' || video.permission.microphone === 'denied'
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
      className="rounded-3xl border border-purple-500/25 bg-purple-500/[0.04] p-5 md:p-6"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl grid place-items-center bg-purple-500/15 text-purple-300 flex-shrink-0">
          <Video className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg leading-tight">Turn on video presence</h3>
          <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
            This interview will use your <span className="text-foreground/90 font-medium">Camera</span> and{' '}
            <span className="text-foreground/90 font-medium">Microphone</span> for a live self-view while you
            answer. Your video and audio will be recorded and securely stored so you can review your interview
            performance afterward — it is never shared publicly or used for anything else.
          </p>

          {!video.supported && (
            <div className="mt-3 flex items-center gap-2 text-[12px] text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              Your browser does not support camera access. You can still continue with voice or text.
            </div>
          )}
          {!video.secureContext && video.supported && (
            <div className="mt-3 flex items-center gap-2 text-[12px] text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              A secure connection (HTTPS) is required for camera access.
            </div>
          )}
          {denied && (
            <div className="mt-3 flex items-center gap-2 text-[12px] text-red-300">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              Camera or microphone access was blocked. Click the camera icon in your address bar → Allow, then retry.
            </div>
          )}
          {video.error && !denied && (
            <div className="mt-3 flex items-center gap-2 text-[12px] text-red-300">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              {video.error.userMessage || 'Could not access your camera or microphone.'}
            </div>
          )}

          <div className="mt-4 flex items-center gap-2 flex-wrap">
            <Button
              onClick={onEnable}
              disabled={video.starting || !video.supported || !video.secureContext}
              className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-10 px-5 gap-2"
            >
              {video.starting ? <><Loader2 className="w-4 h-4 animate-spin" /> Requesting access…</> : <><ShieldCheck className="w-4 h-4" /> Enable camera &amp; mic</>}
            </Button>
            <button
              type="button"
              onClick={onUseAudioInstead}
              className="text-[12px] uppercase tracking-widest text-muted-foreground hover:text-foreground transition"
            >
              Use audio only instead
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  )
}

// ---------------------------------------------------------------------------
// Camera preview tile — the self-view. Mirrored like a typical webcam
// preview, muted (we never want to hear our own mic played back), with a
// mic-level bar along the bottom and a camera-off placeholder.
// ---------------------------------------------------------------------------
export function CameraPreviewTile({ video, size = 'md', className = '' }) {
  const videoElRef = useRef(null)

  useEffect(() => {
    const el = videoElRef.current
    if (!el) return
    if (video.stream) {
      el.srcObject = video.stream
      el.play?.().catch(() => {})
    } else {
      el.srcObject = null
    }
  }, [video.stream])

  const dims = size === 'lg' ? 'w-full aspect-video max-w-md' : 'w-40 h-28 sm:w-48 sm:h-32'

  return (
    <div className={cn('relative rounded-2xl overflow-hidden border border-white/[0.08] bg-black/60', dims, className)}>
      {video.stream && video.cameraOn ? (
        <video
          ref={videoElRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-cover"
          style={{ transform: 'scaleX(-1)' }}
          aria-label="Your camera preview"
        />
      ) : (
        <div className="w-full h-full grid place-items-center text-muted-foreground">
          <CameraOff className="w-6 h-6" />
        </div>
      )}

      {/* Mic level meter — bottom overlay bar */}
      {video.stream && video.micOn && (
        <div className="absolute left-2 right-2 bottom-2 h-1 rounded-full bg-white/10 overflow-hidden" aria-hidden="true">
          <div
            className="h-full bg-emerald-400 transition-[width] duration-100"
            style={{ width: `${Math.min(100, video.micLevel)}%` }}
          />
        </div>
      )}
      {video.stream && !video.micOn && (
        <div className="absolute left-2 bottom-2 text-red-300" title="Microphone muted">
          <MicOff className="w-3.5 h-3.5" />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Compact control row: camera toggle, mic toggle, device selectors.
// ---------------------------------------------------------------------------
// `showMic={false}` leaves the microphone switch out: on the interview call it only silences the RECORDING of the candidate, while the
// words the interviewer hears come from the browser's own speech recogniser, which keeps listening. A switch that looks like
// "mute" and does not stop the listening would be worse than none; on the call, Pause is what turns the microphone off.
// `large` makes the buttons 44 px, the size a finger needs on a phone.
export function VideoControlsBar({ video, showMic = true, large = false }) {
  const hasMultiCam = video.devices.cameras.length > 1
  const hasMultiMic = video.devices.microphones.length > 1
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <IconToggle
        active={video.cameraOn}
        onClick={video.toggleCamera}
        onLabel="Turn camera off"
        offLabel="Turn camera on"
        onIcon={<Camera className="w-4 h-4" />}
        offIcon={<CameraOff className="w-4 h-4" />}
        large={large}
      />
      {showMic ? (
        <IconToggle
          active={video.micOn}
          onClick={video.toggleMic}
          onLabel="Mute microphone"
          offLabel="Unmute microphone"
          onIcon={<Mic className="w-4 h-4" />}
          offIcon={<MicOff className="w-4 h-4" />}
          large={large}
        />
      ) : null}
      {hasMultiCam && (
        <Select value={video.selectedCameraId || undefined} onValueChange={video.selectCamera}>
          <SelectTrigger className="h-9 rounded-full text-[11px] bg-white/[0.03] border-white/10 px-3 w-auto min-w-[130px]">
            <SelectValue placeholder="Camera" />
          </SelectTrigger>
          <SelectContent>
            {video.devices.cameras.map((d) => <SelectItem key={d.deviceId} value={d.deviceId}>{d.label}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {hasMultiMic && (
        <Select value={video.selectedMicId || undefined} onValueChange={video.selectMic}>
          <SelectTrigger className="h-9 rounded-full text-[11px] bg-white/[0.03] border-white/10 px-3 w-auto min-w-[130px]">
            <SelectValue placeholder="Microphone" />
          </SelectTrigger>
          <SelectContent>
            {video.devices.microphones.map((d) => <SelectItem key={d.deviceId} value={d.deviceId}>{d.label}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}

function IconToggle({ active, onClick, onLabel, offLabel, onIcon, offIcon, large = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={active ? onLabel : offLabel}
      title={active ? onLabel : offLabel}
      className={cn(
        large ? 'w-11 h-11' : 'w-9 h-9',
        'rounded-full grid place-items-center border transition',
        active ? 'border-purple-500/50 bg-purple-500/10 text-purple-300' : 'border-red-500/40 bg-red-500/10 text-red-300'
      )}
    >
      {active ? onIcon : offIcon}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Network status chip — surfaced so a mid-interview stall has a visible
// explanation instead of looking broken.
// ---------------------------------------------------------------------------
export function NetworkStatusChip({ online }) {
  if (online) return null
  return (
    <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.22em] rounded-full border border-red-500/40 bg-red-500/10 text-red-300 px-2.5 py-1">
      <WifiOff className="w-3 h-3" /> Offline — reconnecting…
    </span>
  )
}

// ---------------------------------------------------------------------------
// Countdown — plays once right before the live phase starts.
// ---------------------------------------------------------------------------
export function VideoCountdown({ seconds = 3, onDone }) {
  const [n, setN] = useState(seconds)
  // BUGFIX (2026-09-14) — `onDone` is an inline callback re-created on every
  // parent render (InterviewPage re-renders continuously while a video-mode
  // preview stream's mic-level meter is live — see the emit-rate fix in
  // browser-video-provider.js/browser-media-controller.js). With `onDone` in
  // this effect's dependency array, EVERY parent render tore down the
  // in-flight 800ms setTimeout via cleanup and immediately rescheduled a
  // fresh one, so the timer could never survive long enough to fire and the
  // countdown froze at its initial value forever ("starting in 3…", reported
  // live in production). Stash the latest `onDone` in a ref instead — kept
  // current on every render via a plain (non-effect) assignment — so the
  // timer effect depends only on `n` and is immune to callback-identity
  // churn from the parent, however frequent.
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone
  useEffect(() => {
    if (n <= 0) { onDoneRef.current?.(); return }
    const t = setTimeout(() => setN((v) => v - 1), 800)
    return () => clearTimeout(t)
  }, [n])
  return (
    <div className="grid place-items-center py-10" aria-live="assertive" role="status">
      <AnimatePresence mode="wait">
        <motion.div
          key={n}
          initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.3 }}
          transition={{ duration: 0.4 }}
          className="font-display text-6xl text-purple-300"
        >
          {n > 0 ? n : 'Go'}
        </motion.div>
      </AnimatePresence>
      <div className="mt-2 text-[10px] uppercase tracking-[0.28em] text-muted-foreground">Get comfortable — starting…</div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pause overlay — shown across the camera tile while paused. Camera track is
// disabled while paused (privacy default); resuming re-enables it.
// ---------------------------------------------------------------------------
export function PauseResumeButton({ paused, onPause, onResume, disabled }) {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={paused ? onResume : onPause}
      disabled={disabled}
      className="rounded-full h-9 px-4 gap-1.5 border-white/10 text-[12px]"
    >
      {paused ? <><Play className="w-3.5 h-3.5" /> Resume</> : <><Pause className="w-3.5 h-3.5" /> Pause</>}
    </Button>
  )
}

// ---------------------------------------------------------------------------
// Compact diagnostics note — same spirit as the interview page's existing
// VoiceDiagnosticsPanel, scoped to camera/browser support.
// ---------------------------------------------------------------------------
export function VideoDiagnosticsNote({ video }) {
  const verdict = !video.secureContext
    ? { level: 'error', label: 'HTTPS required for camera access.' }
    : !video.supported
    ? { level: 'error', label: 'This browser does not support camera access. Try Chrome, Edge, Firefox, or Safari.' }
    : video.permission.camera === 'denied'
    ? { level: 'error', label: 'Camera permission denied — allow it in your browser settings to use video mode.' }
    : { level: 'ok', label: 'Camera ready.' }
  const tone = verdict.level === 'ok'
    ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'
    : 'text-red-300 border-red-500/40 bg-red-500/10'
  return (
    <div className={cn('flex items-center gap-2 text-[11px] rounded-full border px-3 py-1.5 w-fit', tone)}>
      {verdict.level === 'ok' ? <ShieldCheck className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
      {verdict.label}
    </div>
  )
}
