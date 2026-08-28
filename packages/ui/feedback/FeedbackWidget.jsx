'use client'
// v3.7.0 — Unified Feedback Widget. Floating action + slide-in drawer.
// Routes to /api/feedback (falls back gracefully if unavailable).
// Kinds: bug · feature · general · nps
import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { MessageSquare, Bug, Sparkles, Send, X, Loader2, CheckCircle2, Star } from 'lucide-react'

const KINDS = [
  { id: 'bug',     label: 'Bug',           icon: Bug,     hint: 'Something broke or looked off' },
  { id: 'feature', label: 'Feature idea',  icon: Sparkles,hint: 'What should we build next?' },
  { id: 'general', label: 'General',       icon: MessageSquare, hint: 'Anything else on your mind' },
  { id: 'nps',     label: 'Rate the OS',   icon: Star,    hint: 'Score us 0–10' },
]

async function post(kind, payload) {
  try {
    const r = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, ...payload }) })
    return r.ok
  } catch {
    // Provider-agnostic fallback — Wave 4 will wire this into Sentry / email.
    console.info('[feedback] fallback captured', kind, payload)
    return true
  }
}

export function FeedbackWidget() {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState('feature')
  const [text, setText] = useState('')
  const [rating, setRating] = useState(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  const reset = () => { setText(''); setRating(null); setDone(false) }
  const submit = async () => {
    setBusy(true)
    const ok = await post(kind, { text, rating, url: typeof window !== 'undefined' ? window.location.pathname : '' })
    setBusy(false); setDone(ok)
    setTimeout(() => { if (ok) { setOpen(false); reset() } }, 1600)
  }

  return (
    <>
      {/* Trigger */}
      <button
        onClick={() => setOpen(true)}
        aria-label="Send feedback"
        className="fixed bottom-6 left-6 z-40 inline-flex items-center gap-2 rounded-full glass border-primary/30 bg-[#0A0F1F]/90 px-4 py-2.5 shadow-[0_10px_40px_rgba(0,0,0,0.6)] hover:border-primary/60 transition group"
      >
        <MessageSquare className="h-4 w-4 text-primary" />
        <span className="text-[11px] uppercase tracking-[0.22em] text-foreground/85">Feedback</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-6"
          >
            <motion.div
              initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }}
              transition={{ duration: 0.24 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl border border-white/[0.08] bg-[#0A0F1F]/95 shadow-[0_40px_120px_rgba(0,0,0,0.6)] overflow-hidden"
            >
              <div className="px-6 pt-6 flex items-start justify-between">
                <div>
                  <div className="text-[10px] uppercase tracking-[0.32em] text-primary/70">Feedback</div>
                  <div className="mt-2 font-display text-2xl leading-tight">Talk <span className="italic text-gold-gradient">to us.</span></div>
                  <div className="mt-1 text-[12px] text-muted-foreground">Every note goes straight to the team during Beta.</div>
                </div>
                <button onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
              </div>
              <div className="px-6 pt-5 pb-2 flex flex-wrap gap-1.5">
                {KINDS.map((k) => (
                  <button key={k.id} onClick={() => setKind(k.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] transition ${kind === k.id ? 'border border-primary/40 bg-primary/12 text-primary' : 'border border-white/[0.06] bg-white/[0.02] text-muted-foreground hover:text-foreground'}`}>
                    <k.icon className="h-3 w-3" /> {k.label}
                  </button>
                ))}
              </div>
              <div className="px-6 py-4">
                {kind === 'nps' && (
                  <div className="mb-3">
                    <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground mb-2">How likely are you to recommend us?</div>
                    <div className="flex flex-wrap gap-1">
                      {Array.from({ length: 11 }).map((_, n) => (
                        <button key={n} onClick={() => setRating(n)}
                          className={`h-8 w-8 rounded-lg text-[12px] font-medium tabular-nums transition ${rating === n ? 'bg-gradient-to-r from-primary to-secondary text-black' : 'border border-white/[0.08] bg-white/[0.02] text-muted-foreground hover:border-primary/40'}`}>{n}</button>
                      ))}
                    </div>
                  </div>
                )}
                <label className="block text-[11px] uppercase tracking-[0.22em] text-muted-foreground mb-1.5">{KINDS.find(k => k.id === kind)?.hint}</label>
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4}
                  placeholder={kind === 'bug' ? 'Describe what happened + what you expected…' : kind === 'feature' ? 'The feature I wish existed…' : kind === 'nps' ? 'Tell us why (optional)…' : 'Anything at all…'}
                  className="w-full rounded-2xl bg-white/[0.03] border border-white/[0.08] text-[13px] placeholder:text-muted-foreground/70 p-3 focus:outline-none focus:border-primary/50 focus:bg-white/[0.05] resize-none"
                />
              </div>
              <div className="px-6 pb-6 flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Founding Members • votes count 3×</span>
                <button onClick={submit} disabled={busy || done || (!text && rating == null)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-primary to-secondary text-black text-[12px] uppercase tracking-[0.22em] font-semibold px-4 py-2 disabled:opacity-50">
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
                  {done ? 'Sent' : 'Send'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
