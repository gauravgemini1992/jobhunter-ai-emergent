'use client'
// Part C — REAL-TIME AI INTERVIEWER AVATAR, presentational half.
//
// Renders the interviewer's live Simli video/audio feed. Owns ONLY layout —
// all connection/lifecycle state lives in hooks/useInterviewAvatar.js
// (passed in as `avatar`); all interview intelligence stays entirely
// server-side (this component never sees a question, an answer, or a
// score — requirement 2's boundary). Styled to echo packages/ui/nova/
// NovaVideoPresence.jsx's CameraPreviewTile (rounded, dark glass border) so
// the interviewer's tile and the candidate's own camera tile read as one
// consistent design language, not two different products bolted together.
//
// Mounting this component IS the "connect the avatar" trigger — see the
// mount effect below — because the <video>/<audio> DOM nodes SimliClient
// needs must exist before useInterviewAvatar's connect() can hand them to
// the SDK, and this is the one place in the tree where that is guaranteed
// true by the time an effect runs. The caller (app/(dashboard)/interview/
// page.jsx) only ever renders this when videoMode is on AND the session's
// assigned character actually has a usable avatar asset
// (session.avatar.available) — never a fake/placeholder substitute
// (requirement 12).
import { useEffect } from 'react'
import { Loader2, AlertTriangle } from 'lucide-react'
import { cn } from '@/packages/utils/cn'

export function InterviewerAvatarStage({ avatar, size = 'lg', className = '' }) {
  useEffect(() => {
    avatar.connect()
    // Deliberately once-on-mount — connect() is itself idempotent (a no-op
    // while already connecting/connected), and this component's lifetime
    // IS the live interview's avatar session; re-running on every
    // prop/state change would tear down and re-request a real, metered
    // Simli session for no reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Best-effort explicit play() alongside the autoPlay attribute — mirrors
  // CameraPreviewTile's own el.play?.().catch(() => {}) pattern. Browsers
  // are stricter about autoplaying audio-with-sound than silent video; this
  // is a known, accepted limitation (shared with the existing browser-TTS
  // voice pipeline, which has the exact same autoplay dependency) rather
  // than a bespoke "tap to unmute" affordance, which is out of scope here.
  useEffect(() => {
    avatar.videoRef.current?.play?.().catch(() => {})
    avatar.audioRef.current?.play?.().catch(() => {})
  }, [avatar.status, avatar.videoRef, avatar.audioRef])

  // A real person on a video call, not a badge: the large size is a roomy rounded tile so the face is
  // big enough to read expressions and lip movement (the earlier 160-192px circle shrank a waist-up
  // frame down to a thumbnail). The feed is square (Simli's default 768x768), so the tile stays square.
  const dims = size === 'lg' ? 'w-60 h-60 sm:w-72 sm:h-72' : size === 'md' ? 'w-32 h-32' : 'w-16 h-16'
  const shape = size === 'lg' ? 'rounded-3xl' : 'rounded-2xl'

  return (
    <div className={cn('relative overflow-hidden border border-white/[0.08] bg-black/60 shadow-xl shadow-black/30', shape, dims, className)}>
      <video
        ref={avatar.videoRef}
        autoPlay
        playsInline
        className="w-full h-full object-cover object-top"
        aria-label="Live AI interviewer"
      />
      <audio ref={avatar.audioRef} autoPlay />

      {avatar.status === 'connecting' && (
        <div className="absolute inset-0 grid place-items-center bg-black/50 text-white/80" aria-live="polite">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      )}
      {avatar.status === 'error' && (
        <div
          className="absolute inset-0 grid place-items-center bg-black/60 text-amber-300"
          title={avatar.error?.message || 'Interviewer avatar unavailable'}
        >
          <AlertTriangle className="w-6 h-6" />
        </div>
      )}
      {avatar.speaking && (
        <span className={cn('absolute inset-0 border-2 border-purple-400/70 animate-pulse', shape)} aria-hidden="true" />
      )}
    </div>
  )
}
