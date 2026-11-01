'use client'
// The interviewer's live picture and sound, filling the whole call screen.
//
// Renders the live feed from the picture service and owns ONLY layout. All connection and lifecycle state lives in
// hooks/useInterviewAvatar.js (passed in as `avatar`); all interview intelligence stays on the server (this component
// never sees a question, an answer or a score). Nothing here says what the interviewer is: the picture is simply the
// interviewer, as on any video call. (The honest "AI-led interview" line is on the screen BEFORE the interview starts.)
//
// Mounting this component IS the "connect" trigger -- see the mount effect below -- because the <video>/<audio> nodes the
// picture service needs must exist before connect() can hand them over, and this is the one place in the tree where
// that is guaranteed true by the time an effect runs. The caller (packages/ui/interview/AvatarCall.jsx, which the
// interview page shows only for a video interview whose interviewer has a usable picture) never renders it as a stand-in
// for anything else.
//
// Why the <video> is muted: the connection hands the same stream to the <video> and to the <audio> (the service
// sends one stream with both tracks). An unmuted <video> would play the interviewer's voice a second time, a fraction of
// a second behind the first, as an echo. The <audio> element is the one that speaks.
import { useEffect } from 'react'
import { Loader2, AlertTriangle } from 'lucide-react'
import { cn } from '@/packages/utils/cn'

// Where the picture sits inside the screen when the screen is not the picture's shape (a phone held upright shows the
// middle of a wide picture): a little above the middle, because the face is in the upper half of a waist-up frame.
export const INTERVIEWER_FOCUS = '50% 24%'

export function InterviewerAvatarStage({ avatar, name = '', className = '' }) {
  useEffect(() => {
    avatar.connect()
    // Deliberately once-on-mount -- connect() is itself idempotent (a no-op while already connecting/connected), and this
    // component's lifetime IS the live interview's picture session; re-running on every prop/state change would tear
    // down and re-request a real, metered session for no reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Best-effort explicit play() alongside the autoPlay attribute. Browsers are stricter about autoplaying sound than
  // silent video; when the sound is refused the hook says so (avatar.audioBlocked) and the call screen offers a button.
  useEffect(() => {
    avatar.videoRef.current?.play?.().catch(() => {})
    avatar.audioRef.current?.play?.().catch(() => {})
  }, [avatar.status, avatar.videoRef, avatar.audioRef])

  const joining = avatar.status === 'idle' || avatar.status === 'connecting'

  return (
    <div
      className={cn('absolute inset-0 overflow-hidden bg-black', className)}
      data-testid="interviewer-stage"
      data-status={avatar.status}
      data-speaking={avatar.speaking ? 'true' : 'false'}
    >
      <video
        ref={avatar.videoRef}
        autoPlay
        playsInline
        muted
        data-testid="interviewer-video"
        aria-label="Interviewer video"
        className="absolute inset-0 h-full w-full object-cover"
        style={{ objectPosition: INTERVIEWER_FOCUS }}
      />
      <audio ref={avatar.audioRef} autoPlay />

      {joining && (
        <div
          role="status"
          aria-live="polite"
          data-testid="interviewer-joining"
          className="absolute inset-0 grid place-items-center bg-gradient-to-b from-zinc-900 via-zinc-950 to-black text-white/85"
        >
          <div className="flex flex-col items-center gap-3 px-6 text-center">
            <Loader2 className="h-7 w-7 animate-spin" aria-hidden="true" />
            <span className="text-sm">{name ? `Joining with ${name}…` : 'Joining…'}</span>
          </div>
        </div>
      )}
      {avatar.status === 'error' && (
        <div
          role="alert"
          className="absolute inset-0 grid place-items-center bg-black/70 text-amber-300"
          title="The interviewer is unavailable"
        >
          <AlertTriangle className="h-7 w-7" aria-hidden="true" />
        </div>
      )}
    </div>
  )
}
