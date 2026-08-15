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

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Sparkles, Loader2, Mic, MicOff, StopCircle, RotateCcw,
  MessageSquare, Brain, Users, Lightbulb, ArrowRight, Target,
  History, Volume2, VolumeX, PenSquare, Keyboard, CheckCircle2, AlertTriangle,
  Timer, Type, Zap,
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
import { nova } from '@/packages/config/nova.js'

const TYPES = [
  { key: 'behavioral', label: 'Behavioral', icon: Users,        desc: 'STAR-format past-experience stories',   color: 'text-purple-400' },
  { key: 'technical',  label: 'Technical',  icon: Brain,        desc: 'Role-specific hands-on problems',        color: 'text-sky-400' },
  { key: 'hr',         label: 'HR',         icon: MessageSquare,desc: 'Culture, motivation, comp discussion',   color: 'text-emerald-400' },
  { key: 'scenario',   label: 'Scenario',   icon: Lightbulb,    desc: 'Hypothetical situation-based problems',  color: 'text-amber-400' },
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

  // Phases: setup → welcome → live → completed
  const [phase, setPhase] = useState('setup')

  // Setup fields
  const [type, setType] = useState('behavioral')
  const [targetRole, setTargetRole] = useState('')
  const [targetCompany, setTargetCompany] = useState('')
  const [difficulty, setDifficulty] = useState('medium')
  const [questionCount, setQuestionCount] = useState(5)
  const [textMode, setTextMode] = useState(false)

  // Session state
  const [starting, setStarting] = useState(false)
  const [session, setSession] = useState(null)
  const [currentIdx, setCurrentIdx] = useState(0) // primary-question index
  const [followUp, setFollowUp] = useState(null)  // string | null — active follow-up question
  const [askedFollowUpFor, setAskedFollowUpFor] = useState({}) // qid -> true
  const [answers, setAnswers] = useState({})      // { qid_or_followupKey: { answer, evaluation, transcript_meta } }
  const [transcript, setTranscript] = useState('')
  const [evaluating, setEvaluating] = useState(false)
  const [completing, setCompleting] = useState(false)
  const [finalReport, setFinalReport] = useState(null)
  const [editingTranscript, setEditingTranscript] = useState(false)
  const [showTranscript, setShowTranscript] = useState(true)
  const [novaSpokenForQid, setNovaSpokenForQid] = useState(null)

  const durationRef = useRef({ start: null, elapsed: 0 })

  // ---- Setup Phase ---------------------------------------------------------
  const start = async () => {
    setStarting(true)
    try {
      const r = await fetch('/api/interview/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, targetRole, targetCompany, difficulty, questionCount: Number(questionCount) || 5 }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setSession(d)
      setCurrentIdx(0)
      setFollowUp(null)
      setAnswers({})
      setAskedFollowUpFor({})
      setTranscript('')
      setPhase('welcome')
    } catch (e) { toast.error(e.message) } finally { setStarting(false) }
  }

  // ---- Welcome Phase -------------------------------------------------------
  useEffect(() => {
    if (phase !== 'welcome' || !session || textMode) return
    // Nova reads the welcome + interview brief once.
    const durationEst = (session.questions?.length || 5) * 3
    const brief = `Hello, I'm ${nova.name}, your interview coach. ` +
      `This is a ${session.type} interview` +
      (session.target_role ? ` for a ${session.target_role} role` : '') +
      (session.target_company ? ` at ${session.target_company}` : '') +
      `. Difficulty is ${session.difficulty || 'medium'}. ` +
      `We will cover ${session.questions?.length || 5} questions and it should take about ${durationEst} minutes. ` +
      `When you are ready, tap "I'm ready" and we will begin.`
    if (voice.canSpeak && !voice.isMuted) voice.speak(brief).catch(() => {})
    return () => { try { voice.cancelSpeak() } catch {} }
  }, [phase, session, textMode, voice.canSpeak, voice.isMuted])

  const beginQuestioning = () => {
    setPhase('live')
    setTranscript('')
    durationRef.current = { start: null, elapsed: 0 }
  }

  // ---- Live Phase — question orchestration ---------------------------------
  const currentPrimary = session?.questions?.[currentIdx]
  const activeQuestionText = followUp || currentPrimary?.question
  const activeQid = followUp ? `${currentPrimary?.id}::followup` : currentPrimary?.id

  // Speak the active question once per qid change.
  useEffect(() => {
    if (phase !== 'live' || !activeQuestionText || textMode) return
    if (novaSpokenForQid === activeQid) return
    setNovaSpokenForQid(activeQid)
    setTranscript('')
    durationRef.current = { start: null, elapsed: 0 }
    if (voice.canSpeak && !voice.isMuted) {
      voice.speak(activeQuestionText).catch(() => {})
    }
    return () => { try { voice.cancelSpeak() } catch {} }
  }, [phase, activeQid, activeQuestionText, textMode])

  // Mic control
  const startMic = () => {
    try { voice.cancelSpeak() } catch {}
    durationRef.current.start = Date.now()
    voice.startListen({
      continuous: true,
      onPartial: (p) => setTranscript(p),
      onFinal: (f) => setTranscript((cur) => (cur ? (cur + ' ' + f).trim() : f)),
    })
  }
  const stopMic = () => {
    voice.stopListen()
    if (durationRef.current.start) {
      durationRef.current.elapsed += Date.now() - durationRef.current.start
      durationRef.current.start = null
    }
  }

  const replayQuestion = () => {
    if (!activeQuestionText || !voice.canSpeak) return
    voice.cancelSpeak()
    voice.speak(activeQuestionText).catch(() => {})
  }

  // Submit the current transcript as an answer → evaluate → decide next step.
  const submitAnswer = async () => {
    const ans = (transcript || '').trim()
    if (!ans) { toast.error('Please answer before submitting.'); return }
    if (voice.isListening) stopMic()
    const elapsedMs = durationRef.current.elapsed + (durationRef.current.start ? Date.now() - durationRef.current.start : 0)
    const pace = computePaceWPM(ans, Math.max(elapsedMs, 3000))
    const fillers = countFillers(ans)

    setEvaluating(true)
    try {
      const r = await fetch(`/api/interview/${session.id}/evaluate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: currentPrimary.id, answer: ans }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Evaluation failed')
      setAnswers((a) => ({
        ...a,
        [activeQid]: {
          answer: ans,
          evaluation: d,
          transcript_meta: { wpm: pace, filler_count: fillers.count, filler_breakdown: fillers.breakdown, duration_ms: elapsedMs },
          is_followup: !!followUp,
        },
      }))
      // Follow-up logic — only on the primary question, only once.
      const weak = d.verdict === 'weak' || d.verdict === 'needs_improvement'
      const hasFollowUp = !!(d.follow_up_question && d.follow_up_question.trim())
      const alreadyAsked = !!askedFollowUpFor[currentPrimary.id]
      if (!followUp && weak && hasFollowUp && !alreadyAsked) {
        setAskedFollowUpFor((m) => ({ ...m, [currentPrimary.id]: true }))
        setFollowUp(d.follow_up_question.trim())
        return
      }
      // Move to next primary question (or complete)
      setFollowUp(null)
      if (currentIdx + 1 < session.questions.length) {
        setCurrentIdx((i) => i + 1)
      } else {
        await complete()
      }
    } catch (e) { toast.error(e.message) } finally { setEvaluating(false) }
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
    setPhase('setup'); setSession(null); setAnswers({}); setFinalReport(null); setCurrentIdx(0); setFollowUp(null); setTranscript(''); setAskedFollowUpFor({}); setNovaSpokenForQid(null); setTextMode(false)
  }

  return (
    <Room tone="interview">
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
            />
          )}

          {phase === 'welcome' && session && (
            <WelcomePhase
              key="welcome"
              session={session}
              voice={voice}
              textMode={textMode} setTextMode={setTextMode}
              onReady={beginQuestioning}
              onCancel={restart}
            />
          )}

          {phase === 'live' && session && currentPrimary && (
            <LivePhase
              key="live"
              session={session}
              currentIdx={currentIdx}
              followUp={followUp}
              activeQuestionText={activeQuestionText}
              transcript={transcript}
              setTranscript={setTranscript}
              voice={voice}
              textMode={textMode} setTextMode={setTextMode}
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
            <FinalReport key="done" report={finalReport} restart={restart} answers={answers} />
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
}) {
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
            {starting ? <><Loader2 className="w-4 h-4 animate-spin" /> Preparing questions…</> : <><Mic className="w-4 h-4" /> Start voice interview</>}
          </Button>
          <button
            type="button"
            onClick={() => setTextMode((v) => !v)}
            className="text-[12px] uppercase tracking-widest text-muted-foreground hover:text-foreground transition inline-flex items-center gap-1.5"
          >
            <Keyboard className="w-3.5 h-3.5" />
            {textMode ? 'Voice mode' : 'Use text instead'}
          </button>
          {!voice.supported && (
            <span className="text-[11px] text-yellow-300 inline-flex items-center gap-1.5">
              <AlertTriangle className="w-3 h-3" /> Voice not detected in this browser — text mode will be used.
            </span>
          )}
        </div>
      </GlassCard>
    </motion.div>
  )
}

function WelcomePhase({ session, voice, textMode, setTextMode, onReady, onCancel }) {
  const durationEst = (session.questions?.length || 5) * 3
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
      <GlassCard strong className="p-5 md:p-8 relative overflow-hidden">
        <div className="absolute -top-24 -right-24 w-64 h-64 rounded-full opacity-40"
             style={{ background: 'radial-gradient(closest-side, rgba(168,139,250,0.35), transparent 70%)' }} />
        <div className="relative flex flex-col md:flex-row items-start gap-6">
          {/* Nova avatar with waveform */}
          <div className="relative flex-shrink-0 mx-auto md:mx-0">
            <NovaAvatar speaking={voice.isSpeaking} size="lg" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">{nova.name} · Interview brief</div>
            <h2 className="mt-1 font-display text-2xl md:text-3xl leading-snug text-foreground/95">
              Ready when you are.
            </h2>
            <p className="mt-2 text-sm text-muted-foreground max-w-2xl leading-relaxed">
              I'll speak each question aloud. You answer with your voice — your transcript builds live on screen. If a response is thin, I'll ask a follow-up before we move on.
            </p>

            <div className="mt-5 grid grid-cols-2 md:grid-cols-3 gap-2 sm:gap-3">
              <BriefStat label="Interview type" value={capitalize(session.type)} />
              <BriefStat label="Difficulty"    value={capitalize(session.difficulty || 'medium')} />
              <BriefStat label="Questions"     value={String(session.questions?.length || 5)} />
              {session.target_role    && <BriefStat label="Target role" value={session.target_role} />}
              {session.target_company && <BriefStat label="Company"     value={session.target_company} />}
              <BriefStat label="Duration"      value={`~${durationEst} min`} />
            </div>

            <div className="mt-6 flex items-center gap-2 flex-wrap">
              <Button onClick={onReady} className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-11 px-6 gap-2 purple-glow">
                <Mic className="w-4 h-4" /> I'm ready — begin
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
          </div>
        </div>
      </GlassCard>
    </motion.div>
  )
}

function LivePhase({
  session, currentIdx, followUp, activeQuestionText,
  transcript, setTranscript, voice, textMode, setTextMode,
  showTranscript, setShowTranscript, editingTranscript, setEditingTranscript,
  startMic, stopMic, replayQuestion,
  submitAnswer, evaluating, endEarly, completing,
}) {
  const total = session.questions.length
  const canSpeakBack = voice.canSpeak
  const canListen    = voice.canListen && !textMode

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
      {/* Progress bar */}
      <GlassCard className="p-3 sm:p-4 flex items-center gap-3">
        <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30 text-[10px] sm:text-[11px]">
          Q {currentIdx + 1} of {total}{followUp ? ' · follow-up' : ''}
        </Badge>
        <div className="flex-1 h-1.5 rounded-full bg-white/5 overflow-hidden">
          <div className="h-full gradient-purple" style={{ width: `${((currentIdx + (followUp ? 0.5 : 0)) / total) * 100}%` }} />
        </div>
        <button
          type="button"
          onClick={voice.toggleMute}
          className="text-muted-foreground hover:text-foreground transition"
          aria-label={voice.isMuted ? 'Unmute Nova' : 'Mute Nova'}
        >
          {voice.isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </GlassCard>

      {/* Nova + question */}
      <GlassCard strong className="p-5 md:p-8 relative overflow-hidden">
        <div className="absolute -top-24 -right-24 w-64 h-64 rounded-full opacity-40"
             style={{ background: 'radial-gradient(closest-side, rgba(168,139,250,0.35), transparent 70%)' }} />
        <div className="relative flex flex-col md:flex-row items-start gap-6">
          <div className="relative flex-shrink-0 mx-auto md:mx-0">
            <NovaAvatar speaking={voice.isSpeaking} size="md" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80 flex items-center gap-2 flex-wrap">
              <span>{nova.name} asks</span>
              {followUp && <span className="text-amber-300">follow-up</span>}
            </div>
            <div className="mt-1 font-display text-xl md:text-2xl leading-snug text-foreground/95">
              {activeQuestionText || '…'}
            </div>
            <div className="mt-3 flex items-center gap-2 flex-wrap">
              <button
                onClick={replayQuestion}
                disabled={!canSpeakBack || voice.isMuted || voice.isSpeaking}
                className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground disabled:opacity-30 transition"
              >
                <RotateCcw className="w-3 h-3" /> Replay question
              </button>
              <button
                onClick={() => setShowTranscript((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition"
              >
                <Type className="w-3 h-3" /> {showTranscript ? 'Hide' : 'Show'} transcript
              </button>
              <button
                onClick={() => setTextMode((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition"
              >
                <Keyboard className="w-3 h-3" /> {textMode ? 'Voice mode' : 'Use text instead'}
              </button>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Live transcript / typing surface */}
      {showTranscript && (
        <GlassCard className="p-4 sm:p-5">
          <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
            <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground inline-flex items-center gap-1.5">
              {voice.isListening ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> Listening…
                </>
              ) : (
                <>
                  <Mic className="w-3 h-3" /> Your answer
                </>
              )}
            </div>
            {!editingTranscript ? (
              <button
                onClick={() => setEditingTranscript(true)}
                className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition inline-flex items-center gap-1"
              >
                <PenSquare className="w-3 h-3" /> Edit transcript
              </button>
            ) : (
              <button
                onClick={() => setEditingTranscript(false)}
                className="text-[11px] uppercase tracking-[0.22em] text-primary hover:brightness-125 transition inline-flex items-center gap-1"
              >
                <CheckCircle2 className="w-3 h-3" /> Done editing
              </button>
            )}
          </div>
          {editingTranscript || textMode ? (
            <Textarea
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              rows={5}
              placeholder={textMode ? 'Type your answer here…' : 'Edit the captured transcript…'}
              className="text-sm bg-black/30 border-white/10 rounded-2xl"
            />
          ) : (
            <div
              className={cn(
                'min-h-[110px] rounded-2xl px-4 py-3 text-sm leading-relaxed border transition-colors',
                voice.isListening
                  ? 'border-red-500/40 bg-red-500/[0.04] text-foreground/95'
                  : transcript
                    ? 'border-white/10 bg-black/30 text-foreground/95'
                    : 'border-dashed border-white/10 bg-black/20 text-muted-foreground'
              )}
              aria-live="polite"
              aria-label="Live transcript"
            >
              {transcript || (voice.isListening ? 'Speak now — I\'m capturing everything.' : (canListen ? 'Tap the mic below to answer with your voice.' : 'Voice input unavailable in this browser. Switch to Use text instead.'))}
              {voice.isListening && voice.partial && voice.partial !== transcript && (
                <span className="text-muted-foreground italic"> {voice.partial}</span>
              )}
            </div>
          )}
          {transcript && (
            <div className="mt-2 text-[10px] uppercase tracking-[0.22em] text-muted-foreground flex items-center gap-3 flex-wrap">
              <span className="inline-flex items-center gap-1"><Type className="w-3 h-3" /> {wordCount(transcript)} words</span>
              <span className="inline-flex items-center gap-1"><Zap className="w-3 h-3" /> Fillers: {countFillers(transcript).count}</span>
            </div>
          )}
        </GlassCard>
      )}

      {/* Control bar */}
      <div className="sticky bottom-2 z-10">
        <GlassCard className="p-3 sm:p-4">
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            {canListen && !textMode ? (
              voice.isListening ? (
                <button
                  type="button"
                  onClick={stopMic}
                  className="w-14 h-14 rounded-full bg-red-500 hover:bg-red-600 text-white grid place-items-center shadow-[0_0_40px_rgba(239,68,68,0.5)] transition"
                  aria-label="Stop recording"
                >
                  <StopCircle className="w-6 h-6" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startMic}
                  disabled={evaluating || completing}
                  className="w-14 h-14 rounded-full bg-gradient-to-br from-purple-500 to-primary hover:brightness-110 text-white grid place-items-center shadow-[0_0_40px_rgba(168,139,250,0.5)] disabled:opacity-40 transition"
                  aria-label="Start recording"
                >
                  <Mic className="w-6 h-6" />
                </button>
              )
            ) : (
              <div className="w-14 h-14 rounded-full grid place-items-center bg-white/[0.04] border border-white/10 text-muted-foreground">
                <MicOff className="w-5 h-5" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium text-foreground/95 truncate">
                {evaluating ? `${nova.name} is evaluating…` :
                 voice.isListening ? 'Recording — tap stop when done.' :
                 canListen ? 'Tap mic to answer.' : textMode ? 'Type your answer, then submit.' : 'Voice not available — switch to text.'}
              </div>
              <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mt-0.5">
                {followUp ? 'Follow-up question' : `Question ${currentIdx + 1} of ${total}`}
              </div>
            </div>
            <Button
              variant="outline"
              onClick={endEarly}
              disabled={completing}
              className="rounded-full h-10 gap-1.5 border-white/10 hover:border-red-400/40"
            >
              {completing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <StopCircle className="w-3.5 h-3.5" />}
              End interview
            </Button>
            <Button
              onClick={submitAnswer}
              disabled={evaluating || completing || !transcript.trim()}
              className="rounded-full h-10 gap-1.5 bg-purple-500 hover:bg-purple-600 text-white"
            >
              {evaluating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
              {(currentIdx + 1 >= total && !followUp) ? 'Submit & finish' : 'Submit answer'}
            </Button>
          </div>
        </GlassCard>
      </div>
    </motion.div>
  )
}

// -------------------------------------------------------------------------
// Final Report — enriched with 12+ dimensions + client-side speaking metrics
// -------------------------------------------------------------------------

function FinalReport({ report, restart, answers }) {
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
          <div className="text-sm italic text-purple-300 border-l-2 border-purple-500 pl-3 mb-4">"{report.confidence_booster}"</div>
        )}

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
