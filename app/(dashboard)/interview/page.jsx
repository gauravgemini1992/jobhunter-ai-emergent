'use client'
// v4.1 Phase 8 · Post-Beta Redesign — Voice-First Interview Studio.
//
// This is a COMPLETE REPLACEMENT of the previous text-first interview UI.
// Voice is now the DEFAULT experience. Typing is a fallback only.
//
// Reused (no duplication):
//   • /api/interview/start        — session + questions (existing engine)
//   • /api/interview/:id/evaluate — per-answer scoring w/ follow_up_question
//   • /api/interview/:id/complete — final readiness report w/ 12+ dimensions
//   • useNovaVoice hook           — browser TTS + STT
//   • RoomHeader / GlassCard      — existing shell components
//
// New behaviour:
//   1. Setup → Welcome → Live → Report (4 phases; Welcome is new)
//   2. Nova speaks every question aloud (TTS)
//   3. User answers by speaking (STT). Live transcript builds on screen.
//   4. If verdict is weak/needs_improvement AND follow_up_question exists,
//      Nova asks the follow-up before moving to the next primary question.
//      One follow-up max per primary question.
//   5. Speaking Pace (WPM) + Filler Words computed client-side from transcript.
//   6. "Use text instead" and "Edit transcript" fallbacks always available.
//
// Mobile-first: full-height layout, no giant textarea, mic is the hero.

import { useCallback, useEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Sparkles, Loader2, Mic, MicOff, StopCircle, RotateCcw,
  MessageSquare, Brain, Users, Lightbulb, ArrowRight, Target,
  History, Volume2, VolumeX, PenSquare, Keyboard, CheckCircle2, AlertTriangle,
  Timer, Type, Zap, Video, Info, PenLine,
} from 'lucide-react'
import { toast } from 'sonner'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
// When starting an interview is refused because an allowance is used up (a 402), show the plain-words notice with the
// extra-voice-interview offer instead of a raw error (lib/billing/limit-error.js, components/billing/LimitReachedNotice.jsx).
import LimitReachedNotice from '@/components/billing/LimitReachedNotice'
import { parseLimitError } from '@/lib/billing/limit-error'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { AIFeedbackWidget } from '@/packages/ui/feedback/AIFeedbackWidget'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { cn } from '@/packages/utils/cn'
import { useNovaVoice } from '@/hooks/useNovaVoice'
import { useNovaVideo } from '@/hooks/useNovaVideo'
import { useInterviewRecording } from '@/hooks/useInterviewRecording'
import { useMicHealth, PermissionState } from '@/hooks/useMicHealth'
import { useInterviewAvatar } from '@/hooks/useInterviewAvatar'
import { useInternalAvatar } from '@/hooks/useInternalAvatar'
import {
  VideoConsentGate, CameraPreviewTile, VideoControlsBar, NetworkStatusChip,
  VideoCountdown, PauseResumeButton, VideoDiagnosticsNote,
} from '@/packages/ui/nova/NovaVideoPresence'
// The video interview as a full-screen call (the interviewer fills the screen; see the file's header).
import { AvatarCall } from '@/packages/ui/interview/AvatarCall'
// The in-house illustrated face (opt-in via INTERVIEW_AVATAR_PROVIDER=internal) is loaded only when a
// session actually uses it, so candidates on the normal or photoreal path never download it.
const InternalInterviewerFace = dynamic(
  () => import('@/packages/ui/interview/InternalInterviewerFace').then((m) => m.InternalInterviewerFace),
  // Until the face's code arrives, show the same plain orb it hands over to if it ever fails.
  { ssr: false, loading: () => <NovaAvatar speaking={false} size="lg" /> },
)
import { nova } from '@/packages/config/nova.js'
// How an answer is captured and submitted (the pause timer, the Submit button's state, what to do with the
// server's reply). Plain functions, tested in tests/interview/answer-flow.mjs.
import {
  SILENCE_SUBMIT_MS, MIN_AUTO_SUBMIT_CHARS,
  composeDraft, createSilenceSubmitter, interpretTurn, shouldResyncAfterError,
} from '@/lib/interview/answer-flow'
// Video mode is a CONVERSATION, not a form: the interviewer asks, the microphone opens by itself, live captions show
// what is heard, and the page decides when the answer is finished. No Record button, no Submit button. The rules
// (adaptive end-of-turn pause, the one status line, which controls exist, when the mic opens and comes back) are
// plain functions, tested in tests/interview/conversation-turns.mjs.
import {
  TURN_MIN_CHARS, MAX_AUTO_SEND_FAILURES,
  endOfTurnDelayMs, endOfTurnPlan, hasAnswerContent, captionTail, retryDelayPenaltyMs, conversationStatus, callStatus, questionTextVisible,
  conversationControls, isTerminalVoiceError, nextMicAction, joinSpeech,
} from '@/lib/interview/conversation-turns'
// The interviewer's goodbye while the report is built, and how long the page waits for it (lib/interview/goodbye.js).
import { waitForGoodbye } from '@/lib/interview/goodbye'
// Which short acknowledgement the interviewer says when an answer ends (by the answer's shape only), when it may say it, how long the
// beat after it is, and the clock of a turn that becomes the `[turn-latency] page` log line.
import { ackKindFor } from '@/lib/interview/ack-kind'
import { mayAcknowledge, ackBeatMs, candidateStillSpeaking, openingSettleMs } from '@/lib/interview/presence'
import { startTurnMarks, noteSpeechStart, noteFetched, turnReport, turnMarksExpired } from '@/lib/interview/turn-report'

const TYPES = [
  { key: 'behavioral', label: 'Behavioral', icon: Users,        desc: 'STAR-format past-experience stories',   color: 'text-purple-400' },
  { key: 'technical',  label: 'Technical',  icon: Brain,        desc: 'Role-specific hands-on problems',        color: 'text-sky-400' },
  { key: 'hr',         label: 'HR',         icon: MessageSquare,desc: 'Culture, motivation, comp discussion',   color: 'text-emerald-400' },
  { key: 'scenario',   label: 'Scenario',   icon: Lightbulb,    desc: 'Hypothetical situation-based problems',  color: 'text-amber-400' },
]

// Sept 2026 "FINAL INTERVIEW + ADMIN ACCESS FIX" directive, Section 2 — an
// explicit, equal-footing Interview Mode selector. Previously Text/Video were
// buried as small text-link toggles next to the Start button ("Use text
// instead" / "Turn on camera"), easy to miss and not visually equivalent to
// the primary voice flow. This is a pure selection-state/UI change: each
// card only flips the pre-existing textMode/videoMode setters (unchanged) —
// the question flow, mic pipeline, and Phase F.1 recording machinery those
// drive were already correct and are untouched here.
const MODES = [
  { key: 'text',  label: 'Text',  icon: Type,  desc: 'Type your answers. No mic or camera needed.' },
  { key: 'voice', label: 'Voice', icon: Mic,   desc: 'Nova asks each question aloud — you answer by speaking.' },
  { key: 'video', label: 'Video', icon: Video, desc: 'A live conversation: your interviewer asks, you just talk, and they follow up. Hands-free, camera on.' },
]

// (The interviewer says one short acknowledgement the instant an answer goes out, then the next question. It does not fill the seconds in
// between with words: a fixed "give me a moment" is what made the call feel like a queue.)
// Whether the candidate wants the question written on the screen too (captions), remembered in this browser.
const CAPTIONS_KEY = 'ncj_interview_captions_v1'
// The last-resort limit on one unbroken stretch of the live interviewer speaking (a greeting, "mm-hm", a question). The video hook
// ends a lost "silent" by itself (see SPEAKING_GRACE_MS there), so this only matters if something unexpected keeps the candidate's
// microphone shut. It is far longer than any real stretch: the greeting and the first question together take about half a minute.
const AVATAR_SPEECH_WATCHDOG_MS = 120000

// Common English filler words we detect in the transcript.
const FILLERS = ['um', 'uh', 'like', 'you know', 'actually', 'basically', 'literally', 'sort of', 'kind of', 'i mean', 'right', 'so yeah']

function countFillers(text) {
  if (!text) return { count: 0, breakdown: {} }
  const t = ' ' + text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ') + ' '
  const breakdown = {}
  let count = 0
  for (const f of FILLERS) {
    const re = new RegExp(`\\s${f.replace(/\s+/g, '\\s+')}\\s`, 'g')
    const m = t.match(re)
    if (m) { breakdown[f] = m.length; count += m.length }
  }
  return { count, breakdown }
}

function wordCount(text) {
  return (text || '').trim().split(/\s+/).filter(Boolean).length
}

function computePaceWPM(text, durationMs) {
  const w = wordCount(text)
  const mins = Math.max(1, durationMs / 60000)
  return Math.round(w / mins)
}

export default function InterviewPage() {
  const voice = useNovaVoice()
  // Phase 9 — Video Interview (presence-only, zero storage). This hook is
  // ADDITIVE: text and voice mode never call it, and the existing
  // useNovaVoice-driven speech-to-text/text-to-speech flow below is
  // completely unchanged by its presence. See hooks/useNovaVideo.js.
  const video = useNovaVideo()
  // Phase F.1 — canonical interview recording. Deliberately a SEPARATE,
  // independent camera+mic stream from `video` above (never shares or
  // modifies useNovaVideo/browser-video-provider.js) — see
  // hooks/useInterviewRecording.js's header for the full rationale. Only
  // ever engaged when videoMode is true; audio/text mode never touches it.
  const recording = useInterviewRecording()
  // Sept 2026 Section 1 fix — real mic permission/device state machine for
  // the voice/text answer-capture path (audio-only; never touches the
  // camera). See hooks/useMicHealth.js's header for the full rationale.
  const micHealth = useMicHealth()

  // Phases: setup → welcome → live → completed
  const [phase, setPhase] = useState('setup')

  // Setup fields
  const [type, setType] = useState('behavioral')
  const [targetRole, setTargetRole] = useState('')
  const [targetCompany, setTargetCompany] = useState('')
  const [difficulty, setDifficulty] = useState('medium')
  const [questionCount, setQuestionCount] = useState(5)
  const [textMode, setTextMode] = useState(false)
  // Phase 9: mutually exclusive with textMode. Video mode still answers by
  // VOICE (same useNovaVoice pipeline as audio mode) — it only adds the
  // camera presence layer on top, so enabling it just needs to turn text
  // mode off; the reverse is handled by the effect below so every existing
  // "Use text instead" toggle (unchanged) also exits video mode correctly.
  const [videoMode, setVideoModeRaw] = useState(false)
  const setVideoMode = useCallback((v) => {
    setVideoModeRaw(v)
    if (v) setTextMode(false)
  }, [])
  useEffect(() => { if (textMode && videoMode) setVideoModeRaw(false) }, [textMode, videoMode])
  // Sept 2026 Section 4 fix — set once complete() confirms the recording
  // itself uploaded successfully (see below); null for every text/voice-mode
  // interview (no recording ever exists) and for a video interview whose
  // upload never completed. FinalReport uses it to poll for the transcript
  // that hooks/useInterviewRecording.js's uploadArtifacts() now triggers
  // automatically — never blocks or delays the report itself.
  const [recordingId, setRecordingId] = useState(null)
  const [showCountdown, setShowCountdown] = useState(false)
  const [paused, setPaused] = useState(false)
  const cameraWasOnBeforePauseRef = useRef(true)

  // Session state
  const [starting, setStarting] = useState(false)
  // Set when the server refuses to start an interview because a monthly allowance is used up (or voice is not in the plan).
  const [limit, setLimit] = useState(null)
  const [session, setSession] = useState(null)
  // Part C rebuild (priority J) — the client no longer owns question
  // sequencing, order, or the follow-up decision. session.current_question
  // (server-assigned, always a fresh uuid — see interview.service.js) IS
  // the question to show; there is no more session.questions array to
  // index into, no client-side weak/hasFollowUp/alreadyAsked logic, and no
  // recommended_next_index to chase. See currentQuestion/activeQuestionText/
  // isFollowUp below, derived straight from session.current_question.
  const [answers, setAnswers] = useState({})      // { questionId: { answer, evaluation, transcript_meta, is_followup } }
  const [transcript, setTranscript] = useState('')
  const [evaluating, setEvaluating] = useState(false)
  const [completing, setCompleting] = useState(false)
  const [finalReport, setFinalReport] = useState(null)
  const [editingTranscript, setEditingTranscript] = useState(false)
  const [showTranscript, setShowTranscript] = useState(true)
  const [novaSpokenForQid, setNovaSpokenForQid] = useState(null)

  const durationRef = useRef({ start: null, elapsed: 0 })
  // Tracks whether we've already obtained the mic permission grant in this
  // page-load. Set inside `beginQuestioning` (during a user gesture) so
  // subsequent auto-starts don't need to re-request on iOS Safari.
  const micGrantedRef = useRef(false)
  // Which listening session is the current one. A recogniser that has just been stopped can still deliver one
  // last "final" result a moment later; without this check that late result would write the PREVIOUS answer
  // back into the box for the NEXT question. submitAnswer() bumps it, so anything from before is ignored.
  const listenTokenRef = useRef(0)

  // Part C — REAL-TIME AI INTERVIEWER AVATAR. Additive and video-mode-only:
  // avatar.available stays false for every text/voice interview and for a
  // video interview whose assigned character has no usable avatar asset yet
  // (the honest, expected default today — see services/interview/avatar/
  // character-assets.js), and every effect/render below that checks it is a
  // complete no-op in that case, leaving text/voice/video mode exactly as
  // they were before this feature existed. See hooks/useInterviewAvatar.js.
  // The clock of the turn in progress (lib/interview/turn-report.js): when the answer went out, when the acknowledgement and the next
  // question were first heard. When the question begins it becomes the `[turn-latency] page` line in the server log (numbers only).
  const turnMarksRef = useRef(null)
  const avatar = useInterviewAvatar({
    sessionId: session?.id,
    avatarMeta: session?.avatar,
    onSpeechStart: (info) => {
      const marks = turnMarksRef.current
      // A turn whose question was never spoken (muted, a failed speech) must not time a question said minutes later.
      if (turnMarksExpired(marks, performance.now())) { turnMarksRef.current = null; return }
      if (!noteSpeechStart(marks, info)) return
      const turn = turnReport(marks)
      turnMarksRef.current = null
      if (turn && marks.sessionId) {
        fetch(`/api/interview/${marks.sessionId}/avatar/report`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stage: 'turn', turn }), keepalive: true }).catch(() => {})
      }
    },
    ackGapMs: () => ackBeatMs(session?.current_question?.id),
  })
  // The FREE in-house avatar (nine animated portraits the browser draws itself, speaking with the
  // browser's own voice -- no vendor, no cost). Active only for a video interview whose session says
  // provider 'internal' (the default). It does not touch the Simli path above, which stays inert for it.
  const internalAvatar = useInternalAvatar({ avatarMeta: session?.avatar, enabled: videoMode })
  const avatarErrorToastedRef = useRef(false)
  // The question the interviewer has already acknowledged an answer to ("mm-hm, thank you" is said once per question, not
  // again when a send is retried).
  const ackedQidRef = useRef(null)
  // Which run of the interview this page is in. Hanging up (restart) moves it on, so an answer that was on its way when the
  // candidate left cannot bring the old interview back onto the screen when its reply finally arrives.
  const runIdRef = useRef(0)
  // True while an answer is being sent. A ref (not state) so that two sends started in the same instant -- Ctrl+Enter in the
  // typing box reaches both the box and the page -- cannot both get through before the first has had time to set `evaluating`.
  const submittingRef = useRef(false)
  // What complete() needs to know when it runs after an await: the values from before the await would be stale by then.
  const liveRef = useRef({ muted: false, paused: false, avatarStatus: 'idle' })
  useEffect(() => {
    liveRef.current = { muted: voice.isMuted, paused, avatarStatus: avatar.status }
  })
  useEffect(() => {
    if (avatar.status === 'error' && !avatarErrorToastedRef.current) {
      avatarErrorToastedRef.current = true
      toast.error('The live video interviewer could not connect. Continuing with the standard voice interview.')
    }
    if (avatar.status !== 'error') avatarErrorToastedRef.current = false
  }, [avatar.status])

  // ---- Setup Phase ---------------------------------------------------------
  const start = async () => {
    setStarting(true)
    setLimit(null)
    try {
      const r = await fetch('/api/interview/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, targetRole, targetCompany, difficulty, questionCount: Number(questionCount) || 5, mode: videoMode ? 'video' : (textMode ? 'text' : 'audio') }),
      })
      const d = await r.json().catch(() => null)
      const limitReached = parseLimitError(d, r.status)
      if (limitReached) { setLimit(limitReached); return }
      if (!r.ok) throw new Error(d?.error || 'Failed')
      setSession(d)
      setAnswers({})
      setTranscript('')
      setPhase('welcome')
    } catch (e) { toast.error(e.message) } finally { setStarting(false) }
  }

  // ---- Welcome Phase -------------------------------------------------------
  useEffect(() => {
    if (phase !== 'welcome' || !session || textMode) return
    // In a video interview with a real interviewer on screen the interviewer greets the candidate themselves, by name,
    // when the interview begins (see services/interview/opening.js). A different voice introducing itself as a
    // "coach" first would be two people saying hello, so the brief stays on screen as text and is not read aloud.
    if (videoMode && avatar.available) return
    // Nova reads the welcome + interview brief once.
    const durationEst = (session.question_count_target || 5) * 3
    const brief = `Hello, I'm ${nova.name}, your interview coach. ` +
      `This is a ${session.type} interview` +
      (session.target_role ? ` for a ${session.target_role} role` : '') +
      (session.target_company ? ` at ${session.target_company}` : '') +
      `. Difficulty is ${session.difficulty || 'medium'}. ` +
      `We will cover ${session.question_count_target || 5} questions and it should take about ${durationEst} minutes. ` +
      `When you are ready, tap "I'm ready" and we will begin.`
    if (voice.canSpeak && !voice.isMuted) voice.speak(brief).catch(() => {})
    return () => { try { voice.cancelSpeak() } catch {} }
  }, [phase, session, textMode, voice.canSpeak, voice.isMuted, videoMode, avatar.available])

  const beginQuestioning = async () => {
    // CRITICAL for iOS Safari: mic permission MUST be requested inside a user
    // gesture (the click on "I'm ready — begin"). We call getUserMedia here
    // synchronously in the click handler chain. Once granted, subsequent
    // auto-starts within this page load will work on ALL browsers.
    //
    // Sept 2026 Section 1 fix: this used to be a raw, one-shot
    // navigator.mediaDevices.getUserMedia() call, stopped again immediately
    // ("we only needed the permission grant"). On denial it showed exactly
    // one toast and then STILL entered the live phase — so the candidate
    // landed on a screen that looked completely normal ("Tap the mic to
    // start answering") with no persistent sign anything was wrong, because
    // this raw probe never touched voice.error (the field the live phase's
    // recovery banner actually watches). Now this goes through
    // useMicHealth() — the same already-tested useMediaController() state
    // machine Phase F.1 already uses for video-mode recording — which (a)
    // KEEPS the stream open afterward (rather than stopping it) so real
    // mid-interview loss/device-change detection works, and (b) leaves its
    // result in micHealth.permission/.error, which the live phase reads on
    // every render — no stale-toast-then-calm-UI gap.
    if (!textMode && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      const result = await micHealth.requestAccess()
      if (result.ok) {
        micGrantedRef.current = true
      } else {
        // Permission denied or hardware unavailable — offer text mode.
        const name = result.error?.name || result.error?.code || ''
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          toast.error('No microphone detected. Switching to text mode.')
          setTextMode(true)
        } else if (name === 'NotAllowedError' || name === 'SecurityError') {
          toast.error('Microphone blocked. You can retry or switch to text mode from the interview screen.')
        } else {
          toast.error('Could not access the microphone. You can retry or switch to text mode from the interview screen.')
        }
        // Continue anyway — never block the interview. Unlike before, the
        // live phase now shows a PERSISTENT recovery banner driven by
        // micHealth's real, live permission state (not just this one-shot
        // toast), with a genuine Retry (re-runs requestAccess from a real
        // click) and Switch-to-text action.
      }
    }
    // Phase F.1 — start the real recording ONLY for video-mode interviews,
    // via the separate stream/hook above. A failure here (permission
    // denied, no device, unsupported browser) is reported as a soft
    // warning only and NEVER blocks the interview — the candidate proceeds
    // exactly as if recording were unavailable.
    if (videoMode) {
      const started = await recording.requestAndStart()
      if (!started) toast.error('Could not start recording this session. Your interview will continue without a saved recording.')
    }
    setPhase('live')
    setTranscript('')
    durationRef.current = { start: null, elapsed: 0 }
  }

  // Phase 9 — video presence: request camera/mic access (a genuine user
  // gesture, same iOS-Safari-safe pattern as the mic-only grant above), then
  // best-effort record consent on the session. Never blocks the interview —
  // any failure here just leaves the candidate on the consent gate with an
  // error state; "Use audio only instead" always remains available.
  const handleEnableVideo = async () => {
    try {
      await video.requestAccess({ video: true, audio: true })
      if (session?.id) {
        fetch(`/api/interview/${session.id}/video-presence`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cameraGranted: true, microphoneGranted: true }),
        }).catch(() => {})
      }
    } catch (e) {
      toast.error(e?.userMessage || 'Could not access your camera or microphone.')
    }
  }

  const handleUseAudioInstead = () => {
    video.stopPreview()
    setVideoMode(false)
  }

  // "I'm ready — begin": video mode plays a short countdown first (matches
  // the Phase 9 spec's "interview countdown" requirement) so the candidate
  // has a moment to settle before the camera-visible live phase starts.
  // Non-video flow is completely unchanged (calls beginQuestioning directly,
  // exactly as before this phase).
  const handleReadyClick = () => {
    if (videoMode && video.stream) { setShowCountdown(true); return }
    beginQuestioning()
  }
  const handleCountdownDone = () => {
    setShowCountdown(false)
    beginQuestioning()
  }

  // Pause/continue — scoped to video mode, where "stepping away from camera"
  // is a real, expected need. Pausing stops any active mic capture and turns
  // the camera off (privacy default); resuming restores the camera to
  // whatever state it was in before pausing and lets the existing
  // auto-start-mic effect resume normally (it already checks `paused` below).
  const pauseInterview = () => {
    setPaused(true)
    cameraWasOnBeforePauseRef.current = video.cameraOn
    if (video.cameraOn) video.toggleCamera()
    if (voice.isListening) stopMic()
    // Phase F.1 — mute (never stop) the separate recording stream's tracks
    // directly; a no-op if no recording was ever started.
    recording.setMuted(true)
  }
  const resumeInterview = () => {
    setPaused(false)
    if (cameraWasOnBeforePauseRef.current && !video.cameraOn) video.toggleCamera()
    recording.setMuted(false)
  }

  // ---- Live Phase — question orchestration ---------------------------------
  const currentQuestion = session?.current_question
  const activeQuestionText = currentQuestion?.question
  const activeQid = currentQuestion?.id
  const isFollowUp = !!currentQuestion?.is_follow_up

  // Speak the active question once per qid change.
  //
  // Phase 8 fix: this previously marked `novaSpokenForQid = activeQid`
  // UNCONDITIONALLY before checking voice.canSpeak, and `voice.canSpeak`/
  // `voice.isMuted` were not in the dependency array at all. voice.canSpeak
  // starts false and is only set true after a post-mount hydration effect
  // in useNovaVoice.js -- so if this effect ran for a given qid before that
  // hydration completed, the "already spoken" guard was permanently set for
  // that question, and since canSpeak/isMuted weren't dependencies, the
  // effect never re-ran once canSpeak flipped true: Nova would silently
  // never speak that question, with nothing telling the user why. Now the
  // guard is only set once we've actually resolved whether we can/should
  // speak (spoken, or genuinely can't/shouldn't), so a still-hydrating
  // canSpeak leaves the guard unset and the effect correctly re-fires when
  // canSpeak/isMuted settle (now real dependencies).
  useEffect(() => {
    if (phase !== 'live' || !activeQuestionText || textMode) return
    if (novaSpokenForQid === activeQid) return
    setTranscript('')
    durationRef.current = { start: null, elapsed: 0 }
    // Part C avatar layer — when a real avatar is presenting this interview,
    // ITS pipeline (server TTS -> Simli realtime audio; see the dedicated
    // effect below) is the interviewer's voice. Browser TTS must stay
    // silent here or the candidate would hear two overlapping voices ask
    // the same question at once.
    //
    // Sept 2026 fix: this used to be `if (videoMode && avatar.available) {
    // setNovaSpokenForQid(activeQid); return }` — it consumed the "spoken"
    // guard the INSTANT avatar.available (a static, session-level "this
    // character has a configured asset" flag) was true, before the LIVE
    // connection's outcome was even known. The avatar-speaking effect right
    // below only ever actually speaks once avatar.status reaches
    // 'ready'/'speaking' — so if the connection went on to fail (missing or
    // invalid provider credentials, a Simli outage, a rate limit — status
    // lands on 'error', which is permanent for the rest of the interview,
    // see hooks/useInterviewAvatar.js), NOTHING ever spoke that question,
    // and because the guard was already gone, EVERY question for the rest
    // of the interview went completely silent too — no avatar audio, no
    // browser-TTS fallback, nothing telling the candidate why. Found by
    // code review while validating the avatar layer end-to-end, not
    // reported — see tests/e2e/interview-avatar-fallback.spec.js's second
    // scenario for the regression test.
    //
    // Fix: wait for a real outcome (avatar.status is now a dependency
    // below, so this effect correctly re-fires as it changes) instead of
    // deciding immediately. While the connection is still pending
    // (idle/connecting), leave the guard unset and do nothing yet — never
    // speak via browser TTS here, or a moment-later successful avatar
    // connection would produce genuine double audio. Once the avatar is
    // genuinely presenting (ready/speaking), defer to it exactly as
    // before. Only once it has DEFINITIVELY failed ('error') does this now
    // fall through to the same browser-TTS fallback every other mode
    // already uses below.
    if (videoMode && avatar.available) {
      if (avatar.status === 'idle' || avatar.status === 'connecting') return
      if (avatar.status !== 'error') { setNovaSpokenForQid(activeQid); return }
    }
    if (voice.canSpeak && !voice.isMuted) {
      setNovaSpokenForQid(activeQid)
      // With the in-house avatar the question is asked in the interviewer's own voice, and the face
      // follows it. optionsFor() is undefined (plain Nova speech) when that avatar is not active.
      voice.speak(activeQuestionText, internalAvatar.optionsFor(activeQuestionText)).catch(() => {})
    } else if (!voice.supported || voice.isMuted) {
      // Genuinely can't/shouldn't speak (unsupported browser, or muted) —
      // consume the guard so we don't keep re-running for this qid forever.
      setNovaSpokenForQid(activeQid)
    }
    // else: voice.canSpeak is still hydrating — leave the guard unset so
    // this effect re-fires once it (or isMuted) settles.
    return () => { try { voice.cancelSpeak() } catch {} }
  }, [phase, activeQid, activeQuestionText, textMode, voice.canSpeak, voice.isMuted, voice.supported, videoMode, avatar.available, avatar.status])

  // Part C avatar layer — mirrors the browser-TTS effect immediately above,
  // but for the real-time avatar pipeline. Fires once per question change,
  // only once the avatar's WebRTC connection is actually ready to receive
  // audio (status flips 'connecting' -> 'ready' asynchronously after
  // LivePhase mounts the avatar's <video>/<audio> elements — this effect
  // re-fires when that happens because avatar.status is a dependency).
  // Reuses the SAME "Mute Nova" toggle as browser TTS (voice.isMuted) so
  // that control has one consistent meaning regardless of which pipeline is
  // actually speaking.
  //
  // 'ready' here means the interviewer's FIRST PICTURE is on the screen (the hook no longer takes the picture service's early "silent"
  // for it), so the sound can be sent. The first question carries the greeting; it follows the picture by a beat (a person who has just
  // joined a call looks up before they say hello, lib/interview/presence.js) instead of the very instant the picture appears, and
  // every later question follows at once.
  const avatarSpokenForQidRef = useRef(null)
  useEffect(() => {
    // (A question that arrives while the call is paused waits for the candidate to come back; this effect runs again then.)
    if (phase !== 'live' || !activeQid || !videoMode || !avatar.available || voice.isMuted || paused) return
    if (avatar.status !== 'ready' && avatar.status !== 'speaking') return
    if (avatarSpokenForQidRef.current === activeQid) return
    const ask = () => {
      avatarSpokenForQidRef.current = activeQid
      // (the id lets the server refuse a question that has been overtaken)
      avatar.speakActiveQuestion({ qid: activeQid })
    }
    const beat = openingSettleMs({ firstQuestion: avatarSpokenForQidRef.current === null })
    if (beat <= 0) { ask(); return }
    const timer = setTimeout(ask, beat)
    return () => clearTimeout(timer)
  }, [phase, activeQid, videoMode, avatar.available, avatar.status, avatar.speakActiveQuestion, voice.isMuted, paused])

  // Pausing the call or muting the interviewer cuts off whatever is being said right now. (While it is muted the question is
  // on the screen as text.) Coming back -- resuming, or unmuting -- says the question again if it had not been heard to the end:
  // the video hook knows whether it was (cut off, never spoken, or spoken while the browser kept the sound off).
  const interruptInterviewer = avatar.interrupt
  const replayIfUnheard = avatar.replayIfUnheard
  const onHoldRef = useRef({ paused: false, muted: false })
  useEffect(() => {
    const before = onHoldRef.current
    onHoldRef.current = { paused, muted: voice.isMuted }
    if (paused || voice.isMuted) {
      if (!before.paused && !before.muted) { try { interruptInterviewer() } catch { /* nothing was being said */ } }
      return
    }
    if ((before.paused || before.muted) && phase === 'live' && videoMode && avatar.available && activeQid) {
      try { replayIfUnheard(activeQid) } catch { /* best effort: the Repeat button is still there */ }
    }
    // Only the moment the candidate pauses, resumes, mutes or unmutes matters here, not every change of the other values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, voice.isMuted])

  // Mic control. The browser provider passes CUMULATIVE final buffer each
  // time — so we OVERWRITE transcript with `f`, never append. Interim results
  // live in `voice.partial` and are rendered separately.
  // Phase 8 (Bug A + E fix): Always pass onError so failures are visible;
  // never skip the getUserMedia gate (the mic-button click IS a user gesture).
  //
  // `opts` is optional (a button's click event passed by mistake is ignored):
  //   carry       words already said for this answer. A video conversation brings the microphone back by itself when
  //               the browser stops the recogniser, and each new recogniser starts with an empty buffer, so what was
  //               said before is carried over instead of being replaced by the next sentence.
  //   stayInMode  a terminal microphone error must not throw the candidate out of video mode into text mode; the
  //               video page shows its own typing fallback (with a Submit button) instead.
  //   quiet       no toast for routine recogniser hiccups: the conversation has its own status line and restarts the
  //               microphone itself, so "tap the mic to continue" would be wrong there.
  const startMic = useCallback((opts) => {
    const carry = typeof opts?.carry === 'string' ? opts.carry.trim() : ''
    const stayInMode = opts?.stayInMode === true
    const quiet = opts?.quiet === true
    try { voice.cancelSpeak() } catch {}
    // Sept 2026 fix: voice.cancelSpeak() only ever stopped browser TTS.
    // When the avatar pipeline is the one actually speaking, clicking the
    // mic to start an answer left the avatar's voice playing underneath the
    // candidate's own recording — a real interruption/double-audio gap.
    // Harmless no-op when the avatar isn't connected or isn't speaking.
    try { avatar.interrupt() } catch {}
    // (A conversation restarts the recogniser after the browser stopped it by itself, which never went through
    // stopMic(); count the time that listening session lasted so the speaking-pace figure stays honest.)
    if (carry && durationRef.current.start) durationRef.current.elapsed += Date.now() - durationRef.current.start
    durationRef.current.start = Date.now()
    // Sept 2026 Section 1 fix: if useMicHealth already holds a confirmed,
    // live grant (from beginQuestioning(), or a prior retry), skip
    // useNovaVoice's own internal getUserMedia probe — it would otherwise
    // fire a second, redundant getUserMedia call on every single "tap the
    // mic" click. skipPermissionCheck already existed in
    // useNovaVoice.startListen() for exactly this kind of caller-already-
    // confirmed case; when micHealth hasn't confirmed anything (e.g. it
    // failed at the start and hasn't been retried yet), this stays false
    // and startListen() does its own probe exactly as before — no
    // regression either way.
    const micConfirmed = micHealth.permission === PermissionState.GRANTED && micHealth.active
    const listenToken = ++listenTokenRef.current
    if (carry) setTranscript(carry)
    voice.startListen({
      continuous: true,
      skipPermissionCheck: micConfirmed,
      onPartial: (_p) => { /* voice.partial handles the UI */ },
      onFinal:   (f) => { if (listenToken === listenTokenRef.current) setTranscript(carry ? joinSpeech(carry, f || '') : (f || '')) },
      onError:   (err) => {
        const terminal = err?.code === 'unsupported' || err?.code === 'audio-capture' || err?.code === 'NotFoundError'
        // The hook already sets voice.error — but toast the human message
        // so the user knows why nothing happened. (A conversation restarts the mic by itself for routine hiccups,
        // so it only toasts for errors that will not go away.)
        if (!quiet || terminal || isTerminalVoiceError(err?.code)) {
          const msg = err?.userMessage || err?.message || 'Could not start the microphone.'
          toast.error(msg)
        }
        // Fall back to text mode automatically for terminal errors.
        if (terminal && !stayInMode) setTextMode(true)
      },
    })
  }, [voice, micHealth.permission, micHealth.active, avatar.interrupt])

  const stopMic = useCallback(() => {
    voice.stopListen()
    if (durationRef.current.start) {
      durationRef.current.elapsed += Date.now() - durationRef.current.start
      durationRef.current.start = null
    }
  }, [voice])

  const replayQuestion = () => {
    if (!activeQuestionText) return
    // Part C avatar layer — replay through whichever pipeline is actually
    // presenting the interviewer, same reasoning as the two effects above:
    // replaying via browser TTS while an avatar is active would produce a
    // second, overlapping voice.
    if (videoMode && avatar.available) {
      // (the candidate asked to hear the question again: just the question, not the greeting that opened the interview)
      if (avatar.status === 'ready' || avatar.status === 'speaking') avatar.speakActiveQuestion({ repeat: true, qid: activeQid })
      return
    }
    if (!voice.canSpeak) return
    voice.cancelSpeak()
    voice.speak(activeQuestionText, internalAvatar.optionsFor(activeQuestionText)).catch(() => {})
  }

  // Switching between typing and speaking. Going to text mode while the mic is still listening used to leave the
  // candidate with no input box and no stop button (the box is hidden while listening and the stop button only
  // exists in voice mode), so the mic is stopped first. Accepts a boolean or an updater function, like a setter.
  const switchTextMode = useCallback((next) => {
    const want = typeof next === 'function' ? !!next(textMode) : !!next
    if (want && voice.isListening) stopMic()
    if (want) { try { voice.cancelSpeak() } catch {} }
    setTextMode(want)
  }, [textMode, voice, stopMic])

  // Re-read the session from the server and carry on from ITS current question. Used when the reply to an answer
  // had no usable next question, or when the server says the question we answered is no longer the current one.
  // Returns 'next' when there is a question to show, 'none' when the server has nothing left to ask.
  const resyncSession = async () => {
    const r = await fetch(`/api/interview/${session.id}`)
    const d = await r.json()
    if (!r.ok) throw new Error(d.error || 'Could not reload the interview')
    const q = d?.current_question
    if (q && typeof q.id === 'string' && q.id && typeof q.question === 'string' && q.question.trim()) {
      setSession((s) => s ? { ...s, current_question: q, coverage: d.coverage ?? s.coverage, turn_state: d.turn_state ?? s.turn_state } : s)
      return 'next'
    }
    return 'none'
  }

  // Submit the current transcript as an answer → evaluate → decide next step.
  // Called from the Submit button, the Enter key in the text box, Ctrl/Cmd+Enter, and the pause timer. The pause
  // timer passes the text it has been watching; every other caller passes nothing (or a click event, which is
  // ignored) and the draft is read from the page.
  //
  // `opts.conversational` is set by a video conversation, which has no Submit button to click again and no toast to
  // press Retry on: it gets a result back instead of a toast and decides for itself whether to try again
  //   { ok: true }                 sent, and the page moved on
  //   { ok: false, busy: true }    another send is already running (nothing to retry)
  //   { ok: false, stale: true }   the server had moved on; the page re-read the session (nothing to retry)
  //   { ok: false, empty: true }   nothing to send
  //   { ok: false, error }         the send failed; the words are still here
  // and, when the server says the question is no longer current, the old words are dropped instead of being kept
  // for another "Submit" (they answered the previous question, and nobody is there to press it).
  const submitAnswer = async (override, opts) => {
    const conversational = opts?.conversational === true
    // Reentrancy guard — the auto-submit-on-silence timer and the Enter key
    // in TextModeInput could previously race and fire a double submit
    // against the same question. The server is now the sole authority on
    // question sequencing, so a double submit here would desync the client
    // from session.current_question.
    if (evaluating || completing || submittingRef.current) return { ok: false, busy: true }
    // The words still being recognised count too: submitting only the finalised part dropped the last sentence.
    const ans = (typeof override === 'string' ? override : composeDraft(transcript, voice.partial)).trim()
    if (!ans) {
      if (!conversational) toast.error('Please answer before submitting.')
      return { ok: false, empty: true }
    }
    if (voice.isListening) stopMic()
    // Anything the stopped recogniser delivers from here on belongs to THIS answer, not the next question's box.
    listenTokenRef.current += 1
    const elapsedMs = durationRef.current.elapsed + (durationRef.current.start ? Date.now() - durationRef.current.start : 0)
    const pace = computePaceWPM(ans, Math.max(elapsedMs, 3000))
    const fillers = countFillers(ans)
    const questionId = currentQuestion.id
    const wasFollowUp = isFollowUp
    const run = runIdRef.current   // (if the candidate hangs up while this is on its way, the reply is ignored: see restart)

    // A video interviewer reacts the instant an answer goes out ("mm-hm, thank you"): one short line, picked by the SHAPE of the answer
    // (a long one, or "I'm not sure"), never by whether it was any good. Then the next question, and nothing in between: the seconds
    // the server needs are not filled with words. Never while the interviewer is muted, never over the candidate, and only once per
    // question (a retried send does not say it again). lib/interview/presence.js decides.
    const liveCall = conversational && videoMode && avatar.available
    const ackKind = liveCall ? ackKindFor(ans) : 'default'
    if (liveCall) {
      const plan = endOfTurnPlan(ans, { quick: true })
      turnMarksRef.current = startTurnMarks({ sessionId: session.id, answer: ans, sentAt: performance.now(), eotMs: Number.isFinite(plan.delayMs) ? plan.delayMs : undefined, end: plan.reason, ack: ackKind })
    }
    if (mayAcknowledge({
      conversational, videoMode, avatarAvailable: avatar.available, avatarStatus: avatar.status, muted: voice.isMuted,
      // Never over the candidate (the microphone and the recogniser both still hear them: an answer can go out the instant they start
      // again) and never over a line the interviewer is still saying (its own queue, not the picture service's lagging status).
      candidateSpeaking: candidateStillSpeaking({ micActivity: micHealth.activity, partial: voice.partial }),
      interviewerBusy: avatar.busy === true, alreadyAcknowledged: ackedQidRef.current === questionId,
    })) {
      ackedQidRef.current = questionId
      avatar.speakAck({ ackKind })
    }

    submittingRef.current = true
    setEvaluating(true)
    try {
      const r = await fetch(`/api/interview/${session.id}/evaluate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId, answer: ans }),
      })
      const d = await r.json()
      noteFetched(turnMarksRef.current, performance.now())
      if (runIdRef.current !== run) return { ok: false, stale: true }   // the candidate has left this interview meanwhile
      if (!r.ok) throw Object.assign(new Error(d.error || 'Evaluation failed'), { stale: shouldResyncAfterError(d.error) })
      setAnswers((a) => ({
        ...a,
        [questionId]: {
          answer: ans,
          evaluation: d,
          transcript_meta: { wpm: pace, filler_count: fillers.count, filler_breakdown: fillers.breakdown, duration_ms: elapsedMs },
          is_followup: wasFollowUp,
        },
      }))
      setTranscript('')
      // The orchestrator (interview-orchestrator.js's processAnswerTurn(),
      // wired in via interview.service.js's evaluateAnswer()) is now the
      // SOLE authority on what happens next — follow-up-or-move-on,
      // competency coverage, and when the interview is actually done. The
      // client just renders whatever it hands back; no more client-side
      // weak/hasFollowUp/alreadyAsked or index-juggling logic.
      //
      // Two things changed here. (1) A reply with no usable next question used to END the interview on the spot;
      // now the page re-reads the session and only completes if the server really has nothing left to ask.
      // (2) The last question stays on screen while the report is being built, instead of the page going blank
      // for the several seconds the report takes.
      const turn = interpretTurn(d)
      if (turn.kind === 'next') {
        setSession((s) => s ? { ...s, current_question: d.next_question, coverage: d.coverage ?? s.coverage, turn_state: d.turn_state ?? s.turn_state } : s)
      } else if (turn.kind === 'complete') {
        turnMarksRef.current = null   // (a goodbye is not a next question)
        setSession((s) => s ? { ...s, coverage: d.coverage ?? s.coverage, turn_state: d.turn_state ?? s.turn_state } : s)
        await complete({ goodbye: true })
      } else {
        let outcome = 'none'
        try { outcome = await resyncSession() } catch { /* fall through to completing with what we have */ }
        if (outcome === 'none') await complete({ goodbye: true })
      }
      return { ok: true }
    } catch (e) {
      turnMarksRef.current = null   // (no next question is coming from this send)
      if (runIdRef.current !== run) return { ok: false, stale: true }
      if (e?.stale) {
        // The server has moved on from the question we sent (a double submit, a second tab, a lost reply). Re-read
        // where it is. A typed or spoken-and-reviewed answer is kept, so the candidate only has to press Submit
        // once more; a conversation has no Submit to press, so it drops the old words and carries on from the
        // question the server is really on.
        try {
          const outcome = await resyncSession()
          if (conversational) {
            setTranscript('')
            toast.message(outcome === 'next' ? 'I picked the interview back up at the current question.' : 'That interview has no more questions.')
          } else {
            toast.message(outcome === 'next' ? 'I reloaded your interview to the current question. Your answer is still here, press Submit again.' : 'That interview has no more questions.')
          }
          if (outcome === 'none') await complete()
          return { ok: false, stale: true }
        } catch (e2) {
          if (!conversational) toast.error(e2.message, { action: { label: 'Retry', onClick: () => submitAnswer() } })
          return { ok: false, error: e2.message }
        }
      }
      // Answer preservation — the transcript is deliberately left untouched
      // on failure (only cleared on success above) so nothing typed/spoken
      // is lost, and a real retry (not just a re-render) is one click away.
      // (A conversation shows its own "trying again" status instead of a toast.)
      if (!conversational) toast.error(e.message, { action: { label: 'Retry', onClick: () => submitAnswer() } })
      return { ok: false, error: e.message }
    } finally { submittingRef.current = false; setEvaluating(false) }
  }

  // `opts.goodbye` is set when the interview has ended because there was nothing left to ask (not when the candidate ended
  // it early): in a video interview the interviewer then says goodbye, in the same breath as the report being built.
  const goodbyeStartedRef = useRef(false)
  const complete = async (opts) => {
    // (complete() often runs after an await, so what the candidate has done meanwhile -- muted the interviewer, paused -- is read
    // from liveRef, not from the values this function was created with)
    const live = liveRef.current
    const run = runIdRef.current
    const sayGoodbye = opts?.goodbye === true && !goodbyeStartedRef.current
      && videoMode && avatar.available && !live.muted && !live.paused && (live.avatarStatus === 'ready' || live.avatarStatus === 'speaking')
    if (sayGoodbye) goodbyeStartedRef.current = true
    setCompleting(true)
    try {
      // The goodbye is spoken while the report is being built, so the wait is not silent. It is the server that writes it
      // (services/interview/opening.js) and the server that decides the interview really has ended.
      const goodbye = sayGoodbye ? avatar.speakClosing() : null
      const r = await fetch(`/api/interview/${session.id}/complete`, { method: 'POST' })
      const d = await r.json()
      if (runIdRef.current !== run) return   // the candidate has left this interview meanwhile: its report does not take the screen
      if (!r.ok) throw new Error(d.error || 'Failed')
      // Let the interviewer finish (a few seconds at most) before the report takes the screen and the connection closes.
      const goodbyeOutcome = await waitForGoodbye(goodbye)
      if (runIdRef.current !== run) return
      // Add client-side transcript aggregates.
      const allTranscript = Object.values(answers).map((a) => a.answer).join(' ')
      const totalMs = Object.values(answers).reduce((s, a) => s + (a.transcript_meta?.duration_ms || 0), 0)
      const wpm = computePaceWPM(allTranscript, Math.max(totalMs, 3000))
      const filler = countFillers(allTranscript)
      setFinalReport({ ...d, _client: { wpm, filler_count: filler.count, filler_breakdown: filler.breakdown, total_words: wordCount(allTranscript), total_duration_ms: totalMs } })
      setPhase('completed')
      // Privacy default: the camera has no reason to stay on once the
      // interview is over. Stops every track (see useNovaVideo.stopPreview).
      if (videoMode) video.stopPreview()
      // Part C avatar layer — same privacy/resource default: a live Simli
      // WebRTC session has no reason to stay open once the interview is
      // over. A no-op if the avatar was never connected.
      avatar.disconnect()
      // Sept 2026 Section 1 fix: same privacy default for the mic-health
      // monitoring stream — it has no reason to stay open once the
      // interview is over either.
      try { micHealth.release() } catch {}
      // Phase F.1 — finalize and upload the SEPARATE recording stream (if
      // one was started this session). Runs after the interview's own
      // completion is already shown, and NEVER blocks or fails it — a
      // recording/upload problem is a soft warning only, never an error
      // that hides the readiness report the candidate already earned.
      //
      // Sept 2026 production-readiness audit finding #23: cleanup is now
      // outcome-based rather than an unconditional reset() in .finally().
      // uploadArtifacts() already retries once internally; only on a
      // SUCCESSFUL upload is there nothing left worth preserving, so only
      // then do we call the full reset() (releases the camera/mic hardware
      // AND revokes the Blob URL). On failure — even after the retry — we
      // still release the hardware immediately via releaseStream() (same
      // privacy guarantee: never leave the camera light on), but
      // deliberately do NOT revoke the Blob URL: the candidate's only copy
      // of this recording must not be destroyed by a network hiccup that
      // has no retry-button/UI path today.
      if (recording.active) {
        recording.stopAndFinalize()
          .then((finalized) => recording.uploadArtifacts(finalized, { interviewSessionId: session.id }))
          .then((result) => {
            if (result?.ok) {
              // Sept 2026 Section 4 fix — surface the uploaded recording's id
              // so FinalReport can poll for the transcript that
              // uploadArtifacts() just triggered in the background. Set
              // BEFORE reset(): reset() only touches the recording hook's own
              // stream/blob state, never this page-level id.
              setRecordingId(result.recording?.id || null)
              recording.reset()
            } else {
              try { recording.releaseStream() } catch {}
              toast.error('Your interview report is ready, but saving the recording did not complete.')
            }
          })
          .catch(() => { try { recording.releaseStream() } catch {} })
      }
      // (When a live interviewer was on the call the plain voice says nothing more: a second, different voice closing the same
      // interview, one of them reading out a percentage, would undo the conversation that just happened. The report is on the
      // screen. Without one -- an ordinary voice interview, or a call whose picture failed -- the plain voice does the closing.)
      const liveInterviewer = videoMode && avatar.available && live.avatarStatus !== 'error'
      if (!liveInterviewer && goodbyeOutcome !== 'spoken' && goodbyeOutcome !== 'timeout' && voice.canSpeak && !liveRef.current.muted) {
        voice.speak(`That is a wrap. Your interview readiness is ${d.readiness_score} percent. Let us review together.`).catch(() => {})
      }
    } catch (e) { if (runIdRef.current === run) toast.error(e.message) } finally { setCompleting(false) }
  }

  const endEarly = async () => {
    if (voice.isListening) stopMic()
    if (Object.keys(answers).length === 0) {
      toast.error('Answer at least one question before ending.')
      return
    }
    // (the interviewer stops mid-sentence: the candidate has ended the call)
    try { avatar.interrupt() } catch { /* nothing was being said */ }
    await complete()
  }

  const restart = () => {
    runIdRef.current += 1          // anything still on its way for the interview being left is ignored when it arrives
    submittingRef.current = false
    if (voice.isListening) stopMic()
    voice.cancelSpeak()
    if (videoMode) video.stopPreview()
    // Sept 2026 Section 1 fix: hygiene release, same reasoning as
    // recording.reset() below — restart() is never reachable while a mic
    // session could be actively needed, so this is just cleanup.
    try { micHealth.release() } catch {}
    // Phase F.1 — defensive/idempotent hygiene only. restart() is only ever
    // reachable from the 'welcome' phase (before any recording could have
    // started) or the 'completed' phase (after complete() has already
    // stopped/finalized/uploaded it) — never mid-interview — so this is
    // never an active-recording teardown, just releasing any lingering
    // stream/blob state. Safe to call even if nothing was ever started.
    recording.reset()
    // Part C avatar layer — same defensive/idempotent hygiene reasoning as
    // recording.reset() above: restart() is only ever reachable before any
    // avatar connection could exist (welcome phase) or after complete()
    // already disconnected it (completed phase), never mid-interview. Safe
    // to call even if the avatar was never connected.
    avatar.disconnect()
    avatarSpokenForQidRef.current = null
    ackedQidRef.current = null
    turnMarksRef.current = null
    goodbyeStartedRef.current = false
    setPhase('setup'); setSession(null); setAnswers({}); setFinalReport(null); setTranscript(''); setNovaSpokenForQid(null); setTextMode(false)
    setVideoModeRaw(false); setShowCountdown(false); setPaused(false); setRecordingId(null)
  }

  return (
    <Room tone="interview">
      {/* The big page title is for setup and the report. During the live interview it took a third of a laptop
          screen and pushed the answer controls below the fold, so the interview itself is the whole page. */}
      {phase !== 'live' && (
        <RoomHeader
          chapterN="05"
          chapterTitle="Voice Interview Studio"
          title="Speak. Improve."
          emphasis="Repeat."
          narrator={`Voice-first mock interviews with ${nova.name}. Live transcript, follow-up probing, and a 12-dimension readiness report.`}
          tone="purple"
          actions={
            <Link href="/interview/history">
              <Button variant="outline" className="rounded-full h-10 gap-2 border-white/10 hover:border-secondary/40"><History className="w-4 h-4" /> Session history</Button>
            </Link>
          }
        />
      )}
      <div data-nova-tour="interview-hub" className="space-y-6">

        <AnimatePresence mode="wait">
          {phase === 'setup' && (
            <SetupPhase
              key="setup"
              type={type} setType={setType}
              targetRole={targetRole} setTargetRole={setTargetRole}
              targetCompany={targetCompany} setTargetCompany={setTargetCompany}
              difficulty={difficulty} setDifficulty={setDifficulty}
              questionCount={questionCount} setQuestionCount={setQuestionCount}
              start={start} starting={starting}
              limit={limit} setLimit={setLimit}
              voice={voice}
              textMode={textMode} setTextMode={setTextMode}
              videoMode={videoMode} setVideoMode={setVideoMode} video={video}
            />
          )}

          {phase === 'welcome' && session && (
            <WelcomePhase
              key="welcome"
              session={session}
              voice={voice}
              textMode={textMode} setTextMode={setTextMode}
              videoMode={videoMode} video={video}
              interviewerName={videoMode && avatar.available && avatar.displayName ? avatar.displayName : null}
              showCountdown={showCountdown}
              onEnableVideo={handleEnableVideo}
              onUseAudioInstead={handleUseAudioInstead}
              onCountdownDone={handleCountdownDone}
              onReady={handleReadyClick}
              onCancel={restart}
            />
          )}

          {phase === 'live' && session && currentQuestion && (
            <LivePhase
              key="live"
              session={session}
              askedCount={Object.keys(answers).length}
              isFollowUp={isFollowUp}
              activeQuestionText={activeQuestionText}
              transcript={transcript}
              setTranscript={setTranscript}
              voice={voice}
              micHealth={micHealth}
              textMode={textMode} setTextMode={switchTextMode}
              videoMode={videoMode} video={video} avatar={avatar} internalAvatar={internalAvatar}
              recordingActive={recording.active}
              paused={paused} onPause={pauseInterview} onResume={resumeInterview}
              showTranscript={showTranscript} setShowTranscript={setShowTranscript}
              editingTranscript={editingTranscript} setEditingTranscript={setEditingTranscript}
              startMic={startMic}
              stopMic={stopMic}
              replayQuestion={replayQuestion}
              submitAnswer={submitAnswer}
              evaluating={evaluating}
              endEarly={endEarly}
              onLeave={restart}
              completing={completing}
            />
          )}

          {phase === 'completed' && finalReport && (
            <FinalReport key="done" report={finalReport} restart={restart} answers={answers} recordingId={recordingId} />
          )}
        </AnimatePresence>
      </div>
    </Room>
  )
}

// -------------------------------------------------------------------------
// Phase components
// -------------------------------------------------------------------------

function SetupPhase({
  type, setType, targetRole, setTargetRole, targetCompany, setTargetCompany,
  difficulty, setDifficulty, questionCount, setQuestionCount,
  start, starting, limit, setLimit, voice, textMode, setTextMode,
  videoMode, setVideoMode, video,
}) {
  // Sept 2026 fix — one derived value drives the mode selector, the Start
  // button's label/icon, and the video-specific hint below, so they can
  // never disagree with each other or with the actual textMode/videoMode
  // state the rest of the page (and Phase F.1's recording wiring) reads.
  const activeMode = textMode ? 'text' : videoMode ? 'video' : 'voice'
  const selectMode = (key) => {
    if (key === 'text') setTextMode(true)
    else if (key === 'video') setVideoMode(true) // already clears textMode — see the wrapper above
    else { setTextMode(false); setVideoMode(false) } // 'voice'
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
      <GlassCard strong className="p-5 md:p-6">
        <div className="flex items-start gap-3 mb-5 flex-wrap">
          <div className="w-11 h-11 rounded-2xl grid place-items-center bg-gradient-to-br from-primary/30 to-secondary/30 text-primary">
            <Mic className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-[240px]">
            <h2 className="font-display text-xl leading-tight">Start a voice interview</h2>
            <p className="text-xs text-muted-foreground mt-1">
              {nova.name} will speak each question aloud. You answer with your voice. Your transcript builds live on-screen.
            </p>
          </div>
          <VoiceStatusBadge voice={voice} />
        </div>

        {/* Interview type */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 mb-5">
          {TYPES.map((t) => {
            const Icon = t.icon
            const active = type === t.key
            return (
              <button
                key={t.key}
                onClick={() => setType(t.key)}
                className={cn(
                  'text-left p-3 sm:p-4 rounded-2xl border transition-all',
                  active ? 'border-purple-500/60 bg-purple-500/10' : 'border-border/40 hover:border-border hover:bg-background/40'
                )}
              >
                <div className="flex items-center gap-2 mb-1">
                  <Icon className={cn('w-4 h-4', t.color)} />
                  <span className="text-sm font-semibold">{t.label}</span>
                  {active && <CheckCircle2 className="w-3.5 h-3.5 text-purple-400 ml-auto" />}
                </div>
                <div className="text-[11px] text-muted-foreground leading-tight">{t.desc}</div>
              </button>
            )
          })}
        </div>

        {/* Interview Mode — Sept 2026 fix (Section 2): explicit, equal-footing
            Text / Voice / Video selector. Replaces the old buried "Use text
            instead" / "Turn on camera" toggle links with three cards styled
            like the Interview type selector above, so video is a first-class
            choice, not an afterthought. */}
        <div className="mb-5">
          <div className="text-[11px] uppercase tracking-widest text-muted-foreground mb-2">Interview mode</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
            {MODES.map((m) => {
              const Icon = m.icon
              const active = activeMode === m.key
              return (
                <button
                  key={m.key}
                  type="button"
                  aria-label={`Interview mode: ${m.label}`}
                  aria-pressed={active}
                  onClick={() => selectMode(m.key)}
                  className={cn(
                    'text-left p-3 sm:p-4 rounded-2xl border transition-all',
                    active ? 'border-purple-500/60 bg-purple-500/10' : 'border-border/40 hover:border-border hover:bg-background/40'
                  )}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <Icon className={cn('w-4 h-4', active ? 'text-purple-300' : 'text-muted-foreground')} />
                    <span className="text-sm font-semibold">{m.label}</span>
                    {active && <CheckCircle2 className="w-3.5 h-3.5 text-purple-400 ml-auto" />}
                  </div>
                  <div className="text-[11px] text-muted-foreground leading-tight">{m.desc}</div>
                </button>
              )
            })}
          </div>
          {!voice.supported && (
            <div className="mt-2 text-[11px] text-yellow-300 inline-flex items-center gap-1.5">
              <AlertTriangle className="w-3 h-3" /> Voice not detected in this browser — text mode will be used.
            </div>
          )}
          {videoMode && (
            <div className="mt-3 flex items-center gap-3 flex-wrap">
              <VideoDiagnosticsNote video={video} />
              <span className="text-[11px] text-muted-foreground max-w-md">
                You&apos;ll be asked to allow camera + microphone access on the next screen. Your video will be recorded so you can review your interview performance afterward. Once it starts you simply talk: there is nothing to record or submit, and your interviewer replies when you pause.
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
          <Input
            placeholder="Target role (optional)"
            value={targetRole}
            onChange={(e) => setTargetRole(e.target.value)}
            className="h-11 rounded-2xl bg-secondary/60 border-border/60"
          />
          <Input
            placeholder="Target company (optional)"
            value={targetCompany}
            onChange={(e) => setTargetCompany(e.target.value)}
            className="h-11 rounded-2xl bg-secondary/60 border-border/60"
          />
          <Select value={difficulty} onValueChange={setDifficulty}>
            <SelectTrigger className="h-11 rounded-2xl bg-secondary/60 border-border/60"><SelectValue placeholder="Difficulty" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="easy">Easy</SelectItem>
              <SelectItem value="medium">Medium</SelectItem>
              <SelectItem value="hard">Hard</SelectItem>
            </SelectContent>
          </Select>
          <Select value={String(questionCount)} onValueChange={(v) => setQuestionCount(Number(v))}>
            <SelectTrigger className="h-11 rounded-2xl bg-secondary/60 border-border/60"><SelectValue placeholder="Questions" /></SelectTrigger>
            <SelectContent>
              {[3, 5, 7, 10].map((n) => (
                <SelectItem key={n} value={String(n)}>{n} questions</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {limit ? (
          <LimitReachedNotice
            limit={limit}
            onPurchased={() => { setLimit(null); start() }}
            onDismiss={() => setLimit(null)}
            className="mb-4"
          />
        ) : null}

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            onClick={start}
            disabled={starting}
            className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-11 px-6 gap-2 purple-glow"
          >
            {starting ? (
              <><Loader2 className="w-4 h-4 animate-spin" /> Preparing questions…</>
            ) : activeMode === 'text' ? (
              <><Type className="w-4 h-4" /> Start text interview</>
            ) : activeMode === 'video' ? (
              <><Video className="w-4 h-4" /> Start video interview</>
            ) : (
              <><Mic className="w-4 h-4" /> Start voice interview</>
            )}
          </Button>
        </div>

        {/* Phase 8 · Inline voice diagnostics (Bug F) */}
        <VoiceDiagnosticsPanel voice={voice} />
      </GlassCard>
    </motion.div>
  )
}

function VoiceDiagnosticsPanel({ voice }) {
  const [permState, setPermState] = useState('unknown')
  const [secure, setSecure]       = useState(true)
  const [hasMD,   setHasMD]       = useState(true)
  const [ua,      setUA]          = useState('')
  const [open,    setOpen]        = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    setSecure(!!window.isSecureContext)
    setHasMD(!!navigator.mediaDevices?.getUserMedia)
    setUA(navigator.userAgent || '')
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'microphone' }).then((p) => {
        setPermState(p.state)
        p.onchange = () => setPermState(p.state)
      }).catch(() => setPermState('unknown'))
    }
  }, [])

  // Milestone 1.1 fix-sprint ("background microphone test UI" bug): this
  // used to render a PERMANENT status banner on the setup screen for every
  // visitor — "All voice systems ready — you can start the interview." /
  // "Voice ready — permission will be requested when you tap the mic." —
  // even when nothing was wrong and before anyone had chosen to start an
  // interview. That reads exactly like a background mic-testing widget,
  // which the product spec explicitly forbids. This component never itself
  // calls getUserMedia (only the passive, non-prompting
  // navigator.permissions.query), and the real permission request already
  // happens correctly, once, inside beginQuestioning() behind the actual
  // "Start voice interview" click below. So now this only renders anything
  // when there's a REAL problem the user needs to know about before they
  // try — otherwise it renders nothing, matching the "no developer jargon
  // unless permission fails" rule.
  const problem = (() => {
    if (!secure) return 'HTTPS required — voice interviews need a secure connection.'
    if (!voice.canListen) return 'Voice input isn’t supported in this browser. Try Chrome, Edge, or Safari 14.5+, or use text instead.'
    if (!hasMD) return 'This browser blocks microphone access. Try Chrome, Edge, or Safari, or use text instead.'
    if (permState === 'denied') return 'Microphone is blocked for this site. Click the mic icon in your address bar, allow it, then refresh.'
    return null
  })()

  if (!problem) return null

  return (
    <div className="mt-5 rounded-2xl border px-3 py-2.5 text-red-300 border-red-500/40 bg-red-500/10">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] w-full text-left"
      >
        <AlertTriangle className="w-3.5 h-3.5" />
        <span className="flex-1 normal-case tracking-normal text-xs">{problem}</span>
        <span className="text-[10px] opacity-70">{open ? 'Hide' : 'Details'}</span>
      </button>
      {open && (
        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[11px] font-mono text-foreground/85">
          <DiagRow label="Secure context (HTTPS)"  value={String(secure)} good={secure} />
          <DiagRow label="Speech Recognition API"  value={voice.canListen ? 'available' : 'MISSING'} good={voice.canListen} />
          <DiagRow label="Speech Synthesis API"    value={voice.canSpeak ? 'available' : 'MISSING'} good={voice.canSpeak} />
          <DiagRow label="getUserMedia API"        value={hasMD ? 'available' : 'MISSING'} good={hasMD} />
          <DiagRow label="Microphone permission"   value={permState} good={permState === 'granted'} warn={permState === 'prompt' || permState === 'unknown'} />
          <DiagRow label="Provider"                value={voice.provider_name || 'browser'} good />
          <div className="md:col-span-2 text-[10px] text-muted-foreground/70 truncate mt-1" title={ua}>UA: {ua}</div>
          <div className="md:col-span-2 flex gap-2 mt-1">
            <Link href="/mic-test" className="text-[11px] underline text-purple-300 hover:text-purple-200">Run full diagnostics →</Link>
          </div>
        </div>
      )}
    </div>
  )
}

function DiagRow({ label, value, good, warn }) {
  const color = good ? 'text-emerald-300' : warn ? 'text-amber-300' : 'text-red-300'
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className={color}>{value}</span>
    </div>
  )
}

function WelcomePhase({
  session, voice, textMode, setTextMode, onReady, onCancel,
  videoMode, video, interviewerName, showCountdown, onEnableVideo, onUseAudioInstead, onCountdownDone,
}) {
  // With a real interviewer on screen (a video interview with an avatar) the brief is theirs, not Nova's.
  const briefBy = interviewerName || nova.name
  const durationEst = (session.question_count_target || 5) * 3
  // Video mode needs the camera preview stream resolved before "I'm ready"
  // can meaningfully start the countdown -- the consent gate handles that.
  const videoNeedsConsent = videoMode && !video.stream
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
      <GlassCard strong className="p-5 md:p-8 relative overflow-hidden">
        <div className="absolute -top-24 -right-24 w-64 h-64 rounded-full opacity-40"
             style={{ background: 'radial-gradient(closest-side, rgba(168,139,250,0.35), transparent 70%)' }} />

        {showCountdown ? (
          <VideoCountdown seconds={3} onDone={onCountdownDone} />
        ) : (
        <div className="relative flex flex-col md:flex-row items-start gap-6">
          {/* Nova avatar with waveform, or the candidate's own camera preview once granted */}
          <div className="relative flex-shrink-0 mx-auto md:mx-0">
            {videoMode && video.stream ? <CameraPreviewTile video={video} size="md" /> : <NovaAvatar speaking={voice.isSpeaking} size="lg" />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">{briefBy} · Interview brief</div>
            <h2 className="mt-1 font-display text-2xl md:text-3xl leading-snug text-foreground/95">
              Ready when you are.
            </h2>
            <p className="mt-2 text-sm text-muted-foreground max-w-2xl leading-relaxed">
              {videoMode
                ? 'We will talk it through like a real interview: I ask, you answer out loud, and I reply when you pause. Your words appear live as captions, and if an answer is thin I will follow up before we move on. There is nothing to press while we talk.'
                : "I'll speak each question aloud. You answer with your voice — your transcript builds live on screen. If a response is thin, I'll ask a follow-up before we move on."}
            </p>
            {/* Said once, calmly, BEFORE the call starts (and not on the call itself): the candidate knows what they are
                talking to, and then gets the real-call experience. */}
            {videoMode && interviewerName ? (
              <p data-testid="ai-disclosure" className="mt-3 inline-flex max-w-2xl items-start gap-2 text-[12px] leading-relaxed text-muted-foreground">
                <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                <span>AI-led interview: your interviewer is an AI, so treat it like a real call.</span>
              </p>
            ) : null}

            <div className="mt-5 grid grid-cols-2 md:grid-cols-3 gap-2 sm:gap-3">
              <BriefStat label="Interview type" value={capitalize(session.type)} />
              <BriefStat label="Difficulty"    value={capitalize(session.difficulty || 'medium')} />
              <BriefStat label="Questions"     value={String(session.question_count_target || 5)} />
              {session.target_role    && <BriefStat label="Target role" value={session.target_role} />}
              {session.target_company && <BriefStat label="Company"     value={session.target_company} />}
              <BriefStat label="Duration"      value={`~${durationEst} min`} />
            </div>

            {videoMode && video.stream && (
              <div className="mt-4">
                <VideoControlsBar video={video} />
              </div>
            )}

            {videoNeedsConsent ? (
              <div className="mt-6">
                <VideoConsentGate video={video} onEnable={onEnableVideo} onUseAudioInstead={onUseAudioInstead} />
              </div>
            ) : (
              <div className="mt-6 flex items-center gap-2 flex-wrap">
                <Button onClick={onReady} className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-11 px-6 gap-2 purple-glow">
                  <Mic className="w-4 h-4" /> I&apos;m ready — begin
                </Button>
                <button
                  type="button"
                  onClick={() => setTextMode((v) => !v)}
                  className="text-[12px] uppercase tracking-widest text-muted-foreground hover:text-foreground transition inline-flex items-center gap-1.5"
                >
                  <Keyboard className="w-3.5 h-3.5" /> {textMode ? 'Voice mode' : 'Use text instead'}
                </button>
                <button
                  type="button"
                  onClick={voice.toggleMute}
                  className="text-[12px] uppercase tracking-widest text-muted-foreground hover:text-foreground transition inline-flex items-center gap-1.5"
                >
                  {voice.isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {voice.isMuted ? 'Unmute' : 'Mute'} {interviewerName ? 'interviewer' : 'Nova'}
                </button>
                <button
                  type="button"
                  onClick={onCancel}
                  className="ml-auto text-[12px] uppercase tracking-widest text-muted-foreground hover:text-foreground transition"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
        )}
      </GlassCard>
    </motion.div>
  )
}

function LivePhase({
  session, askedCount, isFollowUp, activeQuestionText,
  transcript, setTranscript, voice, micHealth, textMode, setTextMode,
  videoMode, video, avatar, internalAvatar, recordingActive, paused, onPause, onResume,
  showTranscript, setShowTranscript, editingTranscript, setEditingTranscript,
  startMic, stopMic, replayQuestion,
  submitAnswer, evaluating, endEarly, onLeave, completing,
}) {
  // Part C avatar layer — true only when a real, connected-or-connecting
  // avatar is actually presenting this interview; every other mode
  // (text/voice, or video with no configured avatar) leaves this false and
  // every branch below collapses to exactly today's existing behaviour.
  // Status 'error' deliberately falls back to the plain NovaAvatar rather
  // than showing a broken tile for the rest of the interview (requirement
  // 12: fail explicitly, never fake — the honest failure already surfaced
  // once via the page-level toast in InterviewPage).
  const avatarActive = videoMode && avatar.available && avatar.status !== 'error'
  // With a live interviewer, "speaking" covers the gaps too (a line is queued, being fetched, or still going out), so
  // the microphone never opens in the half-second between "mm-hm, thank you" and the question.
  const interviewerSpeaking = avatarActive ? (avatar.speaking || avatar.busy) : voice.isSpeaking
  // With a photoreal or in-house avatar the interviewer has a name and a face; otherwise it is Nova, as before.
  const askerName = avatarActive && avatar.displayName ? avatar.displayName
    : internalAvatar.active && internalAvatar.displayName ? internalAvatar.displayName
    : nova.name
  // Part C rebuild — session.questions (the old fixed-array model) is
  // always [] for a live orchestrator-driven session. question_count_target
  // is the same value the server used to size competencyPlan/
  // maxPrimaryQuestions (see interview.service.js's startSession()), so
  // it's the right total for the progress bar; coverage.total (competency
  // count) is the fallback for any legacy session that lacks it, then a
  // hardcoded 5 last.
  const total = session.question_count_target || session.coverage?.total || 5

  // ROUND 7 — explicit "requesting permission" UI state. The getUserMedia
  // gate inside startMic()/useNovaVoice.startListen() can take a moment to
  // resolve (or shows the browser's own native permission prompt) before
  // voice.isListening ever flips true; until now the mic button gave zero
  // visual feedback during that window, which reads as an unresponsive
  // click on a slow permission decision. Purely additive — does not change
  // when startMic/stopMic are actually invoked or what they do.
  const [requestingMic, setRequestingMic] = useState(false)
  useEffect(() => {
    if (voice.isListening || voice.error) setRequestingMic(false)
  }, [voice.isListening, voice.error])
  const handleStartMicClick = () => { setRequestingMic(true); startMic() }

  // Sept 2026 Section 1 fix — micHealth's own state, surfaced alongside
  // voice.error (which only ever reflects useNovaVoice/SpeechRecognition's
  // OWN errors, never the initial beginQuestioning() probe, and never a
  // silent mid-interview device.readyState change that SpeechRecognition
  // itself doesn't happen to surface). Three real, distinguishable cases:
  //   - UNAVAILABLE: no microphone device exists at all.
  //   - DENIED/ERROR: a device exists but access is blocked/failed.
  //   - a live 'device-ended' error: a device that WAS working just
  //     disconnected mid-interview (real getUserMedia track 'ended' event,
  //     not a guess — see hooks/useMicHealth.js).
  // `micReconnected` distinguishes "still gone" from "a mic is available
  // again, worth hitting Retry for" using the SAME live device list
  // (updated by the browser's own 'devicechange' event, already wired
  // inside useMediaController — nothing new to poll here).
  const micBlocked = !textMode && (
    micHealth?.permission === PermissionState.DENIED ||
    micHealth?.permission === PermissionState.UNAVAILABLE ||
    micHealth?.permission === PermissionState.ERROR ||
    micHealth?.error != null
  )
  const micReconnected = micBlocked && (micHealth?.devices?.length || 0) > 0 && micHealth?.permission !== PermissionState.DENIED
  const micHealthMessage = micHealth?.error?.userMessage
    || (micHealth?.permission === PermissionState.UNAVAILABLE ? 'No microphone was detected on this device.' : null)
    || (micHealth?.permission === PermissionState.DENIED ? 'Microphone access is blocked for this site.' : null)
  const handleRetryMic = async () => {
    setRequestingMic(true)
    const result = await micHealth.requestAccess()
    if (result.ok) handleStartMicClick()
    else setRequestingMic(false)
    // On failure micHealth.permission/.error already reflect the fresh
    // attempt (a real re-render, not a stale closure) — the banner below
    // updates from that on its own, no extra state needed here.
  }

  // Phase 9 — lightweight, display-only answer timer for the video presence
  // experience. Purely presentational: the parent's durationRef (used for
  // the real WPM/pace calculation sent to evaluation) is completely
  // unaffected by this. Resets per question, ticks once/second while
  // actively answering, and freezes while paused/evaluating/completing.
  const [elapsedSec, setElapsedSec] = useState(0)
  useEffect(() => { setElapsedSec(0) }, [activeQuestionText])
  useEffect(() => {
    if (!videoMode || paused || evaluating || completing || !voice.isListening) return
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [videoMode, paused, evaluating, completing, voice.isListening])
  const timerLabel = `${String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:${String(elapsedSec % 60).padStart(2, '0')}`

  // Everything said or typed so far for this question (finalised words plus the ones still being recognised), and
  // what the answer controls should look like for it. One place decides, so the text box, the mic and the Submit
  // button can never disagree about whether the candidate is able to move on.
  const draft = composeDraft(transcript, voice.partial)

  // ---- Video mode is a conversation ---------------------------------------------------------------------------
  // In video mode the candidate does not operate a recorder. The interviewer asks; the microphone opens by itself a
  // beat after they finish; live captions show what is heard; when the candidate has been quiet long enough for the
  // answer to sound finished (endOfTurnDelayMs: longer after "and then...", longer still after "let me think", never
  // for "um"), the page sends it, the interviewer acknowledges it and notes it, and speaks the next question. If the browser
  // stops the recogniser the page brings it back (what was already said is carried over); if it cannot, or cannot
  // listen at all, the candidate is told plainly and gets a typing box WITH a Submit button. Voice and text mode are
  // not touched by any of this: `conversational` is false for them and every branch below falls through unchanged.
  const [typeInstead, setTypeInstead] = useState(false) // video only: the candidate chose to type (local, because the page drops video mode when text mode is set)
  const [micStalled, setMicStalled] = useState(false)    // the recogniser kept stopping and could not be brought back
  const [sendFailures, setSendFailures] = useState(0)
  const [retryPending, setRetryPending] = useState(false) // an answer is being sent, or is waiting to be sent again
  const qKey = session.current_question?.id || activeQuestionText || ''
  const conv = useRef(null) // per-question bookkeeping; replaced (not mutated) when the question changes
  if (!conv.current || conv.current.key !== qKey) {
    conv.current = { key: qKey, started: false, spoke: false, restarts: 0, deliberateStop: false, answered: false }
  }
  const terminalVoiceError = isTerminalVoiceError(voice.error?.code)
  const voiceUnavailable = !!videoMode && !textMode && (!voice.canListen || micBlocked || terminalVoiceError)
  const sending = evaluating || retryPending
  const gaveUpSending = sendFailures >= MAX_AUTO_SEND_FAILURES
  const avatarConnecting = !!videoMode && !!avatar.available && (avatar.status === 'idle' || avatar.status === 'connecting')
  // What the answer controls should look like for it. One place decides, so the text box, the mic and the Submit
  // button can never disagree about whether the candidate is able to move on.
  const controls = conversationControls({
    videoMode, textMode, typeInstead, voiceUnavailable, listening: voice.isListening, evaluating: sending, completing, paused, draft, sendFailures, micStalled,
  })
  const conversational = controls.conversational
  const typingNow = controls.typing // text mode, or video where the candidate types (their choice, or voice is unavailable)
  const canListen = voice.canListen && !typingNow
  const status = conversationStatus({
    askerName, interviewerSpeaking, listening: voice.isListening, hasDraft: hasAnswerContent(draft), evaluating: sending, completing, paused,
    requestingMic, typing: typingNow, voiceUnavailable, micStalled, listeningSeconds: elapsedSec, sendFailures,
  })
  const busyMessage = completing ? 'Wrapping up your interview report…' : 'Noting your answer…'

  // ---- The call screen (a video interview with a live interviewer) -----------------------------------------------------------
  // The question is ASKED, not written down. It appears as text only when the candidate turns captions on, mutes the
  // interviewer, or the question could not be spoken (see questionTextVisible). The switch is remembered in this browser.
  const [captionsOn, setCaptionsOn] = useState(false)
  useEffect(() => {
    try { setCaptionsOn(window.localStorage.getItem(CAPTIONS_KEY) === '1') } catch { /* private window: captions start off */ }
  }, [])
  const toggleCaptions = () => {
    const next = !captionsOn
    setCaptionsOn(next)
    try { window.localStorage.setItem(CAPTIONS_KEY, next ? '1' : '0') } catch { /* not remembered; still switched */ }
  }
  const speechFailed = !!avatar.speechProblem && (!avatar.speechProblem.qid || avatar.speechProblem.qid === session.current_question?.id)
  // (while the browser keeps the interviewer's sound off until a tap, the face talks and nobody hears it: the question is written too)
  const showQuestionText = questionTextVisible({ captions: captionsOn, muted: voice.isMuted, speechFailed, blocked: avatarActive && !!avatar.audioBlocked })

  // The newest words the candidate has said or typed for this question. A recogniser that stops on its own drops the
  // words it had not finalised yet; this keeps them so the restarted recogniser carries them over.
  const bestDraftRef = useRef('')
  useEffect(() => {
    const best = bestDraftRef.current
    if (voice.isListening || typingNow || !best || !best.startsWith(draft)) bestDraftRef.current = draft
  }, [draft, voice.isListening, typingNow])

  // Sending an answer from a conversation. Stop the microphone, give the recogniser a beat to hand over its last
  // words, send. Success: the page has already moved on. Failure: the words are still here; try again by itself after a
  // calm wait (2.5 s, then 5 s), and after the third failure stop and offer one button, because nobody is there to
  // press a Retry in a toast. A stale question or a send that is already running is not a failure.
  const attemptRef = useRef(false)
  const sendFailuresRef = useRef(0)
  const retryTimerRef = useRef(null)
  const sendConversationalAnswer = async (text) => {
    const answer = String(text || '').trim()
    if (!answer || attemptRef.current) return
    const mine = conv.current // the question this answer belongs to (conv.current is replaced when the next one arrives)
    attemptRef.current = true
    clearTimeout(retryTimerRef.current); retryTimerRef.current = null
    setRetryPending(true)
    mine.deliberateStop = true
    latest.current.stopMic()
    await new Promise((r) => setTimeout(r, 150))
    // Words the recogniser handed over during that beat belong to the answer too (never anything but an extension of it).
    const newest = String(latest.current.draft || '').trim()
    const toSend = newest.startsWith(answer) ? newest : answer
    let res
    try { res = await latest.current.submitAnswer(toSend, { conversational: true }) } catch (e) { res = { ok: false, error: e?.message } }
    attemptRef.current = false
    if (res?.ok) { sendFailuresRef.current = 0; setSendFailures(0); mine.answered = true; setRetryPending(false); return }
    if (!res || res.busy || res.stale || res.empty) { setRetryPending(false); return }
    const failures = sendFailuresRef.current + 1
    sendFailuresRef.current = failures
    setSendFailures(failures)
    const wait = retryDelayPenaltyMs(failures)
    if (!Number.isFinite(wait)) { setRetryPending(false); return } // gave up: the Retry button takes over
    retryTimerRef.current = setTimeout(() => { retryTimerRef.current = null; sendConversationalAnswer(toSend) }, wait)
  }

  // Pause-based auto-submit. This used to be a timer inside an effect that listed `submitAnswer` as a dependency;
  // that function is new on every render and the live mic meter re-renders this page about ten times a second, so
  // the timer was cancelled again and again and practically never fired — and voice mode had no Submit button to
  // fall back on. The timer now lives in createSilenceSubmitter() (outside React's render cycle); renders can no
  // longer cancel it, and `latest` always points at the newest submit/stop functions for when it does fire.
  const [autoSubmitIn, setAutoSubmitIn] = useState(null)
  const onTurnEnd = (text) => {
    if (modeRef.current.conversational) { sendConversationalAnswer(text); return }
    latest.current.stopMic()
    // A beat for the recogniser to hand over its last words; the text the timer was watching is what is sent.
    setTimeout(() => latest.current.submitAnswer(text), 150)
  }
  const modeRef = useRef({ conversational: false, quick: false })
  // Stops whichever voice is talking (the browser's speech, or a connected avatar). Used by the stuck-speech watchdog.
  const cancelSpeech = () => {
    try { voice.cancelSpeak() } catch {}
    try { avatar.interrupt() } catch {}
  }
  const latest = useRef({ submitAnswer, stopMic, startMic, onTurnEnd, draft, cancelSpeech })
  useEffect(() => {
    latest.current = { submitAnswer, stopMic, startMic, onTurnEnd, draft, cancelSpeech }
    modeRef.current.conversational = conversational
    modeRef.current.quick = conversational && avatarActive
  })
  const silenceRef = useRef(null)
  if (!silenceRef.current) {
    silenceRef.current = createSilenceSubmitter({
      onCountdown: setAutoSubmitIn,
      // Voice mode waits a fixed four seconds. A video conversation asks endOfTurnDelayMs instead: it waits longer
      // after "and then..." or "let me think", answers a long finished answer sooner, and never arms for "um".
      // (With a live interviewer on screen the pause is the quick profile: the same rules, a shorter wait, so the
      // conversation keeps its pace. Never shorter than a person's natural breath, see QUICK_PAUSE_*.)
      delayMs: (text) => (modeRef.current.conversational ? endOfTurnDelayMs(text, { quick: modeRef.current.quick }) : SILENCE_SUBMIT_MS),
      minChars: () => (modeRef.current.conversational ? TURN_MIN_CHARS : MIN_AUTO_SUBMIT_CHARS),
      onFire: (text) => latest.current.onTurnEnd(text),
    })
  }
  // A new question, or a submit that failed and left the answer in place: allow auto-submit again. Declared BEFORE
  // the effect below so that, in the same commit, reset happens first and the next touch can re-arm.
  useEffect(() => { silenceRef.current.reset() }, [activeQuestionText, evaluating])
  useEffect(() => {
    const s = silenceRef.current
    if (typingNow) { s.cancel(); return }
    if (conversational) {
      // There is no Submit button here, so the pause timer must not depend on the recogniser still running: an answer
      // that is waiting must still be sent if the microphone drops out. It is held back while the interviewer talks,
      // while an answer is being sent (or is waiting to be sent again), and while paused. reset(), not cancel(),
      // so that the same words re-arm the timer afterwards (cancel() would remember them and never fire for them).
      if (paused || sending || completing || interviewerSpeaking || sendFailures > 0) { s.reset(); return }
      s.touch(draft)
      return
    }
    if (!voice.isListening || paused || evaluating || completing) { s.cancel(); return }
    s.touch(draft)
  }, [draft, voice.isListening, typingNow, conversational, paused, evaluating, sending, completing, interviewerSpeaking, sendFailures])
  useEffect(() => () => silenceRef.current?.cancel(), [])

  // Ctrl/Cmd+Enter submits in every mode (plain Enter already submits from the text box).
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && controls.canSubmit) {
        e.preventDefault()
        if (modeRef.current.conversational) latest.current.onTurnEnd(latest.current.draft)
        else latest.current.submitAnswer()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [controls.canSubmit])

  // The few controls a conversation keeps: ask for the question again, type instead (and back), and two calm retries
  // that only appear when something has actually gone wrong.
  const stopMicOnPurpose = () => { if (voice.isListening) { conv.current.deliberateStop = true; stopMic() } }
  const goTyping = () => {
    stopMicOnPurpose()
    try { voice.cancelSpeak() } catch {}
    setTypeInstead(true)
  }
  const backToVoice = () => { if (voiceUnavailable) return; conv.current.started = true; conv.current.deliberateStop = true; setTypeInstead(false) }
  const toggleVideoTyping = () => (typingNow ? backToVoice() : goTyping())
  const handleRepeat = () => { if (conversational) stopMicOnPurpose(); replayQuestion() }
  const retryMic = () => { conv.current.restarts = 0; conv.current.deliberateStop = true; setMicStalled(false) }
  const retrySend = () => {
    clearTimeout(retryTimerRef.current); retryTimerRef.current = null
    sendFailuresRef.current = 0; setSendFailures(0)
    sendConversationalAnswer(latest.current.draft)
  }
  // Asking for the question again needs a voice to ask it with (a muted interviewer cannot be asked to speak), and nothing else being
  // said or sent right now.
  const repeatDisabled = (avatarActive ? (voice.isMuted || (avatar.status !== 'ready' && avatar.status !== 'speaking')) : (!voice.canSpeak || voice.isMuted || voice.isSpeaking))
    || (conversational && (sending || completing || paused))

  // Auto-start mic when Nova finishes speaking the question (voice mode only).
  // Phase 8 (Bug B fix): We used to require wasSpeakingRef=true (i.e. TTS
  // observably started). That silently blocked the mic on devices where
  // TTS is muted, canceled, or the OS blocks autoplay. Now:
  //   - If we ever observed TTS speaking → auto-start ~700ms after TTS ends.
  //   - Otherwise → auto-start after a 3.5s fallback timer per question.
  //   - User can always tap the mic manually to override.
  const autoStartedRef = useRef(null)
  const wasSpeakingRef = useRef(false)
  useEffect(() => {
    if (typingNow) return
    if (conversational) return // a video conversation has its own, sturdier version of this (below)
    if (paused) return
    if (!canListen) return
    if (evaluating || completing) return
    if (voice.isListening) return
    // Reset per-question when the question text changes.
    if (autoStartedRef.current === activeQuestionText) return
    // Part C avatar layer — wait for whichever pipeline is actually voicing
    // the interviewer right now. In every mode other than a connected
    // avatar this is exactly voice.isSpeaking, unchanged from before.
    if (interviewerSpeaking) return

    const shouldStartAfterTTS = wasSpeakingRef.current
    // Delay 700ms if TTS/avatar speech just ended, 3500ms if we're using the fallback path.
    const delay = shouldStartAfterTTS ? 700 : 3500
    const t = setTimeout(() => {
      if (voice.isListening) return
      autoStartedRef.current = activeQuestionText
      wasSpeakingRef.current = false
      handleStartMicClick()
    }, delay)
    return () => clearTimeout(t)
  }, [voice.isSpeaking, voice.isMuted, voice.isListening, voice.canSpeak, canListen, typingNow, conversational, paused, activeQuestionText, startMic, evaluating, completing, interviewerSpeaking])

  // Record that the interviewer (Nova's browser TTS, or the real avatar)
  // started speaking for this question.
  // (qKey is a dependency because the next question can arrive while the interviewer is still saying "mm-hm, thank you":
  // `interviewerSpeaking` does not change then, but this is a new question and it has been spoken for.)
  useEffect(() => {
    if (interviewerSpeaking) { wasSpeakingRef.current = true; conv.current.spoke = true }
  }, [interviewerSpeaking, qKey])

  // The quick "mm-hm, thank you" is asked for ahead of time, as soon as the candidate starts answering, so it is ready the
  // instant the answer goes out. (Asking again within 90 seconds is a no-op.)
  const hasWords = hasAnswerContent(draft)
  const prefetchAck = avatar.prefetchAck
  // (the longer thanks and the kind one are asked for as soon as the answer is going that way -- by its shape only, never its quality)
  const ackBank = hasWords ? ackKindFor(draft) : 'default'
  useEffect(() => {
    if (conversational && avatarActive && hasWords && !paused) {
      try { prefetchAck('default'); if (ackBank !== 'default') prefetchAck(ackBank) } catch { /* best effort */ }
    }
  }, [conversational, avatarActive, hasWords, paused, qKey, prefetchAck, ackBank])

  // ---- Video conversation: the microphone opens by itself, and comes back by itself --------------------------
  // nextMicAction() (tested in plain node) decides; this effect only carries it out. It opens the microphone half a
  // second after the interviewer finishes (or after 3.5 s if we never heard them speak), brings it back 0.6 s after
  // the browser stops the recogniser (up to six times per question; planned stops like Pause or "Repeat the question"
  // do not count), and never opens it while the interviewer is talking, an answer is going out, the interview is
  // paused, voice is unavailable, or a Simli avatar is still connecting.
  useEffect(() => {
    if (!conversational) return
    const c = conv.current
    if (c.answered) return
    const action = nextMicAction({
      conversational, paused, evaluating: sending || gaveUpSending, completing, interviewerSpeaking, avatarConnecting,
      listening: voice.isListening, requestingMic, canListen: voice.canListen, micBlocked, errorCode: voice.error?.code,
      startedForQuestion: c.started, interviewerSpokeThisQuestion: c.spoke, restarts: c.restarts,
    })
    if (action.act === 'none') {
      if (action.reason === 'restart_limit') setMicStalled(true)
      return
    }
    const timer = setTimeout(() => {
      const cur = conv.current
      if (action.act === 'restart' && !cur.deliberateStop) cur.restarts += 1
      cur.deliberateStop = false
      cur.started = true
      setRequestingMic(true)
      latest.current.startMic({ carry: action.act === 'restart' ? bestDraftRef.current : '', stayInMode: true, quiet: true })
    }, action.delayMs)
    return () => clearTimeout(timer)
  }, [conversational, paused, sending, gaveUpSending, completing, interviewerSpeaking, avatarConnecting, voice.isListening, voice.canListen, voice.error, requestingMic, micBlocked, micStalled, qKey])

  // The interviewer started talking while the microphone was open (they were asked to repeat the question, or a slow
  // avatar spoke late): close it, so the recogniser never transcribes the interviewer. It comes back afterwards.
  useEffect(() => {
    if (conversational && interviewerSpeaking && voice.isListening) { conv.current.deliberateStop = true; latest.current.stopMic() }
  }, [conversational, interviewerSpeaking, voice.isListening])
  useEffect(() => { if (paused) conv.current.deliberateStop = true }, [paused])
  // No Submit and no mic button means a stuck voice cannot be worked around by the candidate, so: if the browser never
  // says the interviewer has finished speaking (a known speech-synthesis quirk), stop waiting after a generous time
  // for a question of this length, so the microphone can still open.
  // (A live interviewer says more than the question: the greeting before the first one, "mm-hm, thank you". The video hook
  // knows exactly when it has finished and ends a lost "silent" itself, so for the live interviewer this is only a far-off last
  // resort; the question's length says nothing about how long the whole stretch of speech is.)
  useEffect(() => {
    if (!conversational || !interviewerSpeaking) return
    const ms = avatarActive
      ? AVATAR_SPEECH_WATCHDOG_MS
      : Math.min(90000, Math.max(15000, 8000 + String(activeQuestionText || '').length * 90))
    const t = setTimeout(() => latest.current.cancelSpeech(), ms)
    return () => clearTimeout(t)
  }, [conversational, interviewerSpeaking, activeQuestionText, avatarActive])
  // A microphone that never reports back must not leave the page waiting forever: after six seconds try again.
  useEffect(() => {
    if (!conversational || !requestingMic) return
    const t = setTimeout(() => setRequestingMic(false), 6000)
    return () => clearTimeout(t)
  }, [conversational, requestingMic])
  // A new question starts clean: no stalled microphone, no failed sends, no leftover words.
  useEffect(() => {
    setMicStalled(false); setSendFailures(0); setRetryPending(false)
    sendFailuresRef.current = 0; attemptRef.current = false
    clearTimeout(retryTimerRef.current); retryTimerRef.current = null
    bestDraftRef.current = ''
  }, [qKey])
  useEffect(() => () => clearTimeout(retryTimerRef.current), [])

  // ---- A video interview with a live interviewer is a call ------------------------------------------------------------------
  // Everything above (the microphone opening by itself, the pause timer, retries, typing as a fallback) is the same for the
  // call and for every other mode; only what is drawn differs. The interviewer fills the screen, the question is spoken
  // rather than written, and nothing on it says "thinking", asks anyone to wait, or says what the interviewer is (the honest line is on the screen
  // before the call). If the live picture fails, avatarActive turns false and the layout below takes over in the normal voice.
  if (avatarActive) {
    const voiceTrouble = (voice.error || micBlocked) && !textMode && (!conversational || micStalled)
    const voiceNotice = !voiceTrouble ? ''
      : (conversational && micStalled)
        ? 'I could not keep your microphone open. Retry the microphone, or type your answer instead.'
        : (voice.error?.userMessage || voice.error?.message || micHealthMessage || 'The microphone is not working.')
    return (
      <AvatarCall
        avatar={avatar}
        video={video}
        name={askerName}
        progress={`Question ${Math.min(askedCount + 1, total)} of ${total}`}
        timer={timerLabel}
        recording={!!recordingActive}
        status={callStatus(status, { askerName, typing: typingNow })}
        indicator={status.indicator}
        ownWords={draft ? captionTail(draft) : ''}
        sending={sending || completing}
        questionText={showQuestionText ? (activeQuestionText || '') : ''}
        captionsOn={captionsOn} onToggleCaptions={toggleCaptions}
        muted={voice.isMuted} onToggleMute={voice.toggleMute}
        paused={paused} onPause={onPause} onResume={onResume}
        typing={typingNow} typedValue={transcript} onTypedChange={setTranscript} onTypedSubmit={() => submitAnswer()}
        canSubmit={controls.canSubmit} submitLabel={controls.submitLabel}
        typeToggleLabel={controls.typeToggleLabel} typeToggleDisabled={controls.typeToggleDisabled} onToggleTyping={toggleVideoTyping}
        repeatLabel={controls.repeatLabel} repeatDisabled={repeatDisabled} onRepeat={handleRepeat}
        showRetryMic={controls.showRetryMic} onRetryMic={retryMic} showRetrySend={controls.showRetrySend} onRetrySend={retrySend}
        onEnd={endEarly} ending={completing}
        // Hanging up before a single answer has been given just leaves (there is no report to build from nothing): the
        // microphone is closed first, then the page does what Cancel does on the welcome screen. With words on their way (a
        // half-said answer, one being sent) it asks first, because leaving would lose them.
        nothingToReport={askedCount === 0}
        canEndWithoutConfirm={askedCount === 0 && !sending && !completing && !hasWords}
        onLeave={() => { try { if (voice.isListening) stopMic() } catch { /* closing anyway */ } onLeave?.() }}
        // "Tap to hear your interviewer": the sound starts, and the question that was said into silence is said again.
        onTapToHear={async () => { const ok = await avatar.resumeAudio(); if (ok) avatar.replayIfUnheard(session.current_question?.id) }}
        notice={voiceNotice}
        noticeActionLabel={voiceNotice ? 'Retry microphone' : ''}
        onNoticeAction={conversational ? retryMic : handleRetryMic}
      />
    )
  }

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-6">

      {/* Phase 8 · Voice error banner — surfaces WHY the mic isn't working.
          Sept 2026 Section 1 fix: now ALSO driven by micHealth (real
          PermissionState + live device-loss detection), not just
          voice.error — so a denial/loss from beginQuestioning()'s initial
          probe, or a genuine mid-interview unplug, shows this SAME
          persistent, actionable banner instead of a toast that fades with
          nothing left to show for it. */}
      {/* (In a video conversation a routine recogniser hiccup is handled quietly -- the microphone comes back by itself
          -- so the banner only appears when the microphone really cannot be used or could not be brought back.) */}
      {(voice.error || micBlocked) && !textMode && (!conversational || micStalled) && (
        <div className="rounded-2xl border border-red-500/40 bg-red-500/10 text-red-200 px-4 py-3 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold">Voice issue detected</div>
            <div className="text-xs mt-0.5 text-red-100/90">
              {conversational && micStalled
                ? 'I could not keep your microphone open. Retry the microphone, or type your answer instead.'
                : (voice.error?.userMessage || voice.error?.message || micHealthMessage || 'Unknown microphone error.')}
            </div>
            {micReconnected && (
              <div className="text-[11px] mt-1 text-emerald-300">A microphone is available again — click Retry to resume.</div>
            )}
            <div className="mt-2 flex gap-3 flex-wrap text-[11px]">
              <button onClick={conversational ? retryMic : handleRetryMic} className="underline hover:text-white">Retry mic</button>
              {!typingNow && (
                <button onClick={videoMode ? goTyping : () => setTextMode(true)} className="underline hover:text-white">Switch to typing</button>
              )}
              <Link href="/mic-test" className="underline hover:text-white">Run diagnostics</Link>
            </div>
          </div>
        </div>
      )}

      {/* Slim progress bar */}
      <div className="flex items-center gap-3 text-[10px] uppercase tracking-[0.28em] text-muted-foreground">
        <span className="text-purple-300">Q {askedCount + 1} / {total}{isFollowUp ? ' · follow-up' : ''}</span>
        <div className="flex-1 h-1 rounded-full bg-white/5 overflow-hidden">
          <div className="h-full gradient-purple transition-all" style={{ width: `${session.coverage?.percent_covered != null ? session.coverage.percent_covered : ((askedCount + (isFollowUp ? 0.5 : 0)) / total) * 100}%` }} />
        </div>
        {videoMode && <span className="tabular-nums normal-case tracking-normal text-foreground/70">{timerLabel}</span>}
        {videoMode && recordingActive && <RecIndicator />}
        {videoMode && <NetworkStatusChip online={video.online} />}
        <button
          type="button"
          onClick={voice.toggleMute}
          className="hover:text-foreground transition"
          aria-label={voice.isMuted ? 'Unmute Nova' : 'Mute Nova'}
        >
          {voice.isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* CENTRE STAGE — Nova + question + live transcript, all voice, no boxes */}
      <div className="relative min-h-[40vh] md:min-h-[44vh] flex flex-col items-center justify-center text-center px-2">
        {/* Ambient glow */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[380px] h-[380px] md:w-[520px] md:h-[520px] rounded-full opacity-30"
               style={{ background: 'radial-gradient(closest-side, rgba(168,139,250,0.35), transparent 70%)' }} />
        </div>

        {/* Phase 9 — floating self-view, a natural extension of the existing
            layout (a corner PiP tile) rather than a full video-call layout. */}
        {videoMode && (
          <div className="absolute top-0 right-0 z-20">
            <CameraPreviewTile video={video} size="sm" />
          </div>
        )}

        {/* Paused overlay — camera/mic auto-start are suppressed while true. */}
        {videoMode && paused && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            className="absolute inset-0 z-30 grid place-items-center rounded-3xl bg-background/70 backdrop-blur-sm"
          >
            <div className="text-center">
              <div className="font-display text-xl text-foreground/90">Interview paused</div>
              <p className="mt-1 text-xs text-muted-foreground">Your camera and mic are paused. Resume when ready.</p>
              <div className="mt-4"><PauseResumeButton paused onPause={onPause} onResume={onResume} /></div>
            </div>
          </motion.div>
        )}

        {/* Interviewer — the hero. Part C avatar layer: a real, connected
            Simli avatar replaces the decorative NovaAvatar circle only in
            video mode with an available character asset; every other case
            (text/voice, video without a configured avatar, or a runtime
            avatar error) renders the exact same NovaAvatar as before this
            feature existed — never a fake/placeholder avatar in its place
            (requirement 12). */}
        <div className="relative z-10">
          {internalAvatar.active ? (
            // The free in-house avatar: this session's interviewer, drawn in code, speaking with the
            // browser's own voice. If it ever fails it hands over to the plain orb below.
            <InternalInterviewerFace
              characterId={internalAvatar.characterId}
              controller={internalAvatar.controller}
              speaking={voice.isSpeaking}
              listening={voice.isListening}
              thinking={sending || completing}
              speechText={activeQuestionText}
              size="lg"
              fallback={<NovaAvatar speaking={voice.isSpeaking} size="lg" />}
            />
          ) : (
            <NovaAvatar speaking={interviewerSpeaking} size="lg" />
          )}
          {videoMode ? (
            // One calm line for the whole conversation: who is talking, whose turn it is, what happens next.
            <ConversationStatusLine status={status} followUp={isFollowUp} />
          ) : (
            <div className="mt-3 text-[10px] uppercase tracking-[0.32em] text-primary/80">
              {interviewerSpeaking ? `${askerName} is asking…` : voice.isListening ? 'Listening…' : (evaluating || completing) ? 'Noting your answer' : `${askerName} asks`}
              {isFollowUp && !interviewerSpeaking ? ' · follow-up' : ''}
            </div>
          )}
        </div>

        {/* Question text — subtle, single block */}
        <div className="relative z-10 mt-4 max-w-2xl font-display text-lg md:text-2xl leading-snug text-foreground/95">
          {activeQuestionText || '…'}
        </div>

        {/* Live transcript (voice) — flowing text, no box. In text mode this is the answer box instead; it is
            checked FIRST, so a mic that is still on can never hide it (that left the candidate with nowhere to type). */}
        <div
          className="relative z-10 mt-6 w-full max-w-2xl min-h-[3.5em] text-sm md:text-base leading-relaxed text-foreground/85"
          aria-live={typingNow ? 'off' : 'polite'}
          aria-label="Live transcript"
        >
          {typingNow ? (
            (sending || completing) ? (
              <span className="text-muted-foreground/70 italic">{busyMessage}</span>
            ) : (
              <TextModeInput value={transcript} onChange={setTranscript} onSubmit={() => submitAnswer()} />
            )
          ) : conversational ? (
            // Live captions: the words heard so far (the end of them, if the answer is long). Quiet and italic while
            // they are being sent, so the candidate can see what the interviewer is thinking about.
            <span data-testid="live-caption" className={cn((sending || completing) && 'italic text-muted-foreground')}>
              {draft ? captionTail(draft) : voice.isListening ? <span className="text-muted-foreground/60 italic">Your words appear here as you speak.</span> : null}
            </span>
          ) : voice.isListening ? (
            <span>
              {transcript && <span>{transcript} </span>}
              {voice.partial && <span className="italic text-muted-foreground">{voice.partial}</span>}
              {!transcript && !voice.partial && <span className="text-muted-foreground/70 italic">Speak now — I&apos;m listening.</span>}
            </span>
          ) : (evaluating || completing) ? (
            <span className="text-muted-foreground/70 italic">{busyMessage}</span>
          ) : transcript ? (
            <span>{transcript}</span>
          ) : canListen ? (
            <span className="text-muted-foreground/70">Tap the mic to start answering.</span>
          ) : (
            <span className="text-amber-300 text-sm">
              Voice input isn&apos;t available in this browser. <button className="underline" onClick={() => setTextMode(true)}>Use text instead</button>.
            </span>
          )}
        </div>

        {/* Waveform bars while listening */}
        {voice.isListening && !typingNow && (
          <div className="relative z-10 mt-4 flex items-end gap-1 h-8" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <span
                key={i}
                className="w-1.5 rounded-full bg-purple-400/70"
                style={{ height: `${20 + (i % 3) * 15}%`, animation: `waveform 0.9s ease-in-out ${i * 0.1}s infinite alternate` }}
              />
            ))}
            <style jsx>{`
              @keyframes waveform { from { transform: scaleY(0.3); } to { transform: scaleY(1); } }
            `}</style>
          </div>
        )}

        {/* Sept 2026 Section 1 fix — real mic-level indicator (Web Audio
            AnalyserNode, via useMicHealth/useMediaController). Independent
            of voice.isListening: this confirms the HARDWARE is picking up
            sound the moment micHealth.active is true, which is earlier and
            more concrete feedback than waiting for a transcribed word to
            appear. A positive-only confirmation, never a warning — matches
            this page's existing rule (see VoiceDiagnosticsPanel's own
            comment) that nothing here shows a persistent status banner
            unless there's a REAL problem. */}
        {micHealth?.active && !typingNow && (
          <div className="relative z-10 mt-3 flex items-center gap-1.5 text-[10px] text-muted-foreground/70" aria-hidden="true">
            <span
              className="w-1.5 h-1.5 rounded-full bg-emerald-400 transition-opacity"
              style={{ opacity: 0.35 + Math.min(Math.max(micHealth.level || 0, 0), 1) * 0.65 }}
            />
            Mic input detected
          </div>
        )}

        {conversational ? (
          // A video interview is a conversation: no Record button, no Submit button, no countdown. The only things
          // here are a way to hear the question again and, when something has really gone wrong, one calm retry.
          <div className="relative z-10 mt-5 flex flex-col items-center gap-3" data-testid="conversation-controls">
            {controls.showRetryMic && (
              <Button type="button" variant="outline" onClick={retryMic} data-testid="retry-mic" className="h-10 px-5 rounded-2xl gap-2 border-white/15">
                <Mic className="w-4 h-4" /> Try the microphone again
              </Button>
            )}
            {controls.showRetrySend && (
              <Button type="button" onClick={retrySend} data-testid="retry-send" className="h-10 px-5 rounded-2xl gap-2 bg-purple-500 hover:bg-purple-600">
                <RotateCcw className="w-4 h-4" /> Try sending again
              </Button>
            )}
            <button
              type="button"
              onClick={handleRepeat}
              disabled={repeatDisabled}
              data-testid="repeat-question"
              className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground transition disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" /> {controls.repeatLabel}
            </button>
          </div>
        ) : (
        /* THE way to move on. Always visible, in text and voice mode (and in video when the candidate types), directly
            under the question and the candidate's own words, so it can never be pushed below the fold the way the old
            bottom bar was. In voice mode it stops the mic and sends what was said; the pause timer does the same by
            itself. */
        <div className="relative z-10 mt-5 flex flex-col items-center gap-2">
          <div className="flex items-center justify-center gap-3 flex-wrap">
            {/* The microphone, next to Submit so it is never out of reach (the bar at the bottom can be off screen). */}
            {canListen && !typingNow && (
              voice.isListening ? (
                <Button type="button" variant="outline" onClick={stopMic} className="h-12 px-5 rounded-2xl gap-2 border-white/15">
                  <StopCircle className="w-4 h-4 text-red-300" /> Stop mic
                </Button>
              ) : (
                <Button
                  type="button" variant="outline" onClick={handleStartMicClick}
                  disabled={evaluating || completing || voice.isSpeaking || paused || requestingMic}
                  className="h-12 px-5 rounded-2xl gap-2 border-white/15"
                >
                  {requestingMic ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
                  {draft ? 'Add more by voice' : 'Answer by voice'}
                </Button>
              )
            )}
            <Button
              type="button"
              onClick={() => submitAnswer()}
              disabled={!controls.canSubmit}
              data-testid="submit-answer"
              className="h-12 px-7 rounded-2xl gap-2 text-base bg-purple-500 hover:bg-purple-600 purple-glow disabled:opacity-40"
            >
              {evaluating ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
              {controls.submitLabel}
            </Button>
          </div>
          {autoSubmitIn != null && controls.showAnswerCountdown && (
            <div role="status" data-testid="auto-submit-countdown" className="text-[11px] text-purple-200/90">
              Submitting in {autoSubmitIn}s. Keep talking to add more.
            </div>
          )}
          <div className="text-[11px] text-muted-foreground/80 max-w-md">{controls.hint}</div>
        </div>
        )}
      </div>

      {/* Bottom control bar: mic, replay, switch to typing, end. Submitting is the button under the question. */}
      <div className="sticky bottom-2 z-10">
        <div className="glass rounded-2xl p-3 sm:p-4 flex items-center gap-3 sm:gap-4">
          {/* Mic button — HERO. (Not in a video conversation: there the page listens by itself, so this is a plain
              indicator of whose turn it is, not a button.) */}
          {conversational ? (
            <ConversationOrb status={status} />
          ) : canListen && !typingNow ? (
            voice.isListening ? (
              <button
                type="button"
                onClick={stopMic}
                className="w-16 h-16 rounded-full bg-red-500 hover:bg-red-600 text-white grid place-items-center shadow-[0_0_50px_rgba(239,68,68,0.5)] transition"
                aria-label="Stop listening"
              >
                <StopCircle className="w-7 h-7" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartMicClick}
                disabled={evaluating || completing || voice.isSpeaking || paused || requestingMic}
                className="w-16 h-16 rounded-full bg-gradient-to-br from-purple-500 to-primary hover:brightness-110 text-white grid place-items-center shadow-[0_0_50px_rgba(168,139,250,0.5)] disabled:opacity-40 transition"
                aria-label={requestingMic ? 'Requesting microphone access' : 'Start listening'}
              >
                {requestingMic ? <Loader2 className="w-7 h-7 animate-spin" /> : <Mic className="w-7 h-7" />}
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={videoMode ? backToVoice : () => setTextMode(false)}
              disabled={videoMode && voiceUnavailable}
              className="w-16 h-16 rounded-full grid place-items-center bg-white/[0.04] border border-white/10 text-muted-foreground hover:text-foreground disabled:opacity-50"
              title={videoMode ? (voiceUnavailable ? 'Voice is not available here' : 'Back to voice') : 'Switch to voice'}
              aria-label={videoMode ? (voiceUnavailable ? 'Voice unavailable' : 'Back to voice') : (textMode ? 'Switch to voice' : 'Voice unavailable — click to retry')}
            >
              <MicOff className="w-6 h-6" />
            </button>
          )}

          {/* Status text */}
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-foreground/95 truncate">
              {videoMode ? status.label : (
               completing ? 'Wrapping up your report…' :
               evaluating ? 'Noting your answer…' :
               requestingMic ? 'Requesting microphone access…' :
               voice.isListening ? 'Recording. Press Submit when you are done, or pause and I will send it.' :
               interviewerSpeaking ? `${askerName} is speaking…` :
               canListen ? 'Tap the mic to answer.' :
               textMode ? 'Type your answer above, then press Submit.' :
               'Voice not available.')}
            </div>
            <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mt-0.5">
              {conversational
                ? (isFollowUp ? 'Follow-up' : `Question ${askedCount + 1} of ${total}`)
                : (isFollowUp ? 'Follow-up · press Submit when you are done' : `Question ${askedCount + 1} of ${total} · press Submit when you are done`)}
            </div>
          </div>

          {/* Compact actions. Submitting is the button under the question, not up here. */}
          <div className="flex items-center gap-1">
            {videoMode && <VideoControlsBar video={video} />}
            {videoMode && (
              <PauseResumeButton paused={paused} onPause={onPause} onResume={onResume} disabled={completing} />
            )}
            {/* In a video conversation "Repeat the question" is the text button under the captions instead. */}
            {!conversational && (
              <IconGhostBtn
                onClick={replayQuestion}
                disabled={repeatDisabled}
                label={controls.repeatLabel}
                title={controls.repeatLabel}
              >
                <RotateCcw className="w-4 h-4" />
              </IconGhostBtn>
            )}
            <IconGhostBtn
              onClick={videoMode ? toggleVideoTyping : () => setTextMode((v) => !v)}
              disabled={controls.typeToggleDisabled}
              label={controls.typeToggleLabel}
              title={controls.typeToggleLabel}
            >
              <Keyboard className="w-4 h-4" />
            </IconGhostBtn>
            <IconGhostBtn onClick={endEarly} disabled={completing} label="End interview" title="End interview" tone="danger">
              {completing ? <Loader2 className="w-4 h-4 animate-spin" /> : <StopCircle className="w-4 h-4" />}
            </IconGhostBtn>
          </div>
        </div>
      </div>
    </motion.div>
  )
}

// Compact icon-only ghost button for the bottom bar.
function IconGhostBtn({ children, onClick, disabled = false, label, title, tone = 'neutral' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title}
      className={cn(
        'w-10 h-10 rounded-full grid place-items-center border border-white/10 bg-white/[0.02] hover:bg-white/[0.06] transition disabled:opacity-30',
        tone === 'danger' ? 'hover:border-red-400/40 hover:text-red-300 text-muted-foreground' : 'text-muted-foreground hover:text-foreground'
      )}
    >{children}</button>
  )
}

// The small animated mark in front of a status line: whose turn it is, without a word.
function StatusMark({ indicator }) {
  // The answer is being noted: a still pen, not a spinner and not dots that ask the candidate to wait.
  if (indicator === 'noting') return <PenLine className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
  if (indicator === 'thinking') {
    return (
      <span className="inline-flex items-center gap-1" aria-hidden="true">
        {[0, 150, 300].map((d) => <span key={d} className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" style={{ animationDelay: `${d}ms` }} />)}
      </span>
    )
  }
  const tone = indicator === 'speaking' ? 'bg-primary'
    : indicator === 'listening' ? 'bg-emerald-400'
    : indicator === 'paused' ? 'bg-amber-400'
    : 'bg-muted-foreground/50'
  const pulse = indicator === 'speaking' || indicator === 'listening'
  return <span className={cn('w-2 h-2 rounded-full', tone, pulse && 'animate-pulse')} aria-hidden="true" />
}

// The one calm line of a video conversation (see conversationStatus): "Amara O. is asking…", "Your turn — I’m listening",
// "Hearing you…", "Noting your answer". It replaces every button instruction a recorder would have.
function ConversationStatusLine({ status, followUp = false }) {
  return (
    <div className="mt-3 flex flex-col items-center gap-1" role="status" aria-live="polite" data-testid="conversation-status" data-phase={status.phase}>
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.28em] text-primary/90">
        <StatusMark indicator={status.indicator} />
        <span data-testid="conversation-status-label">{status.label}</span>
        {followUp && status.phase === 'interviewer_speaking' ? <span className="text-muted-foreground">· follow-up</span> : null}
      </div>
      <div className="text-[11px] text-muted-foreground/80 max-w-md">{status.hint}</div>
    </div>
  )
}

// The round mark in the bottom bar of a video conversation. Where the other modes have a big microphone button, a
// conversation has this: it shows whose turn it is and does nothing when clicked, because there is nothing to press.
function ConversationOrb({ status }) {
  const Icon = status.indicator === 'speaking' ? Volume2 : status.indicator === 'noting' ? PenLine : status.indicator === 'thinking' ? Loader2 : status.indicator === 'paused' ? MicOff : Mic
  const live = status.indicator === 'speaking' || status.indicator === 'listening'
  return (
    <div
      role="img"
      aria-label={status.label}
      data-testid="conversation-orb"
      data-phase={status.phase}
      className={cn(
        'w-16 h-16 rounded-full grid place-items-center text-white transition-shadow select-none',
        status.indicator === 'listening' ? 'bg-gradient-to-br from-emerald-500/80 to-primary shadow-[0_0_44px_rgba(52,211,153,0.35)]'
          : status.indicator === 'speaking' ? 'bg-gradient-to-br from-purple-500 to-primary shadow-[0_0_44px_rgba(168,139,250,0.45)]'
          : 'bg-white/[0.06] border border-white/10 text-muted-foreground',
        live && 'animate-pulse',
      )}
    >
      <Icon className={cn('w-7 h-7', status.indicator === 'thinking' && 'animate-spin')} />
    </div>
  )
}

// A small "this interview is being recorded" mark for the header of a video interview. Not a button.
function RecIndicator() {
  return (
    <span data-testid="recording-indicator" title="This interview is being recorded so you can review it afterwards" className="inline-flex items-center gap-1 normal-case tracking-normal text-red-300/90">
      <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" aria-hidden="true" /> REC
    </span>
  )
}

// Text-mode answer box — only rendered when the candidate is typing. A real multi-line box (answers are
// paragraphs, not one-liners). Enter submits, Shift+Enter starts a new line, and the Submit button is the one under
// the question (see LivePhase), so there is no second, tiny submit control in here any more.
function TextModeInput({ value, onChange, onSubmit }) {
  return (
    <div className="w-full max-w-2xl mx-auto">
      <Textarea
        autoFocus
        rows={4}
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Not while an input method (Hindi, Japanese, ...) is still composing a word: Enter confirms the word.
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) { e.preventDefault(); onSubmit() }
        }}
        aria-label="Your answer"
        placeholder="Type your answer here. Enter submits, Shift+Enter starts a new line."
        className="w-full resize-none rounded-2xl border border-white/15 bg-white/[0.03] px-4 py-3 text-left text-sm md:text-base leading-relaxed text-foreground/95 placeholder:text-muted-foreground/60 focus-visible:border-primary/60"
      />
    </div>
  )
}


// -------------------------------------------------------------------------
// Final Report — enriched with 12+ dimensions + client-side speaking metrics
// -------------------------------------------------------------------------

function FinalReport({ report, restart, answers, recordingId }) {
  const client = report._client || {}
  const dimensions = report.dimensions || {}
  const practiceMinutes = report.estimated_practice_minutes || Math.max(15, (report.top_gaps?.length || 0) * 20)

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <GlassCard strong className="p-5 md:p-8">
        <div className="grid md:grid-cols-[auto_1fr] gap-6 items-center mb-6">
          <div className="mx-auto md:mx-0"><ProgressRing value={report.readiness_score || 0} label="Readiness" size={160} /></div>
          <div>
            <Badge className="bg-purple-500 text-white border-0 mb-2 uppercase text-[10px]">{report.readiness_tier}</Badge>
            <h2 className="font-display text-2xl leading-tight">Interview Readiness</h2>
            <p className="text-sm text-muted-foreground mt-1 max-w-xl">{report.verdict}</p>
            <div className="mt-3 flex items-center gap-3 flex-wrap text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
              <span className="inline-flex items-center gap-1"><Timer className="w-3 h-3" /> Practice ~{practiceMinutes} min</span>
              {client.wpm ? <span className="inline-flex items-center gap-1"><Type className="w-3 h-3" /> {client.wpm} WPM</span> : null}
              {client.filler_count != null ? <span className="inline-flex items-center gap-1"><Zap className="w-3 h-3" /> {client.filler_count} fillers</span> : null}
              {client.total_words ? <span>{client.total_words} words spoken</span> : null}
            </div>
          </div>
        </div>

        {/* Dimensions grid */}
        <div className="mb-5">
          <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Coaching dimensions</div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3">
            <DimensionCard name="Communication"       value={dimensions.communication?.score}       note={dimensions.communication?.comment} />
            <DimensionCard name="Vocabulary"          value={dimensions.vocabulary?.score}          note={dimensions.vocabulary?.comment} />
            <DimensionCard name="Response Structure"  value={dimensions.response_structure?.score}  note={dimensions.response_structure?.comment} />
            <DimensionCard name="STAR"                value={dimensions.star?.score}                note={dimensions.star?.comment} />
            <DimensionCard name="Leadership"          value={dimensions.leadership?.score}          note={dimensions.leadership?.comment} />
            <DimensionCard name="Business Impact"     value={dimensions.business_impact?.score}     note={dimensions.business_impact?.comment} />
            <DimensionCard name="Confidence"          value={dimensions.confidence?.score}          note={dimensions.confidence?.comment} />
            <DimensionCard name="Speaking Pace"       value={client.wpm} unit=" WPM" note={paceComment(client.wpm)} />
            <DimensionCard name="Filler Words"        value={client.filler_count} unit="" note={fillerComment(client.filler_count, client.total_words)} />
            <DimensionCard name="Overall Readiness"   value={report.readiness_score}                note={report.verdict} highlight />
          </div>
        </div>

        {/* Strengths / Improvements */}
        <div className="grid md:grid-cols-2 gap-3 mb-5">
          <GlassCard className="p-4">
            <div className="text-[10px] uppercase tracking-[0.22em] text-emerald-400 mb-2">Strengths</div>
            <ul className="text-sm list-disc pl-5 space-y-1">
              {(report.top_strengths || []).map((s, i) => <li key={i}>{s}</li>)}
              {!report.top_strengths?.length && <li className="text-muted-foreground text-xs list-none">No strengths captured.</li>}
            </ul>
          </GlassCard>
          <GlassCard className="p-4">
            <div className="text-[10px] uppercase tracking-[0.22em] text-amber-400 mb-2">Areas to Improve</div>
            <ul className="text-sm list-disc pl-5 space-y-1">
              {(report.top_gaps || []).map((s, i) => <li key={i}>{s}</li>)}
              {!report.top_gaps?.length && <li className="text-muted-foreground text-xs list-none">No gaps captured.</li>}
            </ul>
          </GlassCard>
        </div>

        {/* Coaching plan */}
        {report.coaching_plan?.length ? (
          <div className="mb-5">
            <div className="text-[10px] uppercase tracking-[0.22em] text-purple-400 mb-2">Coaching plan</div>
            <div className="space-y-2">
              {report.coaching_plan.map((c, i) => (
                <div key={i} className="p-3 rounded-2xl bg-background/40 border border-border/40">
                  <div className="flex items-center gap-2 mb-1">
                    <Target className="w-3.5 h-3.5 text-purple-400" />
                    <div className="text-sm font-semibold">{c.area}</div>
                  </div>
                  <div className="text-xs text-muted-foreground mb-1">{c.why}</div>
                  <div className="text-xs">→ {c.action}</div>
                  {c.resource_hint && <div className="text-[10px] text-purple-400 mt-1">Resource: {c.resource_hint}</div>}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Next session */}
        {report.next_session_recommendation && (
          <GlassCard className="p-4 mb-4">
            <div className="text-[10px] uppercase tracking-[0.22em] text-sky-400 mb-1">Recommended next session</div>
            <div className="text-sm">
              <span className="font-semibold capitalize">{report.next_session_recommendation.type}</span> · <span className="text-muted-foreground">{report.next_session_recommendation.difficulty}</span>
            </div>
            {report.next_session_recommendation.focus_areas?.length ? (
              <div className="text-xs text-muted-foreground mt-1">Focus: {report.next_session_recommendation.focus_areas.join(', ')}</div>
            ) : null}
          </GlassCard>
        )}

        {report.confidence_booster && (
          <div className="text-sm italic text-purple-300 border-l-2 border-purple-500 pl-3 mb-4">&quot;{report.confidence_booster}&quot;</div>
        )}

        {/* Sept 2026 Section 4 fix — the already-implemented, already-tested
            server-side transcription pipeline (services/interview/
            transcription.service.js) used to be reachable only by direct API
            call; nothing in the product ever triggered it. It now fires
            automatically once a video interview's recording finishes
            uploading (see hooks/useInterviewRecording.js), and this panel
            surfaces the result here rather than leaving it dormant. Renders
            nothing for text/voice-mode interviews (recordingId stays null —
            no recording ever exists for those). */}
        <RecordingTranscriptPanel recordingId={recordingId} />

        <div className="flex items-center gap-2 flex-wrap">
          <Button onClick={restart} className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-11 px-5 gap-2">
            <RotateCcw className="w-4 h-4" /> Start another interview
          </Button>
          <Link href="/interview/history">
            <Button variant="outline" className="rounded-2xl h-11 gap-2 border-white/10">
              <History className="w-4 h-4" /> Session history
            </Button>
          </Link>
        </div>

        <div className="flex justify-end mt-4 pt-3 border-t border-border/30">
          <AIFeedbackWidget feature="interview_readiness" refId={report.session_id} />
        </div>
      </GlassCard>
    </motion.div>
  )
}

// -------------------------------------------------------------------------
// Small primitives
// -------------------------------------------------------------------------

function NovaAvatar({ speaking, size = 'md' }) {
  const px = size === 'lg' ? 96 : 72
  return (
    <div className="relative" style={{ width: px, height: px }}>
      <div
        className={cn(
          'absolute inset-0 rounded-full bg-gradient-to-br from-primary via-primary to-secondary text-black grid place-items-center',
          speaking ? 'animate-pulse' : ''
        )}
      >
        <Sparkles className="w-6 h-6" />
      </div>
      {/* Waveform ring */}
      {speaking && (
        <>
          <span className="absolute inset-0 rounded-full border-2 border-primary/60 animate-ping" />
          <span className="absolute -inset-2 rounded-full border border-primary/30 animate-ping [animation-delay:150ms]" />
          <span className="absolute -inset-4 rounded-full border border-primary/20 animate-ping [animation-delay:300ms]" />
        </>
      )}
    </div>
  )
}

function VoiceStatusBadge({ voice }) {
  if (!voice.supported || (!voice.canListen && !voice.canSpeak)) {
    return (
      <Badge className="bg-yellow-500/15 text-yellow-300 border border-yellow-500/30 text-[10px] uppercase tracking-widest">
        Voice unsupported
      </Badge>
    )
  }
  return (
    <Badge className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] uppercase tracking-widest">
      Voice ready
    </Badge>
  )
}

// Sept 2026 "FINAL INTERVIEW + ADMIN ACCESS FIX" directive, Section 4 — polls
// the existing, unmodified GET /interview/recordings/:id route (returns the
// decrypted transcript once services/interview/transcription.service.js has
// finished) for the recording hooks/useInterviewRecording.js's
// uploadArtifacts() just triggered transcription on. Deliberately decoupled
// from that upload/transcribe promise chain — polling here never delays
// releasing the recording hook's camera/mic hardware (see reset()/
// releaseStream() in that file), and it keeps working even if this component
// remounts (e.g. the report screen re-renders) since it re-derives
// everything from `recordingId` alone. Renders nothing when recordingId is
// null (every text/voice-mode interview, or a video interview whose upload
// never completed) — this must never be a jarring UI element on the common
// path.
function RecordingTranscriptPanel({ recordingId }) {
  const [rec, setRec] = useState(null)
  const [attempts, setAttempts] = useState(0)
  const MAX_ATTEMPTS = 12   // ~36s at POLL_MS below — generous for a real
  const POLL_MS = 3000      // Whisper call, but bounded so a slow/failed
                             // transcription can never poll forever.

  useEffect(() => {
    if (!recordingId) return
    let cancelled = false
    let timer = null

    const poll = async () => {
      try {
        const res = await fetch(`/api/interview/recordings/${recordingId}`)
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (res.ok && data) {
          setRec(data)
          if (['TRANSCRIBED', 'PARTIAL', 'FAILED', 'DELETED'].includes(data.status)) return // terminal — stop polling
        }
      } catch {
        // Network hiccup — same best-effort spirit as the rest of this
        // feature; just try again on the next tick.
      }
      if (!cancelled) {
        setAttempts((a) => {
          const next = a + 1
          if (next < MAX_ATTEMPTS) timer = setTimeout(poll, POLL_MS)
          return next
        })
      }
    }
    poll()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [recordingId])

  if (!recordingId) return null

  return (
    <GlassCard className="p-4 mb-4">
      <div className="flex items-center gap-2 mb-2">
        <Video className="w-3.5 h-3.5 text-purple-400" />
        <div className="text-[10px] uppercase tracking-[0.22em] text-purple-400">Recorded interview</div>
      </div>
      {rec?.transcript ? (
        <div className="text-sm text-muted-foreground leading-relaxed max-h-56 overflow-y-auto whitespace-pre-wrap">
          {rec.transcript}
        </div>
      ) : rec?.status === 'FAILED' ? (
        <p className="text-[12px] text-muted-foreground">We couldn&apos;t generate a transcript for this recording. Your video was still saved.</p>
      ) : attempts >= MAX_ATTEMPTS ? (
        <p className="text-[12px] text-muted-foreground">Your transcript is taking longer than usual — it will still finish processing; check back later.</p>
      ) : (
        <p className="text-[12px] text-muted-foreground inline-flex items-center gap-1.5">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Transcribing your recorded interview…
        </p>
      )}
    </GlassCard>
  )
}

function BriefStat({ label, value }) {
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
      <div className="text-[9px] sm:text-[10px] uppercase tracking-[0.22em] text-muted-foreground leading-tight">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-foreground/95 leading-tight break-words">{value}</div>
    </div>
  )
}

function DimensionCard({ name, value, unit = '%', note, highlight = false }) {
  const display = value == null ? '—' : `${value}${unit}`
  return (
    <div className={cn(
      'rounded-2xl border p-3',
      highlight ? 'border-purple-500/40 bg-purple-500/10' : 'border-white/[0.06] bg-white/[0.02]'
    )}>
      <div className="text-[9px] sm:text-[10px] uppercase tracking-[0.22em] text-muted-foreground leading-tight">{name}</div>
      <div className={cn(
        'mt-1 font-display text-xl tabular-nums',
        highlight ? 'text-purple-300' : 'text-foreground/95'
      )}>{display}</div>
      {note && <div className="mt-1 text-[11px] text-muted-foreground/85 leading-snug line-clamp-3">{note}</div>}
    </div>
  )
}

function capitalize(s) { return typeof s === 'string' && s.length ? s[0].toUpperCase() + s.slice(1) : s || '' }

function paceComment(wpm) {
  if (!wpm) return 'No spoken data captured (text mode).'
  if (wpm < 100) return 'A little slow — try picking up the pace to feel confident.'
  if (wpm > 175) return 'Fast — try breathing between ideas so listeners can follow.'
  return 'Ideal pace for interviews (110-160 WPM).'
}

function fillerComment(count, totalWords) {
  if (count == null) return ''
  const rate = totalWords ? Math.round((count / totalWords) * 100) : 0
  if (count === 0) return 'Clean speech, no fillers detected.'
  if (rate < 2)  return 'Low filler rate — clear delivery.'
  if (rate < 5)  return 'Moderate fillers — practise pausing instead.'
  return 'High filler rate — pause silently instead of using "um" / "like".'
}
