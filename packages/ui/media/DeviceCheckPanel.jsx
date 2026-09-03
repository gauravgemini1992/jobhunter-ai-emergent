'use client'
// Phase B — DeviceCheckPanel.
//
// The "professional interview preview" the Media Foundation needs: a real
// camera preview bound to a real MediaStream, honest microphone/camera
// status derived from actual track state (never a cosmetic indicator), and
// permission-state-driven guidance copy. Built on hooks/useMediaController.js
// — this file owns ONLY presentation, never talks to the network, never
// records. Deliberately separate from packages/ui/nova/NovaVideoPresence.jsx
// (Phase 9's existing, tested, unmodified /interview video-presence layer —
// see browser-media-controller.js's header for why).
//
// Permissions are requested ONLY after the candidate explicitly clicks
// "Check my camera & microphone" below — never on page load, never silently.

import { useEffect, useRef, useState } from 'react'
import { Camera, CameraOff, Mic, MicOff, ShieldCheck, AlertTriangle, Loader2, Video } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/packages/utils/cn'
import { useMediaController, PermissionState } from '@/hooks/useMediaController'

function guidanceFor(kind, permission) {
  const noun = kind === 'mic' ? 'Microphone' : 'Camera'
  const reason = kind === 'mic' ? 'the voice interview' : 'a video interview'
  if (permission === PermissionState.DENIED) return `${noun} access is required for ${reason}. It was blocked — click the ${kind === 'mic' ? 'microphone' : 'camera'} icon in your browser's address bar → Allow, then retry.`
  if (permission === PermissionState.UNAVAILABLE) return `No ${noun.toLowerCase()} was detected on this device. Connect one and retry, or continue without it if this interview doesn't require it.`
  if (permission === PermissionState.ERROR) return `Could not access your ${noun.toLowerCase()}. It may be in use by another app (Zoom, Teams, another tab) — close it and retry.`
  return null
}

export function DeviceCheckPanel({ requestVideo = true, requestAudio = true }) {
  const media = useMediaController()
  const videoElRef = useRef(null)
  // Explicit "has the candidate initiated this check" state, deliberately
  // SEPARATE from the hook's own permission/stream state. This is what lets
  // "Stop preview" honestly return the panel all the way back to its
  // pre-check state (never show a lingering "granted" status with no active
  // preview) — see §10's cleanup requirement.
  const [began, setBegan] = useState(false)

  useEffect(() => {
    const el = videoElRef.current
    if (!el) return
    if (media.stream && media.camera.active) {
      el.srcObject = media.stream
      el.play?.().catch(() => {})
    } else {
      el.srcObject = null
    }
  }, [media.stream, media.camera.active])

  const started = began
  const micGuidance = requestAudio ? guidanceFor('mic', media.mic.permission) : null
  const camGuidance = requestVideo ? guidanceFor('camera', media.camera.permission) : null

  const handleCheck = () => { setBegan(true); media.requestAccess({ video: requestVideo, audio: requestAudio }).catch(() => {}) }
  const handleStop = () => { media.stop(); setBegan(false) }

  return (
    <div className="rounded-3xl border border-white/[0.08] bg-white/[0.02] p-5 md:p-6" data-testid="device-check-panel">
      <div className="flex items-start gap-3 mb-4">
        <div className="w-10 h-10 rounded-2xl grid place-items-center bg-purple-500/15 text-purple-300 flex-shrink-0">
          <Video className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg leading-tight">Check your camera &amp; microphone</h3>
          <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
            This checks that your {requestAudio && requestVideo ? 'camera and microphone are' : requestAudio ? 'microphone is' : 'camera is'} working before an interview.
            {' '}Nothing is recorded, uploaded, or stored — the {requestVideo ? 'preview stays on your device' : 'check runs locally'} for this page only.
          </p>

          {!media.supported && (
            <div className="mt-3 flex items-center gap-2 text-[12px] text-amber-300" role="status">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              Your browser does not support camera/microphone access.
            </div>
          )}
          {!media.secureContext && media.supported && (
            <div className="mt-3 flex items-center gap-2 text-[12px] text-amber-300" role="status">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              A secure connection (HTTPS) is required.
            </div>
          )}

          {!started && (
            <div className="mt-4">
              <Button
                onClick={handleCheck}
                disabled={media.starting || !media.supported || !media.secureContext}
                className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-10 px-5 gap-2"
                data-testid="device-check-start"
              >
                {media.starting ? <><Loader2 className="w-4 h-4 animate-spin" /> Requesting access…</> : <><ShieldCheck className="w-4 h-4" /> Check my camera &amp; microphone</>}
              </Button>
            </div>
          )}

          {started && (
            <div className="mt-4 space-y-4">
              {requestVideo && (
                <div className="flex flex-col sm:flex-row items-start gap-4">
                  <div className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-black/60 w-full sm:w-56 aspect-video flex-shrink-0">
                    {media.stream && media.camera.active ? (
                      <video
                        ref={videoElRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-full h-full object-cover"
                        style={{ transform: 'scaleX(-1)' }}
                        aria-label="Your camera preview"
                        data-testid="device-check-video"
                      />
                    ) : (
                      <div className="w-full h-full grid place-items-center text-muted-foreground">
                        <CameraOff className="w-6 h-6" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0 space-y-2">
                    <StatusRow
                      icon={media.camera.active ? Camera : CameraOff}
                      label="Camera"
                      status={media.camera.active ? 'Camera ready' : statusLabel(media.camera.permission)}
                      good={media.camera.active}
                      testId="device-check-camera-status"
                    />
                    {media.devices.cameras.length > 1 && (
                      <Select value={media.camera.deviceId || undefined} onValueChange={media.selectCamera}>
                        <SelectTrigger className="h-9 rounded-full text-[11px] bg-white/[0.03] border-white/10 px-3 w-full sm:w-auto sm:min-w-[160px]">
                          <SelectValue placeholder="Camera" />
                        </SelectTrigger>
                        <SelectContent>
                          {media.devices.cameras.map((d) => <SelectItem key={d.deviceId} value={d.deviceId}>{d.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )}
                    {camGuidance && (
                      <div className="flex items-start gap-2 text-[12px] text-red-300" role="alert">
                        <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                        <span>{camGuidance}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {requestAudio && (
                <div className="space-y-2">
                  <StatusRow
                    icon={media.mic.active ? Mic : MicOff}
                    label="Microphone"
                    status={media.mic.active ? (media.mic.activity === 'active' ? 'MIC ACTIVE' : 'MIC READY') : statusLabel(media.mic.permission)}
                    good={media.mic.active}
                    testId="device-check-mic-status"
                  />
                  {media.mic.active && (
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden w-full max-w-xs" aria-hidden="true">
                      <div
                        className={cn('h-full transition-[width] duration-100', media.mic.activity === 'active' ? 'bg-emerald-400' : 'bg-emerald-400/40')}
                        style={{ width: `${Math.min(100, media.mic.level)}%` }}
                        data-testid="device-check-mic-level"
                      />
                    </div>
                  )}
                  {media.devices.microphones.length > 1 && (
                    <Select value={media.mic.deviceId || undefined} onValueChange={media.selectMic}>
                      <SelectTrigger className="h-9 rounded-full text-[11px] bg-white/[0.03] border-white/10 px-3 w-full sm:w-auto sm:min-w-[160px]">
                        <SelectValue placeholder="Microphone" />
                      </SelectTrigger>
                      <SelectContent>
                        {media.devices.microphones.map((d) => <SelectItem key={d.deviceId} value={d.deviceId}>{d.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                  {micGuidance && (
                    <div className="flex items-start gap-2 text-[12px] text-red-300" role="alert">
                      <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                      <span>{micGuidance}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <Button variant="outline" size="sm" onClick={handleCheck} disabled={media.starting} className="rounded-full h-8 text-[12px]" data-testid="device-check-retry">
                  {media.starting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Retry'}
                </Button>
                <Button variant="ghost" size="sm" onClick={handleStop} className="rounded-full h-8 text-[12px] text-muted-foreground" data-testid="device-check-stop">
                  Stop preview
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function statusLabel(permission) {
  if (permission === PermissionState.REQUESTING) return 'Requesting…'
  if (permission === PermissionState.DENIED) return 'Access denied'
  if (permission === PermissionState.UNAVAILABLE) return 'Not available'
  if (permission === PermissionState.ERROR) return 'Error'
  return 'Not started'
}

function StatusRow({ icon: Icon, label, status, good, testId }) {
  return (
    <div className="flex items-center gap-2 text-sm" data-testid={testId}>
      <Icon className={cn('w-4 h-4 flex-shrink-0', good ? 'text-emerald-400' : 'text-muted-foreground')} />
      <span className="text-foreground/90">{label}:</span>
      <span className={good ? 'text-emerald-300 font-medium' : 'text-muted-foreground'}>{status}</span>
    </div>
  )
}
