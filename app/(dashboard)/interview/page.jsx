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
  Timer, Type, Zap, Video,
} from 'lucide-react'
import { toast } from 'sonner'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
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
import { InterviewerAvatarStage } from '@/packages/ui/interview/InterviewerAvatarStage'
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
  composeDraft, createSilenceSubmitter, answerControls, interpretTurn, shouldResyncAfterError,
} from '@/lib/interview/answer-flow'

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
  { key: 'video', label: 'Video', icon: Video, desc: 'Voice interview plus a live camera self-view (recorded for review).' },
]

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
  const avatar = useInterviewAvatar({ sessionId: session?.id, avatarMeta: session?.avatar })
  // The FREE in-house avatar (nine animated portraits the browser draws itself, speaking with the
  // browser's own voice -- no vendor, no cost). Active only for a video interview whose session says
  // provider 'internal' (the default). It does not touch the Simli path above, which stays inert for it.
  const internalAvatar = useInternalAvatar({ avatarMeta: session?.avatar, enabled: videoMode })
  const avatarErrorToastedRef = useRef(false)
  useEffect(() => {
    if (avatar.status === 'error' && !avatarErrorToastedRef.current) {
      avatarErrorToastedRef.current = true
      toast.error('The live interviewer avatar could not connect. Continuing with the standard voice interview.')
    }
    if (avatar.status !== 'error') avatarErrorToastedRef.current = false
  }, [avatar.status])

  // ---- Setup Phase ---------------------------------------------------------
  const start = async () => {
    setStarting(true)
    try {
      const r = await fetch('/api/interview/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, targetRole, targetCompany, difficulty, questionCount: Number(questionCount) || 5, mode: videoMode ? 'video' : (textMode ? 'text' : 'audio') }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setSession(d)
      setAnswers({})
      setTranscript('')
      setPhase('welcome')
    } catch (e) { toast.error(e.message) } finally { setStarting(false) }
  }

  // ---- Welcome Phase -------------------------------------------------------
  useEffect(() => {
    if (phase !== 'welcome' || !session || textMode) return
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
  }, [phase, session, textMode, voice.canSpeak, voice.isMuted])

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
  const avatarSpokenForQidRef = useRef(null)
  useEffect(() => {
    if (phase !== 'live' || !activeQid || !videoMode || !avatar.available || voice.isMuted) return
    if (avatar.status !== 'ready' && avatar.status !== 'speaking') return
    if (avatarSpokenForQidRef.current === activeQid) return
    avatarSpokenForQidRef.current = activeQid
    avatar.speakActiveQuestion()
  }, [phase, activeQid, videoMode, avatar.available, avatar.status, avatar.speakActiveQuestion, voice.isMuted])

  // Mic control. The browser provider passes CUMULATIVE final buffer each
  // time — so we OVERWRITE transcript with `f`, never append. Interim results
  // live in `voice.partial` and are rendered separately.
  // Phase 8 (Bug A + E fix): Always pass onError so failures are visible;
  // never skip the getUserMedia gate (the mic-button click IS a user gesture).
  const startMic = useCallback(() => {
    try { voice.cancelSpeak() } catch {}
    // Sept 2026 fix: voice.cancelSpeak() only ever stopped browser TTS.
    // When the avatar pipeline is the one actually speaking, clicking the
    // mic to start an answer left the avatar's voice playing underneath the
    // candidate's own recording — a real interruption/double-audio gap.
    // Harmless no-op when the avatar isn't connected or isn't speaking.
    try { avatar.interrupt() } catch {}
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
    voice.startListen({
      continuous: true,
      skipPermissionCheck: micConfirmed,
      onPartial: (_p) => { /* voice.partial handles the UI */ },
      onFinal:   (f) => { if (listenToken === listenTokenRef.current) setTranscript(f || '') },
      onError:   (err) => {
        // The hook already sets voice.error — but toast the human message
        // so the user knows why nothing happened.
        const msg = err?.userMessage || err?.message || 'Could not start the microphone.'
        toast.error(msg)
        // Fall back to text mode automatically for terminal errors.
        if (err?.code === 'unsupported' || err?.code === 'audio-capture' || err?.code === 'NotFoundError') {
          setTextMode(true)
        }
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
      if (avatar.status === 'ready' || avatar.status === 'speaking') avatar.speakActiveQuestion()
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
  const submitAnswer = async (override) => {
    // Reentrancy guard — the auto-submit-on-silence timer and the Enter key
    // in TextModeInput could previously race and fire a double submit
    // against the same question. The server is now the sole authority on
    // question sequencing, so a double submit here would desync the client
    // from session.current_question.
    if (evaluating || completing) return
    // The words still being recognised count too: submitting only the finalised part dropped the last sentence.
    const ans = (typeof override === 'string' ? override : composeDraft(transcript, voice.partial)).trim()
    if (!ans) { toast.error('Please answer before submitting.'); return }
    if (voice.isListening) stopMic()
    // Anything the stopped recogniser delivers from here on belongs to THIS answer, not the next question's box.
    listenTokenRef.current += 1
    const elapsedMs = durationRef.current.elapsed + (durationRef.current.start ? Date.now() - durationRef.current.start : 0)
    const pace = computePaceWPM(ans, Math.max(elapsedMs, 3000))
    const fillers = countFillers(ans)
    const questionId = currentQuestion.id
    const wasFollowUp = isFollowUp

    setEvaluating(true)
    try {
      const r = await fetch(`/api/interview/${session.id}/evaluate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId, answer: ans }),
      })
      const d = await r.json()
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
        setSession((s) => s ? { ...s, coverage: d.coverage ?? s.coverage, turn_state: d.turn_state ?? s.turn_state } : s)
        await complete()
      } else {
        let outcome = 'none'
        try { outcome = await resyncSession() } catch { /* fall through to completing with what we have */ }
        if (outcome === 'none') await complete()
      }
    } catch (e) {
      if (e?.stale) {
        // The server has moved on from the question we sent (a double submit, a second tab, a lost reply). Re-read
        // where it is and keep what the candidate said, so they only have to press Submit once more.
        try {
          const outcome = await resyncSession()
          toast.message(outcome === 'next' ? 'I reloaded your interview to the current question. Your answer is still here, press Submit again.' : 'That interview has no more questions.')
          if (outcome === 'none') await complete()
        } catch (e2) { toast.error(e2.message, { action: { label: 'Retry', onClick: () => submitAnswer() } }) }
      } else {
        // Answer preservation — the transcript is deliberately left untouched
        // on failure (only cleared on success above) so nothing typed/spoken
        // is lost, and a real retry (not just a re-render) is one click away.
        toast.error(e.message, { action: { label: 'Retry', onClick: () => submitAnswer() } })
      }
    } finally { setEvaluating(false) }
  }

  const complete = async () => {
    setCompleting(true)
    try {
      const r = await fetch(`/api/interview/${session.id}/complete`, { method: 'POST' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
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
      if (voice.canSpeak && !voice.isMuted) {
        voice.speak(`That is a wrap. Your interview readiness is ${d.readiness_score} percent. Let us review together.`).catch(() => {})
      }
    } catch (e) { toast.error(e.message) } finally { setCompleting(false) }
  }

  const endEarly = async () => {
    if (voice.isListening) stopMic()
    if (Object.keys(answers).length === 0) {
      toast.error('Answer at least one question before ending.')
      return
    }
    await complete()
  }

  const restart = () => {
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
              paused={paused} onPause={pauseInterview} onResume={resumeInterview}
              showTranscript={showTranscript} setShowTranscript={setShowTranscript}
              editingTranscript={editingTranscript} setEditingTranscript={setEditingTranscript}
              startMic={startMic}
              stopMic={stopMic}
              replayQuestion={replayQuestion}
              submitAnswer={submitAnswer}
              evaluating={evaluating}
              endEarly={endEarly}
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
  start, starting, voice, textMode, setTextMode,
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
                You&apos;ll be asked to allow camera + microphone access on the next screen. Your video will be recorded so you can review your interview performance afterward.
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
  videoMode, video, showCountdown, onEnableVideo, onUseAudioInstead, onCountdownDone,
}) {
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
            <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">{nova.name} · Interview brief</div>
            <h2 className="mt-1 font-display text-2xl md:text-3xl leading-snug text-foreground/95">
              Ready when you are.
            </h2>
            <p className="mt-2 text-sm text-muted-foreground max-w-2xl leading-relaxed">
              I&apos;ll speak each question aloud. You answer with your voice — your transcript builds live on screen. If a response is thin, I&apos;ll ask a follow-up before we move on.
            </p>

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
                  {voice.isMuted ? 'Unmute Nova' : 'Mute Nova'}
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
  videoMode, video, avatar, internalAvatar, paused, onPause, onResume,
  showTranscript, setShowTranscript, editingTranscript, setEditingTranscript,
  startMic, stopMic, replayQuestion,
  submitAnswer, evaluating, endEarly, completing,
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
  const interviewerSpeaking = avatarActive ? avatar.speaking : voice.isSpeaking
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
  const canListen = voice.canListen && !textMode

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
  const controls = answerControls({ textMode, listening: voice.isListening, evaluating, completing, paused, draft })
  const busyMessage = completing ? 'Wrapping up your interview report…' : 'Reading your answer and preparing the next question…'

  // Pause-based auto-submit. This used to be a timer inside an effect that listed `submitAnswer` as a dependency;
  // that function is new on every render and the live mic meter re-renders this page about ten times a second, so
  // the timer was cancelled again and again and practically never fired — and voice mode had no Submit button to
  // fall back on. The timer now lives in createSilenceSubmitter() (outside React's render cycle); renders can no
  // longer cancel it, and `latest` always points at the newest submit/stop functions for when it does fire.
  const [autoSubmitIn, setAutoSubmitIn] = useState(null)
  const latest = useRef({ submitAnswer, stopMic })
  useEffect(() => { latest.current = { submitAnswer, stopMic } })
  const silenceRef = useRef(null)
  if (!silenceRef.current) {
    silenceRef.current = createSilenceSubmitter({
      onCountdown: setAutoSubmitIn,
      onFire: (text) => {
        latest.current.stopMic()
        // A beat for the recogniser to hand over its last words; the text the timer was watching is what is sent.
        setTimeout(() => latest.current.submitAnswer(text), 150)
      },
    })
  }
  // A new question, or a submit that failed and left the answer in place: allow auto-submit again. Declared BEFORE
  // the effect below so that, in the same commit, reset happens first and the next touch can re-arm.
  useEffect(() => { silenceRef.current.reset() }, [activeQuestionText, evaluating])
  useEffect(() => {
    const s = silenceRef.current
    if (textMode || !voice.isListening || paused || evaluating || completing) { s.cancel(); return }
    s.touch(draft)
  }, [draft, voice.isListening, textMode, paused, evaluating, completing])
  useEffect(() => () => silenceRef.current?.cancel(), [])

  // Ctrl/Cmd+Enter submits in every mode (plain Enter already submits from the text box).
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && controls.canSubmit) { e.preventDefault(); latest.current.submitAnswer() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [controls.canSubmit])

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
    if (textMode) return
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
  }, [voice.isSpeaking, voice.isMuted, voice.isListening, voice.canSpeak, canListen, textMode, paused, activeQuestionText, startMic, evaluating, completing, interviewerSpeaking])

  // Record that the interviewer (Nova's browser TTS, or the real avatar)
  // started speaking for this question.
  useEffect(() => {
    if (interviewerSpeaking) wasSpeakingRef.current = true
  }, [interviewerSpeaking])

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-6">

      {/* Phase 8 · Voice error banner — surfaces WHY the mic isn't working.
          Sept 2026 Section 1 fix: now ALSO driven by micHealth (real
          PermissionState + live device-loss detection), not just
          voice.error — so a denial/loss from beginQuestioning()'s initial
          probe, or a genuine mid-interview unplug, shows this SAME
          persistent, actionable banner instead of a toast that fades with
          nothing left to show for it. */}
      {(voice.error || micBlocked) && !textMode && (
        <div className="rounded-2xl border border-red-500/40 bg-red-500/10 text-red-200 px-4 py-3 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold">Voice issue detected</div>
            <div className="text-xs mt-0.5 text-red-100/90">
              {voice.error?.userMessage || voice.error?.message || micHealthMessage || 'Unknown microphone error.'}
            </div>
            {micReconnected && (
              <div className="text-[11px] mt-1 text-emerald-300">A microphone is available again — click Retry to resume.</div>
            )}
            <div className="mt-2 flex gap-3 flex-wrap text-[11px]">
              <button onClick={handleRetryMic} className="underline hover:text-white">Retry mic</button>
              <button onClick={() => setTextMode(true)} className="underline hover:text-white">Switch to typing</button>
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
          {avatarActive ? (
            <InterviewerAvatarStage avatar={avatar} size="lg" />
          ) : internalAvatar.active ? (
            // The free in-house avatar: this session's interviewer, drawn in code, speaking with the
            // browser's own voice. If it ever fails it hands over to the plain orb below.
            <InternalInterviewerFace
              characterId={internalAvatar.characterId}
              controller={internalAvatar.controller}
              speaking={voice.isSpeaking}
              listening={voice.isListening}
              thinking={evaluating || completing}
              speechText={activeQuestionText}
              size="lg"
              fallback={<NovaAvatar speaking={voice.isSpeaking} size="lg" />}
            />
          ) : (
            <NovaAvatar speaking={interviewerSpeaking} size="lg" />
          )}
          <div className="mt-3 text-[10px] uppercase tracking-[0.32em] text-primary/80">
            {interviewerSpeaking ? `${askerName} is asking…` : voice.isListening ? 'Listening…' : (evaluating || completing) ? 'Thinking…' : `${askerName} asks`}
            {isFollowUp && !interviewerSpeaking ? ' · follow-up' : ''}
          </div>
        </div>

        {/* Question text — subtle, single block */}
        <div className="relative z-10 mt-4 max-w-2xl font-display text-lg md:text-2xl leading-snug text-foreground/95">
          {activeQuestionText || '…'}
        </div>

        {/* Live transcript (voice) — flowing text, no box. In text mode this is the answer box instead; it is
            checked FIRST, so a mic that is still on can never hide it (that left the candidate with nowhere to type). */}
        <div
          className="relative z-10 mt-6 w-full max-w-2xl min-h-[3.5em] text-sm md:text-base leading-relaxed text-foreground/85"
          aria-live={textMode ? 'off' : 'polite'}
          aria-label="Live transcript"
        >
          {textMode ? (
            (evaluating || completing) ? (
              <span className="text-muted-foreground/70 italic">{busyMessage}</span>
            ) : (
              <TextModeInput value={transcript} onChange={setTranscript} onSubmit={() => submitAnswer()} />
            )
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
        {voice.isListening && !textMode && (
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
        {micHealth?.active && !textMode && (
          <div className="relative z-10 mt-3 flex items-center gap-1.5 text-[10px] text-muted-foreground/70" aria-hidden="true">
            <span
              className="w-1.5 h-1.5 rounded-full bg-emerald-400 transition-opacity"
              style={{ opacity: 0.35 + Math.min(Math.max(micHealth.level || 0, 0), 1) * 0.65 }}
            />
            Mic input detected
          </div>
        )}

        {/* THE way to move on. Always visible, in every mode (text, voice and video), directly under the question and
            the candidate's own words, so it can never be pushed below the fold the way the old bottom bar was. In
            voice mode it stops the mic and sends what was said; the pause timer does the same by itself. */}
        <div className="relative z-10 mt-5 flex flex-col items-center gap-2">
          <div className="flex items-center justify-center gap-3 flex-wrap">
            {/* The microphone, next to Submit so it is never out of reach (the bar at the bottom can be off screen). */}
            {canListen && !textMode && (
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
          {autoSubmitIn != null && !textMode && (
            <div role="status" data-testid="auto-submit-countdown" className="text-[11px] text-purple-200/90">
              Submitting in {autoSubmitIn}s. Keep talking to add more.
            </div>
          )}
          <div className="text-[11px] text-muted-foreground/80 max-w-md">{controls.hint}</div>
        </div>
      </div>

      {/* Bottom control bar: mic, replay, switch to typing, end. Submitting is the button under the question. */}
      <div className="sticky bottom-2 z-10">
        <div className="glass rounded-2xl p-3 sm:p-4 flex items-center gap-3 sm:gap-4">
          {/* Mic button — HERO */}
          {canListen && !textMode ? (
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
              onClick={() => setTextMode(false)}
              className="w-16 h-16 rounded-full grid place-items-center bg-white/[0.04] border border-white/10 text-muted-foreground hover:text-foreground"
              title="Switch to voice"
              aria-label={textMode ? 'Switch to voice' : 'Voice unavailable — click to retry'}
            >
              <MicOff className="w-6 h-6" />
            </button>
          )}

          {/* Status text */}
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-medium text-foreground/95 truncate">
              {completing ? 'Wrapping up your report…' :
               evaluating ? `${nova.name} is reading your answer…` :
               requestingMic ? 'Requesting microphone access…' :
               voice.isListening ? 'Recording. Press Submit when you are done, or pause and I will send it.' :
               interviewerSpeaking ? `${askerName} is speaking…` :
               canListen ? 'Tap the mic to answer.' :
               textMode ? 'Type your answer above, then press Submit.' :
               'Voice not available.'}
            </div>
            <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mt-0.5">
              {isFollowUp ? 'Follow-up · press Submit when you are done' : `Question ${askedCount + 1} of ${total} · press Submit when you are done`}
            </div>
          </div>

          {/* Compact actions. Submitting is the button under the question, not up here. */}
          <div className="flex items-center gap-1">
            {videoMode && <VideoControlsBar video={video} />}
            {videoMode && (
              <PauseResumeButton paused={paused} onPause={onPause} onResume={onResume} disabled={completing} />
            )}
            <IconGhostBtn
              onClick={replayQuestion}
              disabled={avatarActive ? (avatar.status !== 'ready' && avatar.status !== 'speaking') : (!voice.canSpeak || voice.isMuted || voice.isSpeaking)}
              label="Replay question"
              title="Replay question"
            >
              <RotateCcw className="w-4 h-4" />
            </IconGhostBtn>
            <IconGhostBtn onClick={() => setTextMode((v) => !v)} label={textMode ? 'Voice mode' : 'Type instead'} title={textMode ? 'Voice mode' : 'Type instead'}>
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
