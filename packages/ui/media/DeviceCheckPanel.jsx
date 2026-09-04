'use client'
// Phase B — DeviceCheckPanel. Phase C added the screen-sharing section;
// Phase D added the recording + playback section below.
//
// The "professional interview preview" the Media Foundation needs: a real
// camera preview bound to a real MediaStream, honest microphone/camera
// status derived from actual track state (never a cosmetic indicator), and
// permission-state-driven guidance copy. Built on hooks/useMediaController.js
// — this file owns ONLY presentation, never talks to the network. Recording
// (Phase D) is LOCAL-ONLY here too — this component never uploads a Blob
// anywhere, it only plays it back via an object URL the hook already
// created. Deliberately separate from packages/ui/nova/NovaVideoPresence.jsx
// (Phase 9's existing, tested, unmodified /interview video-presence layer —
// see browser-media-controller.js's header for why).
//
// Permissions are requested ONLY after the candidate explicitly clicks
// "Check my camera & microphone" (or, separately, "Share your screen")
// below — never on page load, never silently. Recording likewise only ever
// starts on an explicit "Start Recording" click (Phase D §5/§16 — never
// silent, and the UI must clearly show RECORDING while it's active).
//
// Phase C — screen sharing is deliberately its OWN independent control, not
// gated behind or bundled into the camera/mic check above: a candidate may
// want to test one without the other, and stopping one must never affect
// the other (enforced in the hook, not just here).
//
// Phase D — recording reads whichever of the camera/mic/screen-share
// sections above are ALREADY active; it never requests its own separate
// getUserMedia/getDisplayMedia grant. This is why the mode buttons below are
// disabled until the sources that mode needs are actually active — an
// honest reflection of hooks/useMediaController.js's own readiness check in
// startRecording(), not just a UI nicety.

import { useEffect, useRef, useState } from 'react'
import { Camera, CameraOff, Mic, MicOff, ShieldCheck, AlertTriangle, Loader2, Video, ScreenShare, ScreenShareOff, Circle, Square, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/packages/utils/cn'
import { useMediaController, PermissionState, RecordingState, RECORDING_MODES } from '@/hooks/useMediaController'

function guidanceFor(kind, permission) {
  const noun = kind === 'mic' ? 'Microphone' : 'Camera'
  const reason = kind === 'mic' ? 'the voice interview' : 'a video interview'
  if (permission === PermissionState.DENIED) return `${noun} access is required for ${reason}. It was blocked — click the ${kind === 'mic' ? 'microphone' : 'camera'} icon in your browser's address bar → Allow, then retry.`
  if (permission === PermissionState.UNAVAILABLE) return `No ${noun.toLowerCase()} was detected on this device. Connect one and retry, or continue without it if this interview doesn't require it.`
  if (permission === PermissionState.ERROR) return `Could not access your ${noun.toLowerCase()}. It may be in use by another app (Zoom, Teams, another tab) — close it and retry.`
  return null
}

// Phase C — screen-share guidance copy. Deliberately NEVER distinguishes
// "you clicked Block" from "you closed the picker" — getDisplayMedia()
// surfaces both as the identical NotAllowedError (see
// browser-media-controller.js's classifyScreenShareError doc comment), so
// claiming to know which one happened would be dishonest. Also never a raw
// browser exception string (§8 of the Phase C directive).
function screenShareGuidance(screenShare) {
  if (screenShare.permission === PermissionState.DENIED) return 'Screen sharing was cancelled. Start sharing again to continue.'
  if (screenShare.permission === PermissionState.UNAVAILABLE) return 'Your browser does not support screen sharing. Use a recent desktop Chrome or Edge.'
  if (screenShare.permission === PermissionState.ERROR) return screenShare.error?.userMessage || 'Could not start screen sharing. Try again.'
  if (screenShare.stopped && screenShare.stopReason === 'browser_native_stop') return 'Screen sharing was stopped from your browser\'s sharing controls. Share again to continue.'
  return null
}

function screenShareStatusLabel(screenShare) {
  if (screenShare.starting) return 'Requesting…'
  if (screenShare.active) return '✓ Active'
  if (screenShare.stopped) return '⚠ Stopped'
  return '○ Not active'
}

// Phase D — the three recording modes, their labels, and which of the
// mic/camera/screen sections above must be ACTIVE before that mode can
// start. Mirrors packages/media/browser-media-controller.js's
// buildRecordingComposition() exactly — this is presentation of the same
// requirement, not a second copy of the logic (the hook re-verifies before
// ever constructing a MediaRecorder, so a UI bug here can't bypass it).
const RECORDING_MODE_META = [
  { mode: RECORDING_MODES.CAMERA_MIC, label: 'Camera + Mic', requires: ['camera', 'mic'] },
  { mode: RECORDING_MODES.SCREEN_MIC, label: 'Screen + Mic', requires: ['screen', 'mic'] },
  { mode: RECORDING_MODES.CAMERA_SCREEN_MIC, label: 'Camera + Screen + Mic', requires: ['camera', 'screen', 'mic'] },
]

function sourcesReadyFor(media, requires) {
  return requires.every((r) => (r === 'camera' ? media.camera.active : r === 'mic' ? media.mic.active : media.screenShare.active))
}

function missingSourcesLabel(media, requires) {
  const names = { camera: 'camera', mic: 'microphone', screen: 'screen share' }
  const missing = requires.filter((r) => !(r === 'camera' ? media.camera.active : r === 'mic' ? media.mic.active : media.screenShare.active))
  if (!missing.length) return null
  return `Start ${missing.map((m) => names[m]).join(' and ')} above first.`
}

function recordingStatusLabel(recording) {
  if (recording.state === RecordingState.STARTING) return 'Starting…'
  if (recording.state === RecordingState.RECORDING) return '● RECORDING'
  if (recording.state === RecordingState.STOPPING) return 'Stopping…'
  if (recording.state === RecordingState.READY) return '✓ Ready'
  if (recording.state === RecordingState.ERROR) return 'Error'
  return 'Idle'
}

// Never a raw browser exception (§17 of the Phase D directive) — every
// recording error already carries a `.userMessage` set at the point it was
// thrown (packages/media/browser-media-controller.js / the hook), so this
// only supplies a neutral fallback rather than ever showing e.message/e.name.
function recordingGuidance(recording) {
  if (recording.state !== RecordingState.ERROR) return null
  return recording.error?.userMessage || 'Recording failed. Try again.'
}

function recordingEndedEarlyLabel(reason) {
  if (reason === 'microphone_ended') return 'Recording stopped early — the microphone disconnected.'
  if (reason === 'video_source_ended') return 'Recording stopped early — the camera or screen share stopped.'
  if (reason === 'max_duration_reached') return 'Recording stopped automatically at the maximum length for this preview (15 minutes).'
  return null
}

function formatDuration(ms) {
  const totalSec = Math.floor((ms || 0) / 1000)
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatBytes(bytes) {
  if (!bytes) return '0 KB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function DeviceCheckPanel({ requestVideo = true, requestAudio = true, allowScreenShare = false, allowRecording = false }) {
  const media = useMediaController()
  const videoElRef = useRef(null)
  const screenVideoElRef = useRef(null)
  const recordingPlaybackElRef = useRef(null)
  // Explicit "has the candidate initiated this check" state, deliberately
  // SEPARATE from the hook's own permission/stream state. This is what lets
  // "Stop preview" honestly return the panel all the way back to its
  // pre-check state (never show a lingering "granted" status with no active
  // preview) — see §10's cleanup requirement.
  const [began, setBegan] = useState(false)
  // Phase D — which mode the candidate has picked in the UI. Purely a
  // selection; startRecording() re-verifies readiness itself regardless of
  // what this says, so an out-of-date selection can never start an invalid
  // recording.
  const [selectedRecordingMode, setSelectedRecordingMode] = useState(RECORDING_MODES.CAMERA_MIC)
  // Phase E.1 — test-only opt-in toggle, see handleStartRecording below.
  const [extractAudioEnabled, setExtractAudioEnabled] = useState(false)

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

  // Phase C — bind the screen-share preview exactly the same honest way:
  // only ever attached while the real track is live, never assumed.
  useEffect(() => {
    const el = screenVideoElRef.current
    if (!el) return
    if (media.screenShare.stream && media.screenShare.active) {
      el.srcObject = media.screenShare.stream
      el.play?.().catch(() => {})
    } else {
      el.srcObject = null
    }
  }, [media.screenShare.stream, media.screenShare.active])

  // Phase D — bind the finished recording's Blob object URL for playback.
  // Only ever set once the hook has a real, non-empty, READY Blob — never
  // wired up speculatively while still RECORDING/STOPPING.
  useEffect(() => {
    const el = recordingPlaybackElRef.current
    if (!el) return
    if (media.recording.state === RecordingState.READY && media.recording.blobUrl) {
      el.src = media.recording.blobUrl
    } else {
      el.removeAttribute('src')
      el.load?.()
    }
  }, [media.recording.state, media.recording.blobUrl])

  const started = began
  const micGuidance = requestAudio ? guidanceFor('mic', media.mic.permission) : null
  const camGuidance = requestVideo ? guidanceFor('camera', media.camera.permission) : null
  const screenGuidance = allowScreenShare ? screenShareGuidance(media.screenShare) : null

  const handleCheck = () => { setBegan(true); media.requestAccess({ video: requestVideo, audio: requestAudio }).catch(() => {}) }
  const handleStop = () => { media.stop(); setBegan(false) }
  const handleShareScreen = () => { media.requestScreenShare().catch(() => {}) }
  const handleStopScreenShare = () => { media.stopScreenShare() }
  // Phase E.1 — test-only toggle for the opt-in parallel audio-only
  // extraction (hooks/useMediaController.js's startRecording(mode, {
  // extractAudio })). This debug page is the same REAL BROWSER test
  // infrastructure Phase D/E's own scripts already drive — never part of
  // the production /interview experience — so wiring this here (rather
  // than inventing a separate page) keeps Step 2/8's real-browser
  // measurement and readiness proof exercising the ACTUAL production hook
  // code, not a reimplementation of it.
  const handleStartRecording = () => { media.startRecording(selectedRecordingMode, { extractAudio: extractAudioEnabled }).catch(() => {}) }
  const handleStopRecording = () => { media.stopRecording() }
  const handleResetRecording = () => { media.resetRecording() }
  const handlePlaybackStop = () => {
    const el = recordingPlaybackElRef.current
    if (!el) return
    el.pause()
    el.currentTime = 0
  }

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

          {allowScreenShare && (
            <div className="mt-5 pt-5 border-t border-white/[0.06]" data-testid="device-check-screenshare-panel">
              <div className="flex items-center gap-2 mb-1">
                {media.screenShare.active ? <ScreenShare className="w-4 h-4 text-emerald-400" /> : <ScreenShareOff className="w-4 h-4 text-muted-foreground" />}
                <span className="text-sm font-medium">Screen sharing</span>
                <span
                  className={cn('text-sm', media.screenShare.active ? 'text-emerald-300 font-medium' : media.screenShare.stopped ? 'text-amber-300' : 'text-muted-foreground')}
                  data-testid="device-check-screenshare-status"
                >
                  {screenShareStatusLabel(media.screenShare)}
                </span>
              </div>
              <p className="text-[12px] text-muted-foreground leading-relaxed mb-3">
                Optional — lets an interviewer see a shared window, tab, or your whole screen. You choose exactly what to share in your browser&apos;s own picker; nothing is recorded or uploaded.
              </p>

              {/* Not user-visible copy — a machine-readable hook for tests
                  (and future real integration) to observe the last media
                  integrity event without this component needing to render
                  it as UI. See services/interview/media-integrity-events.js. */}
              <span
                hidden
                data-testid="device-check-screenshare-integrity-event"
                data-event={media.screenShare.lastIntegrityEvent ? JSON.stringify(media.screenShare.lastIntegrityEvent) : ''}
              />

              {media.screenShare.active && (
                <div className="rounded-2xl overflow-hidden border border-white/[0.08] bg-black/60 w-full sm:w-72 aspect-video mb-3">
                  <video ref={screenVideoElRef} autoPlay playsInline muted className="w-full h-full object-contain" aria-label="Your shared screen preview" data-testid="device-check-screenshare-video" />
                </div>
              )}

              <div className="flex items-center gap-2">
                {!media.screenShare.active ? (
                  <Button
                    variant="outline" size="sm"
                    onClick={handleShareScreen}
                    disabled={media.screenShare.starting || !media.screenShare.supported}
                    className="rounded-full h-8 text-[12px] gap-1.5"
                    data-testid="device-check-screenshare-start"
                  >
                    {media.screenShare.starting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScreenShare className="w-3.5 h-3.5" />}
                    {media.screenShare.stopped ? 'Share again' : 'Share your screen'}
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" onClick={handleStopScreenShare} className="rounded-full h-8 text-[12px] text-muted-foreground" data-testid="device-check-screenshare-stop">
                    Stop sharing
                  </Button>
                )}
              </div>

              {!media.screenShare.supported && (
                <div className="mt-3 flex items-center gap-2 text-[12px] text-amber-300" role="status">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                  Your browser does not support screen sharing.
                </div>
              )}
              {screenGuidance && (
                <div className="mt-3 flex items-start gap-2 text-[12px] text-red-300" role="alert" data-testid="device-check-screenshare-guidance">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>{screenGuidance}</span>
                </div>
              )}
            </div>
          )}

          {allowRecording && (
            <div className="mt-5 pt-5 border-t border-white/[0.06]" data-testid="device-check-recording-panel">
              <div className="flex items-center gap-2 mb-1">
                <Circle className={cn('w-3.5 h-3.5', media.recording.state === RecordingState.RECORDING ? 'text-red-500 fill-red-500 animate-pulse' : 'text-muted-foreground')} />
                <span className="text-sm font-medium">Recording (local preview only)</span>
                <span
                  className={cn(
                    'text-sm',
                    media.recording.state === RecordingState.RECORDING ? 'text-red-400 font-semibold'
                      : media.recording.state === RecordingState.READY ? 'text-emerald-300 font-medium'
                      : media.recording.state === RecordingState.ERROR ? 'text-red-300'
                      : 'text-muted-foreground'
                  )}
                  data-testid="device-check-recording-status"
                >
                  {recordingStatusLabel(media.recording)}
                  {media.recording.state === RecordingState.RECORDING ? ` ${formatDuration(media.recording.durationMs)}` : ''}
                </span>
              </div>
              <p className="text-[12px] text-muted-foreground leading-relaxed mb-3">
                Proves the recording pipeline end-to-end, right here in your browser. Nothing is uploaded — the recording stays on this device and disappears when you leave the page.
              </p>

              {(media.recording.state === RecordingState.IDLE || media.recording.state === RecordingState.ERROR) && (
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  {RECORDING_MODE_META.map(({ mode, label, requires }) => {
                    const ready = sourcesReadyFor(media, requires)
                    const active = selectedRecordingMode === mode
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setSelectedRecordingMode(mode)}
                        disabled={!ready}
                        data-testid={`device-check-recording-mode-${mode}`}
                        className={cn(
                          'text-[11px] uppercase tracking-wide px-3 py-1.5 rounded-full border transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
                          active ? 'border-purple-500/60 bg-purple-500/10 text-purple-200' : 'border-white/10 text-muted-foreground hover:text-foreground'
                        )}
                        title={ready ? undefined : missingSourcesLabel(media, requires)}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              )}

              {(media.recording.state === RecordingState.IDLE || media.recording.state === RecordingState.ERROR) && (
                <label className="flex items-center gap-2 mb-3 text-[12px] text-muted-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={extractAudioEnabled}
                    onChange={(e) => setExtractAudioEnabled(e.target.checked)}
                    data-testid="device-check-recording-extract-audio-toggle"
                  />
                  Also extract audio-only (Phase E.1 — transcription-ready artifact)
                </label>
              )}

              {(media.recording.state === RecordingState.IDLE || media.recording.state === RecordingState.ERROR) && (
                <>
                  {(() => {
                    const meta = RECORDING_MODE_META.find((m) => m.mode === selectedRecordingMode)
                    const ready = meta ? sourcesReadyFor(media, meta.requires) : false
                    const missing = meta ? missingSourcesLabel(media, meta.requires) : null
                    return (
                      <>
                        <Button
                          size="sm"
                          onClick={handleStartRecording}
                          disabled={!media.recording.supported || !ready || media.recording.state === RecordingState.STARTING}
                          className="bg-red-500 hover:bg-red-600 rounded-full h-8 text-[12px] gap-1.5"
                          data-testid="device-check-recording-start"
                        >
                          {media.recording.state === RecordingState.STARTING ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Circle className="w-3 h-3 fill-current" />}
                          Start Recording
                        </Button>
                        {!ready && missing && <div className="mt-2 text-[12px] text-muted-foreground">{missing}</div>}
                      </>
                    )
                  })()}
                  {!media.recording.supported && (
                    <div className="mt-3 flex items-center gap-2 text-[12px] text-amber-300" role="status">
                      <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                      Your browser does not support recording.
                    </div>
                  )}
                </>
              )}

              {media.recording.state === RecordingState.RECORDING && (
                <Button variant="outline" size="sm" onClick={handleStopRecording} className="rounded-full h-8 text-[12px] gap-1.5" data-testid="device-check-recording-stop">
                  <Square className="w-3 h-3 fill-current" /> Stop Recording
                </Button>
              )}

              {media.recording.state === RecordingState.STOPPING && (
                <div className="text-[12px] text-muted-foreground flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Finalizing recording…</div>
              )}

              {media.recording.state === RecordingState.READY && (
                <div className="space-y-2">
                  <video
                    ref={recordingPlaybackElRef}
                    controls
                    playsInline
                    className="w-full sm:w-80 rounded-2xl border border-white/[0.08] bg-black/60"
                    data-testid="device-check-recording-video"
                  />
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="sm" onClick={handlePlaybackStop} className="rounded-full h-8 text-[12px] gap-1.5 text-muted-foreground">
                      <Square className="w-3 h-3" /> Stop playback
                    </Button>
                    <Button variant="outline" size="sm" onClick={handleResetRecording} className="rounded-full h-8 text-[12px] gap-1.5" data-testid="device-check-recording-reset">
                      <RotateCcw className="w-3.5 h-3.5" /> Record again
                    </Button>
                  </div>
                  <div
                    className="text-[11px] text-muted-foreground font-mono"
                    data-testid="device-check-recording-meta"
                    data-duration-ms={media.recording.durationMs}
                    data-size-bytes={media.recording.sizeBytes}
                    data-mime-type={media.recording.mimeType || ''}
                    data-chunk-count={media.recording.chunkCount}
                    data-composition-used={media.recording.compositionUsed || ''}
                  >
                    {formatDuration(media.recording.durationMs)} · {formatBytes(media.recording.sizeBytes)} · {media.recording.mimeType} · {media.recording.chunkCount} chunk{media.recording.chunkCount === 1 ? '' : 's'}
                  </div>
                </div>
              )}

              {/* Phase E.1 — the independent audio-only extraction's own state,
                  exposed the same way the video recording's meta is above, for
                  real-browser Playwright tests to read (see
                  tests/e2e/audio-extraction.spec.js). Rendered whenever
                  extraction was ever attempted this recording (not just when
                  READY), so a real-browser test can also observe an ERROR
                  state — e.g. no microphone track available. */}
              {media.recording.audio.state !== RecordingState.IDLE && (
                <div
                  className="mt-2 text-[11px] text-muted-foreground font-mono"
                  data-testid="device-check-recording-audio-meta"
                  data-state={media.recording.audio.state}
                  data-size-bytes={media.recording.audio.sizeBytes}
                  data-mime-type={media.recording.audio.mimeType || ''}
                  data-chunk-count={media.recording.audio.chunkCount}
                  data-blob-url={media.recording.audio.blobUrl || ''}
                  data-error-code={media.recording.audio.error?.code || ''}
                >
                  audio: {media.recording.audio.state} · {formatBytes(media.recording.audio.sizeBytes)} · {media.recording.audio.mimeType || media.recording.audio.error?.code || ''}
                </div>
              )}

              {media.recording.endedEarlyReason && (media.recording.state === RecordingState.READY || media.recording.state === RecordingState.ERROR) && (
                <div className="mt-2 flex items-start gap-2 text-[12px] text-amber-300" role="status" data-testid="device-check-recording-ended-early">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>{recordingEndedEarlyLabel(media.recording.endedEarlyReason)}</span>
                </div>
              )}

              {recordingGuidance(media.recording) && (
                <div className="mt-3 flex items-start gap-2 text-[12px] text-red-300" role="alert" data-testid="device-check-recording-error">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>{recordingGuidance(media.recording)}</span>
                </div>
              )}
              {media.recording.state === RecordingState.ERROR && (
                <div className="mt-2">
                  <Button variant="outline" size="sm" onClick={handleResetRecording} className="rounded-full h-8 text-[12px]">Try again</Button>
                </div>
              )}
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
