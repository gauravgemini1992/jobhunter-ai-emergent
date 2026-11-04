'use client'
// v4.1.0 — Nova Global Assistant. Text + Browser Voice (Phase 6).
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import { Sparkles, Send, X, Mic, MicOff, Loader2, ArrowRight, VolumeX, MessageCircle } from 'lucide-react'
import { toast } from 'sonner'
import { useNovaVoice } from '@/hooks/useNovaVoice'
import { MicButton, MuteToggle, VoiceStatusChip, LiveTranscript, VoiceRouteCleanup } from './NovaVoiceControls.jsx'
import { replayNovaTour } from './GuidedTour.jsx'

const NOVA_NAME = 'Nova'

const TONE_TAG = {
  celebration:   { label: 'Milestone',   className: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  encouragement: { label: 'On track',    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  support:       { label: 'Steady',      className: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  confidence:    { label: 'Ready',       className: 'bg-primary/20 text-primary border-primary/30' },
  growth:        { label: 'Growing',     className: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
  neutral:       { label: 'Coach',       className: 'bg-white/10 text-muted-foreground border-white/15' },
}

const QUICK = [
  { label: 'Improve resume',     text: 'How can I improve my resume this week?' },
  { label: 'Improve ATS',        text: 'What should I change to lift my ATS score above 90?' },
  { label: 'Practice interview', text: 'I want to practice a mock interview. Where do I start?' },
  { label: 'Career advice',      text: 'What is the smartest next move for my career right now?' },
]

export function NovaAssistant({ variant = 'auto' }) {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState([])
  const [flag, setFlag] = useState({ enabled: false })
  const [greeted, setGreeted] = useState(false)
  const scrollRef = useRef(null)
  const voice = useNovaVoice()
  const lastSpokenRef = useRef(0)
  const planNoteShown = useRef(false)

  useEffect(() => {
    fetch('/api/voice/interview/status').then(r => r.json()).then(setFlag).catch(() => setFlag({ enabled: false }))
    // NOTE: this used to auto-open on first visit ("marketing pages only" per
    // the old comment), but NovaAssistant is only ever mounted in the
    // dashboard Shell now — so that check (variant !== 'compact', which is
    // always true here) fired on every first-time user's first dashboard
    // page load, stacking a third drawer on top of BootSequence's onboarding
    // overlay and NovaGuidedTour (confirmed during Milestone 1.1 QA). Removed;
    // BootSequence + NovaGuidedTour are the current, sole first-visit flow.
  }, [])

  useEffect(() => { if (open && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight }, [history, open])

  useEffect(() => {
    if (!open || greeted) return
    setGreeted(true)
    setHistory([{ role: 'assistant', content: `Hi — I'm ${NOVA_NAME}, your AI Career Coach. Ask me anything about your resume, ATS score, interviews or your next move.`, tone: 'neutral' }])
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  const send = async (override) => {
    const text = (override ?? msg).trim()
    if (!text || busy) return
    if (!override) setMsg('')
    // If Nova was speaking, cut off before we send a new turn.
    try { voice.cancelSpeak() } catch {}
    const next = [...history, { role: 'user', content: text }]
    setHistory(next)
    setBusy(true)
    try {
      const r = await fetch('/api/nova/coach', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text, page: pathname, history: next.slice(-8).map(m => ({ role: m.role, content: m.content })) }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Nova failed')
      setHistory((h) => [...h, { role: 'assistant', content: d.reply, tone: d.tone || 'neutral', actions: d.actions || [] }])
      // A plan without the Career Coach still gets Nova as the product guide; say so once, in the plan's own words, so the answer is not mistaken for coaching on their resume.
      if (d.plan_limited && d.plan_note && !planNoteShown.current) { planNoteShown.current = true; toast.message(d.plan_note) }
      // v4.1 Phase 6 — auto-speak Nova's reply if voice is available and not muted.
      // Debounce so rapid-fire replies don't overlap.
      if (voice.canSpeak && !voice.isMuted && d.reply) {
        const now = Date.now()
        if (now - lastSpokenRef.current > 400) {
          lastSpokenRef.current = now
          voice.speak(d.reply).catch(() => {})
        }
      }
    } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }

  // Voice input handler — feeds the transcript into send() when the user is done speaking.
  const onFinalTranscript = (finalText) => {
    if (finalText && finalText.trim()) send(finalText.trim())
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label={`Ask ${NOVA_NAME}`}
        data-nova-tour="nova-orb"
        className="fixed bottom-6 right-4 sm:right-5 md:right-6 z-40 group"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <span className="absolute -inset-2 rounded-full bg-primary/25 blur-xl opacity-60 group-hover:opacity-90 transition" />
        <span className="relative w-14 h-14 grid place-items-center rounded-full bg-gradient-to-br from-primary via-primary to-secondary text-[#1A1200] shadow-[0_0_40px_rgba(245,201,123,0.5)] hover:scale-105 transition">
          <Sparkles className="w-6 h-6" />
        </span>
        <span className="absolute -bottom-1 -right-1 text-[9px] uppercase tracking-widest bg-black/80 border border-white/10 rounded-full px-2 py-0.5">{NOVA_NAME}</span>
      </button>

      <AnimatePresence>
        {open && (
          <>
            <motion.div key="bd" className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)} />
            <motion.aside
              key="drw"
              role="dialog" aria-label={`${NOVA_NAME} Career Coach`}
              initial={{ x: 480, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 480, opacity: 0 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="fixed right-0 top-0 bottom-0 z-50 w-full sm:w-[440px] flex flex-col border-l border-white/10 bg-[#080a17]/95 backdrop-blur-2xl shadow-[0_0_80px_rgba(168,139,250,0.25)]"
            >
              <header className="flex items-center justify-between px-5 py-4 border-b border-white/10">
                <div className="flex items-center gap-3">
                  <span className="relative w-10 h-10 rounded-full grid place-items-center bg-gradient-to-br from-primary via-primary to-secondary text-[#1A1200]">
                    <Sparkles className="w-4 h-4" />
                    <span className="absolute inset-0 rounded-full border border-primary/40 animate-ping" />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-foreground">{NOVA_NAME}</div>
                    <div className="text-[11px] uppercase tracking-[0.24em] text-muted-foreground">Your AI Career Coach</div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <VoiceStatusChip voice={voice} />
                  <MuteToggle voice={voice} />
                  {/* v4.1 Nova V3 · Batch 1 — Replay tour from Nova drawer */}
                  <button
                    onClick={() => { setOpen(false); replayNovaTour('dashboard-v3') }}
                    className="hidden md:inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.22em] px-2 py-1 rounded-full border border-white/10 hover:border-primary/40 text-muted-foreground hover:text-primary transition"
                    aria-label="Replay guided tour"
                  >
                    <ArrowRight className="w-3 h-3" /> Replay tour
                  </button>
                  {/* Milestone 1.1 fix-sprint — was its own floating gold circle
                      (packages/ui/feedback/FeedbackMessenger.jsx) sitting almost on
                      top of this one. Merged in here so there's a single floating
                      AI-assistant control across the app; the feedback panel
                      itself is unchanged, just opened from Nova instead. */}
                  <button
                    onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('ncj:open-feedback')) }}
                    className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.22em] px-2 py-1 rounded-full border border-white/10 hover:border-primary/40 text-muted-foreground hover:text-primary transition"
                    aria-label="Send feedback"
                  >
                    <MessageCircle className="w-3 h-3" /> <span className="hidden sm:inline">Feedback</span>
                  </button>
                  <button onClick={() => setOpen(false)} className="w-9 h-9 grid place-items-center rounded-full border border-white/10 hover:bg-white/[0.04]" aria-label="Close"><X className="w-4 h-4" /></button>
                </div>
              </header>

              <div
                ref={scrollRef}
                className="flex-1 overflow-y-auto px-5 py-4 space-y-3"
                role="log"
                aria-live="polite"
                aria-relevant="additions text"
                aria-label={`${NOVA_NAME} conversation`}
              >
                {history.map((m, i) => {
                  const tone = TONE_TAG[m.tone] || TONE_TAG.neutral
                  return (
                    <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex flex-col items-start gap-2'}>
                      {m.role === 'assistant' && m.tone ? (
                        <span className={`text-[10px] uppercase tracking-widest px-2 py-0.5 rounded-full border ${tone.className}`}>{tone.label}</span>
                      ) : null}
                      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${m.role === 'user' ? 'bg-primary/10 border border-primary/25 text-foreground' : 'bg-white/[0.04] border border-white/10 text-foreground/90'}`}>
                        {m.content}
                      </div>
                      {m.role === 'assistant' && m.actions?.length ? (
                        <div className="flex flex-wrap gap-2 mt-1">
                          {m.actions.map((a, ai) => (
                            <Link key={ai} href={a.href} className="inline-flex items-center gap-1 text-[11px] uppercase tracking-widest px-2.5 py-1 rounded-full border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20">
                              {a.label} <ArrowRight className="w-3 h-3" />
                            </Link>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  )
                })}
                {busy && (
                  <div className="flex justify-start">
                    <div className="rounded-2xl px-3.5 py-2.5 bg-white/[0.04] border border-white/10 text-sm text-muted-foreground flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> {NOVA_NAME} is thinking…
                    </div>
                  </div>
                )}
              </div>

              {/* Quick-action row */}
              <div className="px-5 pt-2 border-t border-white/10 flex flex-wrap gap-1.5">
                {QUICK.map((q, i) => (
                  <button key={i} onClick={() => send(q.text)} disabled={busy}
                    className="text-[11px] uppercase tracking-widest px-2.5 py-1 rounded-full border border-white/10 text-muted-foreground hover:border-primary/40 hover:text-foreground disabled:opacity-40">
                    {q.label}
                  </button>
                ))}
              </div>

              <footer className="px-5 py-4 bg-black/30">
                {/* Live transcript while user is speaking */}
                <div className="mb-2"><LiveTranscript voice={voice} /></div>
                <div className="flex items-end gap-2">
                  <textarea
                    value={msg} onChange={(e) => setMsg(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
                    rows={2} placeholder={voice.isListening ? 'Listening…' : `Ask ${NOVA_NAME} anything about your career…`}
                    className="flex-1 resize-none bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary/40"
                    aria-label={`Message ${NOVA_NAME}`}
                    disabled={voice.isListening}
                  />
                  <MicButton voice={voice} onFinal={onFinalTranscript} disabled={busy} />
                  <button disabled={busy || !msg.trim()} onClick={() => send()}
                    className="h-11 px-4 rounded-full bg-gradient-to-r from-primary to-secondary text-black disabled:opacity-40 inline-flex items-center gap-1.5">
                    <Send className="w-4 h-4" /> Send
                  </button>
                </div>
                <div className="mt-2 text-[10px] uppercase tracking-widest text-muted-foreground flex items-center gap-2 flex-wrap">
                  {voice.canListen
                    ? <span>Press mic and speak — {NOVA_NAME} listens, thinks, and speaks back.</span>
                    : <span>Voice input is not supported in this browser. Text mode still works everywhere.</span>}
                  {voice.isSpeaking && (
                    <button onClick={voice.cancelSpeak} className="inline-flex items-center gap-1 text-primary hover:brightness-125">
                      <VolumeX className="w-3 h-3" /> Stop speaking
                    </button>
                  )}
                </div>
                <VoiceRouteCleanup voice={voice} />
              </footer>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  )
}
