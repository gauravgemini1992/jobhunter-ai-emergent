'use client'
// v4.1.0 Phase 6 — Browser Voice Mock Interview room.
//
// Free MVP that uses:
//   • Browser SpeechSynthesis  →  Nova reads each question aloud.
//   • Browser SpeechRecognition →  user speaks their answer.
//   • Existing /api/interview/mock/* endpoints for question + scoring flow.
//
// ZERO recurring cost. Same UX shape as the future OpenAI Realtime version —
// so upgrading the provider later is a swap, not a rewrite.
//
// Round 25 — interview-engine consolidation: this page is KEPT FOR
// COMPATIBILITY, not deleted, but is no longer reachable via normal
// navigation. /interview (app/(dashboard)/interview/page.jsx) is now the
// single canonical live-interview experience; next.config.js's redirects()
// sends every request for this route to /interview instead. Nothing below
// this comment changed — the component, its /api/interview/mock/* backend
// (services/interview/intelligence.service.js), and its Mongo collection
// (mock_interview_sessions) are all fully intact, on purpose, so this can be
// restored instantly (delete the redirect entry) if the consolidation needs
// to be reverted. See docs/INTERVIEW_ENGINE_CONSOLIDATION.md for the full
// audit and the SAFE TO REMOVE / KEEP FOR COMPATIBILITY / REFACTOR LATER
// classification — this file is KEEP FOR COMPATIBILITY, not SAFE TO REMOVE,
// until the canonical /interview engine has server-verifiable transcription
// and the same free-tier cost profile this page has today.

import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { useSearchParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { Sparkles, Mic, Loader2, RotateCcw, Send, StopCircle, Check, ArrowRight, Volume2, VolumeX, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { nova } from '@/packages/config/nova.js'
import { useNovaVoice } from '@/hooks/useNovaVoice'
import { MicButton, MuteToggle, VoiceStatusChip, LiveTranscript, VoiceRouteCleanup } from '@/packages/ui/nova/NovaVoiceControls'

const CATEGORIES  = ['behavioral', 'technical', 'system_design', 'leadership', 'hr']
const DIFFICULTIES = ['beginner', 'intermediate', 'advanced']

export default function BrowserVoiceInterviewPage() {
  const router = useRouter()
  const search = useSearchParams()
  const voice = useNovaVoice()

  // Setup state
  const [resumes, setResumes]     = useState([])
  const [resumeId, setResumeId]   = useState('')
  const [category, setCategory]   = useState('behavioral')
  const [difficulty, setDifficulty] = useState('intermediate')
  const [numQuestions, setNum]    = useState(5)

  // Session state
  const [sessionId, setSessionId] = useState(null)
  const [total, setTotal]         = useState(0)
  const [cursor, setCursor]       = useState(0)
  const [question, setQuestion]   = useState(null)
  const [answer, setAnswer]       = useState('')
  const [savingAnswer, setSaving] = useState(false)
  const [starting, setStarting]   = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [review, setReview]       = useState(null)

  const lastSpokenQid = useRef(null)

  // Load resumes for the dropdown.
  useEffect(() => {
    fetch('/api/resume/list').then((r) => r.json()).then((d) => {
      setResumes(d.items || d.resumes || [])
      if (search.get('resumeId')) setResumeId(search.get('resumeId'))
    }).catch(() => {})
  }, [])

  // Auto-speak each new question.
  useEffect(() => {
    if (!question || !voice.canSpeak || voice.isMuted) return
    if (lastSpokenQid.current === question.id) return
    lastSpokenQid.current = question.id
    voice.speak(question.q).catch(() => {})
    return () => voice.cancelSpeak()
  }, [question, voice.canSpeak, voice.isMuted])

  // On voice transcript finalise, append to answer field.
  function onVoiceFinal(text) {
    if (!text) return
    setAnswer((cur) => (cur ? (cur.trim() + ' ' + text.trim()) : text.trim()))
  }

  async function start() {
    if (!resumeId) { toast.error('Please select a resume.'); return }
    setStarting(true)
    try {
      const r = await fetch('/api/interview/mock/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resumeId, category, difficulty, num_questions: Number(numQuestions) || 5 }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not start interview')
      setSessionId(d.session_id)
      setTotal(d.total_questions || 0)
      setCursor(0)
      setQuestion(d.current_question || null)
      setAnswer('')
      setReview(null)
    } catch (e) { toast.error(e.message) } finally { setStarting(false) }
  }

  async function saveAndNext() {
    if (!sessionId || !question) return
    if (!answer.trim()) { toast.error('Please answer before continuing.'); return }
    setSaving(true)
    try {
      const r = await fetch('/api/interview/mock/save-answer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, question_id: question.id, answer }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not save answer')
      // Ask for next question.
      const rn = await fetch('/api/interview/mock/next-question', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
      })
      const dn = await rn.json()
      if (!rn.ok) throw new Error(dn.error || 'Could not fetch next question')
      if (dn.done) {
        await finish()
      } else {
        setQuestion(dn.question)
        setCursor(dn.cursor || 0)
        setAnswer('')
      }
    } catch (e) { toast.error(e.message) } finally { setSaving(false) }
  }

  async function finish() {
    setFinishing(true)
    try {
      await fetch('/api/interview/mock/finish', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
      })
      const rr = await fetch(`/api/interview/mock/${sessionId}/review`)
      const dr = await rr.json()
      if (rr.ok) setReview(dr)
      if (voice.canSpeak && !voice.isMuted) {
        voice.speak(`Great work. Your interview is complete. Let's review together.`).catch(() => {})
      }
    } catch (e) { toast.error(e.message) } finally { setFinishing(false) }
  }

  const inSession = !!sessionId && !review

  return (
    <Room accent="purple">
      <RoomHeader
        eyebrow="Free · Browser Voice · Phase 6"
        title={`Voice Mock Interview with ${nova.name}`}
        subtitle="A fully voice-driven mock interview using your browser's own speech engine. Zero cost, zero setup, works offline once loaded."
        icon={<Mic className="w-5 h-5" />}
      />

      {!voice.supported && (
        <GlassCard className="p-5 mb-6 flex items-start gap-3 border-yellow-500/30">
          <AlertTriangle className="w-5 h-5 text-yellow-300 mt-0.5" />
          <div>
            <div className="text-sm font-semibold">Voice not supported in this browser.</div>
            <div className="text-[12px] text-muted-foreground mt-1">
              You can still complete the interview using the keyboard — Nova will show each question as text. For voice, try Chrome, Edge, or Safari.
            </div>
          </div>
        </GlassCard>
      )}

      {!inSession && !review && (
        <GlassCard className="p-5 md:p-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Resume</span>
              <select value={resumeId} onChange={(e) => setResumeId(e.target.value)} className="mt-1 w-full bg-background border border-white/10 rounded-md h-10 px-3 text-sm">
                <option value="">Select a resume…</option>
                {resumes.map((r) => <option key={r.id} value={r.id}>{r.file_name || r.name || r.job_title || r.id}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Category</span>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 w-full bg-background border border-white/10 rounded-md h-10 px-3 text-sm">
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Difficulty</span>
              <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)} className="mt-1 w-full bg-background border border-white/10 rounded-md h-10 px-3 text-sm">
                {DIFFICULTIES.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Number of questions</span>
              <select value={numQuestions} onChange={(e) => setNum(Number(e.target.value))} className="mt-1 w-full bg-background border border-white/10 rounded-md h-10 px-3 text-sm">
                {[3, 5, 7, 10].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3 justify-end">
            <VoiceStatusChip voice={voice} />
            <MuteToggle voice={voice} />
            <Link href="/mock-interview" className="text-[12px] uppercase tracking-widest text-muted-foreground hover:text-foreground transition">Back</Link>
            <Button disabled={starting || !resumeId} onClick={start} className="rounded-full bg-gradient-to-r from-primary to-secondary text-black gap-1.5">
              {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} Start interview
            </Button>
          </div>
        </GlassCard>
      )}

      {inSession && question && (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-5">
          <GlassCard className="p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80">
                Question {cursor + 1} of {total}
              </div>
              <div className="flex items-center gap-2">
                <VoiceStatusChip voice={voice} />
                <MuteToggle voice={voice} />
                <button onClick={() => voice.speak(question.q)} disabled={voice.isMuted || voice.isSpeaking}
                  className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground disabled:opacity-30 transition">
                  <RotateCcw className="w-3 h-3" /> Replay
                </button>
              </div>
            </div>
            <motion.div
              key={question.id}
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
              className="rounded-2xl border border-primary/25 bg-primary/5 px-5 py-4"
            >
              <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80 mb-1">{nova.name} asks</div>
              <div className="font-display text-xl leading-snug text-foreground/95">{question.q}</div>
              {question.related_skill && (
                <div className="mt-2 text-[11px] text-muted-foreground">Focus: {question.related_skill}</div>
              )}
            </motion.div>

            <div className="mt-5 space-y-3">
              <LiveTranscript voice={voice} />
              <Textarea
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                rows={7}
                placeholder="Speak your answer using the mic — or type here. Nova is listening either way."
                className="text-sm"
              />
              <div className="flex items-center gap-3 flex-wrap">
                <MicButton voice={voice} onFinal={onVoiceFinal} />
                <span className="text-[11px] text-muted-foreground">
                  {voice.isListening ? 'Recording your answer…' : voice.canListen ? 'Tap the mic to speak' : 'Voice input unavailable — type your answer'}
                </span>
                <div className="ml-auto flex gap-2">
                  <Button variant="outline" onClick={finish} disabled={finishing}
                    className="rounded-full">
                    {finishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <StopCircle className="w-4 h-4" />} End interview
                  </Button>
                  <Button onClick={saveAndNext} disabled={savingAnswer || !answer.trim()}
                    className="rounded-full bg-gradient-to-r from-primary to-secondary text-black gap-1.5">
                    {savingAnswer ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                    {cursor + 1 >= total ? 'Submit & finish' : 'Next question'}
                  </Button>
                </div>
              </div>
            </div>
          </GlassCard>

          <GlassCard className="p-5">
            <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-3">Tips</div>
            <ul className="space-y-2 text-[13px] text-foreground/85">
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-primary mt-1" /> Structure answers with STAR: Situation, Task, Action, Result.</li>
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-primary mt-1" /> Lead with the outcome, then how you got there.</li>
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-primary mt-1" /> Speak like you would in the actual interview — pace matters.</li>
              {/* Phase 8 fix: this previously said "after 20 seconds of
                  silence," which is factually wrong — the mic session has a
                  flat 20-second wall-clock cap (see packages/voice/browser-
                  provider.js's maxDurationMs) regardless of continued
                  speech, so a user still mid-sentence at 20s is cut off. The
                  corrected copy describes what actually happens. */}
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-primary mt-1" /> Nova listens for up to 20 seconds per tap — tap the mic again to keep going.</li>
            </ul>
          </GlassCard>
        </div>
      )}

      {review && (
        <GlassCard className="p-6 md:p-8 max-w-3xl mx-auto">
          <div className="flex items-center gap-3 mb-4">
            <span className="grid h-10 w-10 place-items-center rounded-full border border-primary/40 bg-primary/10">
              <Sparkles className="w-4 h-4 text-primary" />
            </span>
            <div>
              <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80">{nova.name} · Interview review</div>
              <div className="font-display text-2xl">Session complete.</div>
            </div>
          </div>
          <pre className="rounded-2xl border border-white/[0.06] bg-black/30 p-4 text-[11.5px] leading-relaxed whitespace-pre-wrap overflow-auto max-h-[420px]">{JSON.stringify(review, null, 2)}</pre>
          <div className="mt-5 flex justify-end gap-2">
            <Link href="/interview" className="text-[12px] uppercase tracking-widest text-muted-foreground hover:text-foreground transition self-center">Back to Interview</Link>
            <Button onClick={() => { setSessionId(null); setQuestion(null); setAnswer(''); setReview(null) }}
              className="rounded-full bg-gradient-to-r from-primary to-secondary text-black">
              Start another
            </Button>
          </div>
        </GlassCard>
      )}

      <VoiceRouteCleanup voice={voice} />
    </Room>
  )
}
