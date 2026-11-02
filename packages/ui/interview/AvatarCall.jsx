'use client'
// The video interview as a call: the interviewer fills the screen, your own picture sits small in a corner, and the only
// things written on top are the few a call has -- who you are talking to, how far along you are, and a slim bar of
// controls. The question is ASKED, out loud, by the interviewer; it is not written on the screen (unless the candidate
// turns captions on, mutes the interviewer, or the question could not be spoken). There is no "thinking" label, no
// spinner under the face and no request to wait: while an answer is being noted there is a still pen and "Noting your answer".
// The name chip carries the interviewer's name and, beside it, the role ("Interviewer"); the honest "AI-led interview" line
// is on the screen BEFORE the interview starts (app/(dashboard)/interview/page.jsx, WelcomePhase).
//
// What it shows, and when (every wording rule is a plain function in lib/interview/conversation-turns.js, tested in
// tests/interview/conversation-turns.mjs):
//   * status      callStatus(): most states are only announced to screen readers; a line is written on the screen
//                 only when the candidate has to know something (paused, wrapping up, trying again, "I cannot hear
//                 you", typing, a long quiet moment, "Noting your answer" between the answer and the next question).
//   * your words  what the microphone has heard so far, small, at the bottom -- the proof that you are being heard.
//   * question    questionTextVisible(): only with captions on, the interviewer muted, or speech that failed.
//   * controls    mic state (not a button: nothing to press; Pause is what turns the microphone off), camera, hear the question again, captions,
//                 mute the interviewer, type instead, pause, end.
//
// This component owns layout only. The conversation itself (when the microphone opens, when an answer is sent, the
// interviewer's voice) lives in the interview page and hooks/useInterviewAvatar.js. It is shown through a portal so it
// covers the whole viewport whatever the dashboard shell around it does.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle, Captions, CaptionsOff, Keyboard, Loader2, Mic, MicOff, Pause, PenLine, PhoneOff, Play, RotateCcw, Send, Volume2, VolumeX,
} from 'lucide-react'
import { cn } from '@/packages/utils/cn'
import { interviewerIdentity, presenceMark } from '@/lib/interview/presence'
import { InterviewerAvatarStage } from '@/packages/ui/interview/InterviewerAvatarStage'
import { CameraPreviewTile, VideoControlsBar, NetworkStatusChip } from '@/packages/ui/nova/NovaVideoPresence'

// Above the dashboard's top bar (z-30) and the assistant orb (z-40); below menus and dialogs (z-50), so the camera and
// microphone pickers still open on top of the call.
const CALL_LAYER = 'z-[45]'
// How long "End the interview now?" waits before it goes away by itself.
export const END_CONFIRM_MS = 8000

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function CallButton({ label, onClick, disabled = false, pressed, danger = false, testId, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      data-testid={testId}
      className={cn(
        'grid h-11 w-11 place-items-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:opacity-35',
        danger ? 'border-red-300/40 bg-red-500/90 text-white hover:bg-red-500'
          : pressed ? 'border-white/40 bg-white/25 text-white'
          : 'border-white/15 bg-white/10 text-white/90 hover:bg-white/20',
      )}
    >
      {children}
    </button>
  )
}

// Whose turn it is, without a word: green and pulsing while the microphone is listening, purple while the interviewer
// talks, dim otherwise. Not a button -- there is nothing to press on a call where the other side listens by itself.
function TurnMark({ indicator, label, phase }) {
  const mark = presenceMark({ indicator })
  const Icon = mark.kind === 'speaking' ? Volume2 : mark.kind === 'noting' ? PenLine : mark.kind === 'paused' ? MicOff : Mic
  const live = mark.animated
  return (
    <div
      role="img"
      aria-label={label}
      data-testid="conversation-orb"
      data-phase={phase}
      data-indicator={indicator}
      className={cn(
        'grid h-11 w-11 flex-shrink-0 select-none place-items-center rounded-full text-white transition-shadow',
        indicator === 'listening' ? 'bg-gradient-to-br from-emerald-500/85 to-emerald-700/85 shadow-[0_0_28px_rgba(52,211,153,0.4)]'
          : indicator === 'speaking' ? 'bg-gradient-to-br from-purple-500/90 to-primary/90 shadow-[0_0_28px_rgba(168,139,250,0.45)]'
          : 'border border-white/15 bg-white/10 text-white/60',
        live && 'motion-safe:animate-pulse',
      )}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
    </div>
  )
}

/**
 * @param {object}  p
 * @param {object}  p.avatar              the useInterviewAvatar() result: connection state, the <video>/<audio> refs, audioBlocked
 * @param {object}  p.video               the useNovaVideo() result: the candidate's own camera and microphone
 * @param {string}  [p.name]              the interviewer's name
 * @param {string}  [p.progress]          "Question 2 of 5"
 * @param {string}  [p.timer]             "00:42"
 * @param {boolean} [p.recording]         the interview is being recorded (shows REC)
 * @param {{phase: string, label: string, visible: boolean}} p.status   callStatus()
 * @param {string}  [p.indicator]         conversationStatus().indicator: 'speaking' | 'listening' | 'paused' | ...
 * @param {string}  [p.ownWords]          what the candidate has said so far (already shortened)
 * @param {boolean} [p.sending]           an answer is going out (the words are shown quiet)
 * @param {string}  [p.questionText]      '' unless the question has to be written on the screen
 * @param {boolean} [p.captionsOn]        the candidate asked for captions
 * @param {boolean} [p.muted]             the interviewer's voice is muted
 * @param {boolean} [p.paused]
 * @param {boolean} [p.typing]            the candidate answers by typing: a typing box with a Submit button is shown
 * @param {boolean} [p.ending]            the interview is being wrapped up
 * @param {boolean} [p.nothingToReport]  nothing has been answered yet, so ending means leaving: there is no report to build
 * @param {boolean} [p.canEndWithoutConfirm]  ending cannot lose anything (nothing answered, nothing half-said or on its way):
 *                                        one tap hangs up. Otherwise the call asks "End the interview now?" first.
 * @param {() => void} [p.onLeave]        what ending does when nothing has been answered (the page goes back to where the interview
 *                                        was set up). Without it, onEnd is used.
 * @param {() => void} [p.onTapToHear]    what the "Tap to hear your interviewer" button does (start the sound, say the question
 *                                        again). Without it the button only starts the sound.
 * @param {string}  [p.notice]            a real problem with the microphone, in plain words ('' when there is none)
 * @param {string}  [p.noticeActionLabel] the button that goes with it ("Retry microphone")
 */
export function AvatarCall({
  avatar, video, name = '', progress = '', timer = '', recording = false,
  status, indicator = 'idle', ownWords = '', sending = false, questionText = '',
  captionsOn = false, onToggleCaptions, muted = false, onToggleMute,
  paused = false, onPause, onResume,
  typing = false, typedValue = '', onTypedChange, onTypedSubmit, canSubmit = false, submitLabel = 'Submit answer',
  typeToggleLabel = 'Type instead', typeToggleDisabled = false, onToggleTyping,
  repeatLabel = 'Repeat the question', repeatDisabled = false, onRepeat,
  showRetryMic = false, onRetryMic, showRetrySend = false, onRetrySend,
  onEnd, ending = false, nothingToReport = false, canEndWithoutConfirm = false, onLeave, onTapToHear,
  notice = '', noticeActionLabel = '', onNoticeAction,
}) {
  const rootRef = useRef(null)
  const [confirmEnd, setConfirmEnd] = useState(false)

  // The call is the whole screen: nothing behind it scrolls, keyboard focus starts inside it and stays inside it, and the
  // page gets its focus back when the call is over.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const previousOverflow = document.body.style.overflow
    const previousFocus = document.activeElement
    document.body.style.overflow = 'hidden'
    try { rootRef.current?.focus?.({ preventScroll: true }) } catch { /* focus is a nicety */ }
    return () => {
      document.body.style.overflow = previousOverflow
      try {
        if (previousFocus && previousFocus !== document.body && document.contains(previousFocus)) previousFocus.focus?.({ preventScroll: true })
      } catch { /* the control that opened the call may be gone */ }
    }
  }, [])

  const trapFocus = (e) => {
    if (e.key !== 'Tab') return
    const root = rootRef.current
    if (!root) return
    const active = document.activeElement
    if (!root.contains(active)) return // focus is in a menu that opened on top of the call (the camera picker): leave it alone
    const items = Array.from(root.querySelectorAll(FOCUSABLE))
    if (!items.length) { e.preventDefault(); return }
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && (active === first || active === root)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
  }

  // "End the interview now?" is asked once; if nobody answers it goes away. (The interview report can be built from
  // whatever was answered, so ending is never lost work -- but one stray tap on a phone should not do it.)
  useEffect(() => {
    if (!confirmEnd) return undefined
    const timer_ = setTimeout(() => setConfirmEnd(false), END_CONFIRM_MS)
    return () => clearTimeout(timer_)
  }, [confirmEnd])
  useEffect(() => { setConfirmEnd(false) }, [ending, paused])
  // Ending a call with nothing answered is leaving it (no report can be built from nothing); otherwise it builds the report.
  const endNow = () => { ((nothingToReport && onLeave) ? onLeave : onEnd)?.() }
  const askToEnd = () => { if (canEndWithoutConfirm) endNow(); else setConfirmEnd(true) }

  if (typeof document === 'undefined') return null

  const statusLabel = status?.label || ''
  const statusVisible = !!status?.visible
  const identity = interviewerIdentity(name)
  const showTypingBox = typing && !paused
  const endConfirmBox = (
    <div role="group" aria-label="End the interview?" data-testid="end-confirm" className="flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/15 bg-black/70 px-4 py-2 backdrop-blur-md">
      <span className="px-1 text-sm text-white/90">End the interview now?</span>
      <button type="button" onClick={() => { setConfirmEnd(false); endNow() }} data-testid="end-confirm-yes" className="inline-flex h-11 items-center gap-2 rounded-full bg-red-500 px-4 text-sm font-medium text-white hover:bg-red-600">
        <PhoneOff className="h-4 w-4" aria-hidden="true" /> End interview
      </button>
      {/* (focus starts on the safe choice: Enter or Space right after the question appears must not end the interview) */}
      <button type="button" autoFocus onClick={() => setConfirmEnd(false)} data-testid="end-confirm-no" className="inline-flex h-11 items-center rounded-full border border-white/20 bg-white/10 px-4 text-sm text-white hover:bg-white/20">
        Keep going
      </button>
    </div>
  )

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Interview call"
      tabIndex={-1}
      onKeyDown={trapFocus}
      data-testid="avatar-call"
      data-status={avatar?.status}
      data-phase={status?.phase}
      className={cn('fixed inset-0 overflow-hidden overscroll-contain bg-black text-white outline-none', CALL_LAYER)}
    >
      <InterviewerAvatarStage avatar={avatar} name={name} />

      {/* Soft shading so the small text stays readable over any picture */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/60 to-transparent" aria-hidden="true" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/80 via-black/35 to-transparent" aria-hidden="true" />

      {/* Top: who you are talking to, how far along you are, and your own picture */}
      <div
        className="absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 px-3 pb-3 sm:px-5"
        style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px] text-white/85 sm:text-xs">
          {identity.name ? <span data-testid="call-name" className="rounded-full bg-black/45 px-3 py-1 font-medium backdrop-blur">{identity.name}</span> : null}
          <span data-testid="call-role" className="rounded-full bg-black/35 px-2.5 py-1 text-white/70 backdrop-blur">{identity.role}</span>
          {progress ? <span data-testid="call-progress" className="rounded-full bg-black/45 px-3 py-1 backdrop-blur">{progress}</span> : null}
          {timer ? <span data-testid="call-timer" className="rounded-full bg-black/45 px-3 py-1 tabular-nums backdrop-blur">{timer}</span> : null}
          {recording ? (
            <span data-testid="recording-indicator" title="This interview is being recorded so you can review it afterwards" className="inline-flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1 text-red-200 backdrop-blur">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500 motion-safe:animate-pulse" aria-hidden="true" /> REC
            </span>
          ) : null}
          <NetworkStatusChip online={video?.online !== false} />
        </div>
        <div className="flex-shrink-0 overflow-hidden rounded-2xl shadow-xl shadow-black/50" data-testid="self-view">
          {/* smaller again on a phone held sideways, where the window is short */}
          <CameraPreviewTile video={video} size="sm" className="h-20 w-28 sm:h-28 sm:w-44 [@media(max-height:480px)]:!h-16 [@media(max-height:480px)]:!w-24" />
        </div>
      </div>

      {/* Bottom: what you are asked (only if it has to be written), what you said, and the controls */}
      <div
        inert={paused}
        className="absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-3 px-3 sm:px-6"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      >
        {questionText ? (
          <div
            data-testid="question-caption"
            aria-live="polite"
            className="max-w-3xl rounded-2xl bg-black/60 px-4 py-3 text-center text-base leading-snug text-white shadow-lg backdrop-blur-md sm:text-xl"
          >
            {questionText}
          </div>
        ) : null}

        <div
          role="status"
          aria-live="polite"
          data-testid="call-status"
          data-phase={status?.phase}
          data-visible={statusVisible ? 'true' : 'false'}
          className={statusVisible ? 'rounded-full bg-black/55 px-4 py-1.5 text-xs text-white/95 backdrop-blur sm:text-sm' : 'sr-only'}
        >
          {presenceMark({ indicator }).kind === 'noting' && statusVisible ? <PenLine className="mr-1.5 inline h-3.5 w-3.5 align-[-2px] text-white/80" aria-hidden="true" /> : null}
          <span data-testid="call-status-label">{statusLabel}</span>
        </div>

        {notice ? (
          <div role="alert" data-testid="call-notice" className="flex max-w-xl flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-2xl border border-amber-300/30 bg-black/65 px-4 py-2 text-center text-xs text-amber-100 backdrop-blur-md sm:text-sm">
            <AlertTriangle className="h-4 w-4 flex-shrink-0 text-amber-300" aria-hidden="true" />
            <span>{notice}</span>
            {noticeActionLabel && onNoticeAction ? (
              <button type="button" onClick={onNoticeAction} data-testid="call-notice-action" className="rounded-full border border-amber-200/40 px-3 py-1 text-amber-50 hover:bg-white/10">
                {noticeActionLabel}
              </button>
            ) : null}
          </div>
        ) : null}

        {showRetryMic || showRetrySend ? (
          <div className="flex flex-wrap items-center justify-center gap-2" data-testid="conversation-controls">
            {showRetryMic ? (
              <button type="button" onClick={onRetryMic} data-testid="retry-mic" className="inline-flex h-10 items-center gap-2 rounded-full border border-white/25 bg-white/15 px-5 text-sm text-white backdrop-blur hover:bg-white/25">
                <Mic className="h-4 w-4" aria-hidden="true" /> Try the microphone again
              </button>
            ) : null}
            {showRetrySend ? (
              <button type="button" onClick={onRetrySend} data-testid="retry-send" className="inline-flex h-10 items-center gap-2 rounded-full bg-purple-500 px-5 text-sm text-white hover:bg-purple-600">
                <RotateCcw className="h-4 w-4" aria-hidden="true" /> Try sending again
              </button>
            ) : null}
          </div>
        ) : null}

        {showTypingBox ? (
          <form
            data-testid="typing-panel"
            onSubmit={(e) => { e.preventDefault(); if (canSubmit) onTypedSubmit?.() }}
            className="w-full max-w-2xl rounded-2xl border border-white/10 bg-black/65 p-3 backdrop-blur-md"
          >
            {sending ? (
              <p className="px-1 py-2 text-sm italic text-white/70">Noting your answer…</p>
            ) : (
              <div className="flex items-end gap-2">
                <textarea
                  autoFocus
                  rows={3}
                  value={typedValue || ''}
                  onChange={(e) => onTypedChange?.(e.target.value)}
                  onKeyDown={(e) => {
                    // Not while an input method (Hindi, Japanese, ...) is still composing a word: Enter confirms the word.
                    // Not with Ctrl or Cmd either: that combination is the page-wide "send" shortcut, which already reaches the page
                    // from here, and answering it twice would send the same answer twice.
                    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.nativeEvent?.isComposing) { e.preventDefault(); if (canSubmit) onTypedSubmit?.() }
                  }}
                  aria-label="Your answer"
                  placeholder="Type your answer here. Enter sends, Shift+Enter starts a new line."
                  className="min-h-[5rem] flex-1 resize-none rounded-xl border border-white/20 bg-white/[0.07] px-3 py-2 text-sm leading-relaxed text-white placeholder:text-white/50 focus-visible:border-purple-300/70 focus-visible:outline-none"
                />
                <button
                  type="submit"
                  disabled={!canSubmit}
                  data-testid="submit-answer"
                  className="inline-flex h-11 flex-shrink-0 items-center gap-2 rounded-xl bg-purple-500 px-4 text-sm font-medium text-white hover:bg-purple-600 disabled:opacity-40"
                >
                  <Send className="h-4 w-4" aria-hidden="true" /> {submitLabel}
                </button>
              </div>
            )}
          </form>
        ) : (
          <div
            data-testid="live-caption"
            aria-live="off"
            className={cn(
              'min-h-[1.5rem] max-w-2xl text-center text-sm leading-relaxed text-white/90 [text-shadow:0_1px_3px_rgba(0,0,0,0.85)] sm:text-base',
              sending && 'italic text-white/60',
            )}
          >
            {ownWords}
          </div>
        )}

        {/* The bar of controls. Round buttons, 44 px: easy to hit on a phone. */}
        {confirmEnd && !paused ? endConfirmBox : (
          <div data-testid="call-controls" className="flex max-w-full flex-wrap items-center justify-center gap-2 rounded-3xl border border-white/10 bg-black/55 px-3 py-2 backdrop-blur-md sm:gap-3 sm:rounded-full sm:px-4">
            <TurnMark indicator={indicator} label={statusLabel} phase={status?.phase} />
            <span className="hidden h-6 w-px bg-white/15 sm:block" aria-hidden="true" />
            <VideoControlsBar video={video} showMic={false} large />
            <span className="hidden h-6 w-px bg-white/15 sm:block" aria-hidden="true" />
            <CallButton label={repeatLabel} onClick={onRepeat} disabled={repeatDisabled} testId="repeat-question">
              <RotateCcw className="h-5 w-5" aria-hidden="true" />
            </CallButton>
            <CallButton label={captionsOn ? 'Hide captions' : 'Show captions'} onClick={onToggleCaptions} pressed={captionsOn} testId="captions-toggle">
              {captionsOn ? <Captions className="h-5 w-5" aria-hidden="true" /> : <CaptionsOff className="h-5 w-5" aria-hidden="true" />}
            </CallButton>
            <CallButton label={muted ? 'Unmute the interviewer' : 'Mute the interviewer'} onClick={onToggleMute} pressed={muted} testId="mute-interviewer">
              {muted ? <VolumeX className="h-5 w-5" aria-hidden="true" /> : <Volume2 className="h-5 w-5" aria-hidden="true" />}
            </CallButton>
            <CallButton label={typeToggleLabel} onClick={onToggleTyping} disabled={typeToggleDisabled} pressed={typing} testId="type-toggle">
              <Keyboard className="h-5 w-5" aria-hidden="true" />
            </CallButton>
            <CallButton label="Pause the interview" onClick={onPause} disabled={ending} testId="pause-interview">
              <Pause className="h-5 w-5" aria-hidden="true" />
            </CallButton>
            <CallButton label="End interview" onClick={askToEnd} disabled={ending} danger testId="end-interview">
              {ending ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <PhoneOff className="h-5 w-5" aria-hidden="true" />}
            </CallButton>
          </div>
        )}
      </div>

      {/* The browser refused to play the interviewer's sound until the candidate touches the page */}
      {avatar?.audioBlocked && !paused ? (
        <button
          type="button"
          onClick={() => { Promise.resolve((onTapToHear || avatar.resumeAudio)?.()).catch(() => {}) }}
          data-testid="tap-to-hear"
          className="absolute left-1/2 top-[62%] z-20 inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-medium text-black shadow-2xl hover:bg-white/90"
        >
          <Volume2 className="h-4 w-4" aria-hidden="true" /> Tap to hear your interviewer
        </button>
      ) : null}

      {/* Paused: camera and microphone are off, the interviewer waits */}
      {paused ? (
        <div role="group" aria-label="Interview paused" data-testid="paused-overlay" className="absolute inset-0 z-20 grid place-items-center bg-black/75 px-6 backdrop-blur-sm">
          <div className="max-w-sm text-center">
            <div className="font-display text-2xl text-white">Interview paused</div>
            <p className="mt-2 text-sm text-white/70">Your camera and microphone are off. Resume when you are ready.</p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              {confirmEnd ? endConfirmBox : (
                <>
                  <button type="button" autoFocus onClick={onResume} data-testid="resume-interview" className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-6 text-sm font-medium text-black hover:bg-white/90">
                    <Play className="h-4 w-4" aria-hidden="true" /> Resume
                  </button>
                  <button type="button" onClick={askToEnd} disabled={ending} data-testid="end-interview-paused" className="inline-flex h-11 items-center gap-2 rounded-full border border-white/25 px-5 text-sm text-white hover:bg-white/10 disabled:opacity-40">
                    <PhoneOff className="h-4 w-4" aria-hidden="true" /> End interview
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>,
    document.body,
  )
}
