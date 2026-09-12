'use client'
// Sept 2026 — "FINAL INTERVIEW + ADMIN ACCESS FIX" directive, Section 1
// (Microphone reliability).
//
// PROBLEM (confirmed by reading app/(dashboard)/interview/page.jsx before
// this fix): the voice/text interview flow's mic handling was a single
// ad-hoc `navigator.mediaDevices.getUserMedia({audio:true})` call inside
// beginQuestioning(), stopped again immediately ("we only needed the
// permission grant"). On denial it showed exactly one `toast.error(...)`
// and then STILL called `setPhase('live')` unconditionally — so the
// candidate landed in a live interview that LOOKED normal ("Tap the mic to
// start answering") with no persistent indication anything was wrong, no
// device list, no way to tell "no mic exists" apart from "mic exists but
// blocked", and no detection at all of a mic that disconnects mid-interview
// (only Web Speech API's own `audio-capture` error covered that, and only
// when the browser's recognizer happens to notice). That inconsistency
// between the one-shot toast and the calm-looking live UI is the literal
// "unacceptable default experience" the directive names.
//
// FIX: reuse — never re-implement — the ALREADY-BUILT, ALREADY-TESTED
// (yarn test:media-controller / test:recording-controller) permission state
// machine in hooks/useMediaController.js. This is a THIN, audio-ONLY wrapper
// around it (same shape as hooks/useInterviewRecording.js's own wrapper),
// opening its OWN independent mic-monitoring stream — never sharing state
// with useNovaVideo's camera preview or useInterviewRecording's recording
// stream. This mirrors the exact "independent streams, independently
// cleaned up" pattern Phase F.1 already established and proved safe in this
// codebase (see that hook's header) — a THIRD concurrent, audio-only stream
// is a small, low-risk extension of an already-validated pattern, not a new
// architecture.
//
// This gives voice/text-mode interviews, for the first time, the SAME real
// capabilities video-mode recording already gets for free from
// useMediaController:
//   - a genuine PermissionState machine (UNKNOWN/REQUESTING/GRANTED/DENIED/
//     UNAVAILABLE/ERROR) instead of a fire-and-forget probe whose result was
//     discarded the moment the toast faded.
//   - real device enumeration (`devices`, the microphones array) with LIVE
//     updates on plug/unplug (`navigator.mediaDevices` 'devicechange' —
//     already wired inside useMediaController, nothing new to build).
//   - REAL mid-interview mic-loss detection via the mic track's native
//     'ended' event (already-tested `watchTrackEnded`) — not a guess, not a
//     poll, and independent of whether the browser's own SpeechRecognition
//     happens to surface an `audio-capture` error for the same event.
//   - live mic level/activity (Web Audio AnalyserNode, already built) so the
//     UI can show a real "the mic is picking up sound" signal — earlier and
//     more concrete feedback than waiting for a transcribed word to appear.
//   - a retry() safe to call repeatedly from a real user gesture (the Retry
//     button's own onClick IS the gesture iOS/Safari requires — same
//     pattern as the original inline probe, just now repeatable instead of
//     one-shot).
//
// Deliberately NOT touched: useNovaVoice.js's own SpeechRecognition-driven
// capture. The Web Speech API manages its own internal audio path with no
// JS-visible MediaStreamTrack — there is nothing in that path for this hook
// to monitor, and this hook never calls startListen/stopListen itself. Its
// stream exists purely for permission/device/level monitoring, running
// ALONGSIDE (never instead of) whatever SpeechRecognition is doing
// internally. Because this hook already confirms the permission grant,
// page.jsx passes `skipPermissionCheck: true` to useNovaVoice.startListen()
// once this hook reports GRANTED + active, avoiding a second, redundant
// getUserMedia prompt on every "tap the mic" click.
import { useCallback, useMemo } from 'react'
import { useMediaController, PermissionState } from '@/hooks/useMediaController'

export { PermissionState }

export function useMicHealth() {
  const media = useMediaController()

  // Requests audio-only access (video explicitly false — this hook must
  // never touch the camera). Resolves { ok: true } on success or
  // { ok: false, error } on failure — a plain return value, deliberately
  // NOT relying on the caller re-reading this hook's own state right after
  // awaiting (React state updates from the underlying setMicPermission()
  // call are not visible in this same closure until the next render, so a
  // caller that needs to branch on the outcome immediately must use the
  // returned error, e.g. err.name/err.code — exactly the same DOMException
  // fields the original inline getUserMedia probe already branched on).
  // Safe to call repeatedly (e.g. from a Retry button) — useMediaController
  // itself tears down any prior stream before minting a new one.
  const requestAccess = useCallback(async () => {
    try {
      await media.requestAccess({ video: false, audio: true })
      return { ok: true }
    } catch (error) {
      return { ok: false, error }
    }
  }, [media])

  const retry = useCallback(() => requestAccess(), [requestAccess])

  // Hardware-only release — never leave the mic light on once the
  // interview's done with it (restart/complete/unmount). Unmount/navigation
  // cleanup is already handled INSIDE useMediaController itself (unmount +
  // beforeunload + pagehide), so this hook needs no cleanup effect of its
  // own for that — this is only for explicit, in-flow release points.
  const release = useCallback(() => { media.stop() }, [media])

  return useMemo(() => ({
    supported: media.supported,
    starting: media.starting,
    permission: media.mic.permission,
    active: media.mic.active,
    level: media.mic.level,
    activity: media.mic.activity,
    error: media.mic.error,
    devices: media.devices.microphones,
    requestAccess,
    retry,
    release,
    refreshDevices: media.refreshDevices,
  }), [
    media.supported, media.starting,
    media.mic.permission, media.mic.active, media.mic.level, media.mic.activity, media.mic.error,
    media.devices.microphones,
    requestAccess, retry, release, media.refreshDevices,
  ])
}
