'use client'
// v4.1.0 — Nova Global Assistant (persistent floating orb + drawer).
// Renders on every authenticated page (mounted inside the dashboard Shell).
// Text chat works today via Emergent LLM key. Voice mode is dormant until
// VOICE_INTERVIEW_ENABLED=true — the UI shows a small badge either way.
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { Sparkles, Send, X, Mic, MicOff, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

const NOVA_NAME = 'Nova'

export function NovaAssistant() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState([])
  const [flag, setFlag] = useState({ enabled: false })
  const [greeted, setGreeted] = useState(false)
  const scrollRef = useRef(null)

  useEffect(() => {
    fetch('/api/voice/interview/status').then(r => r.json()).then(setFlag).catch(() => setFlag({ enabled: false }))
  }, [])

  useEffect(() => { if (open && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight }, [history, open])

  useEffect(() => {
    if (!open || greeted) return
    setGreeted(true)
    setHistory([{ role: 'assistant', content: `Hi — I'm ${NOVA_NAME}, your AI Career Coach. Ask me anything about your resume, ATS score, interviews or next steps.` }])
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  const send = async () => {
    const text = msg.trim()
    if (!text || busy) return
    setMsg('')
    const next = [...history, { role: 'user', content: text }]
    setHistory(next)
    setBusy(true)
    try {
      const r = await fetch('/api/nova/coach', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text, page: pathname, history: next.slice(-8) }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Nova failed')
      setHistory((h) => [...h, { role: 'assistant', content: d.reply }])
    } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }

  return (
    <>
      {/* Orb */}
      <button
        onClick={() => setOpen(true)}
        aria-label={`Ask ${NOVA_NAME}`}
        className="fixed bottom-24 right-5 md:right-6 z-40 group"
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
                  <span className={`inline-flex items-center gap-1 text-[10px] uppercase tracking-widest px-2 py-1 rounded-full border ${flag?.enabled ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-white/10 bg-white/[0.03] text-muted-foreground'}`}>
                    {flag?.enabled ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
                    {flag?.enabled ? 'Voice ready' : 'Voice soon'}
                  </span>
                  <button onClick={() => setOpen(false)} className="w-9 h-9 grid place-items-center rounded-full border border-white/10 hover:bg-white/[0.04]" aria-label="Close"><X className="w-4 h-4" /></button>
                </div>
              </header>

              <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
                {history.map((m, i) => (
                  <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                    <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${m.role === 'user' ? 'bg-primary/10 border border-primary/25 text-foreground' : 'bg-white/[0.04] border border-white/10 text-foreground/90'}`}>
                      {m.content}
                    </div>
                  </div>
                ))}
                {busy && (
                  <div className="flex justify-start">
                    <div className="rounded-2xl px-3.5 py-2.5 bg-white/[0.04] border border-white/10 text-sm text-muted-foreground flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> {NOVA_NAME} is thinking…
                    </div>
                  </div>
                )}
              </div>

              <footer className="px-5 py-4 border-t border-white/10 bg-black/30">
                <div className="flex items-end gap-2">
                  <textarea
                    value={msg} onChange={(e) => setMsg(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
                    rows={2} placeholder={`Ask ${NOVA_NAME} anything about your career…`}
                    className="flex-1 resize-none bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary/40"
                  />
                  <button disabled={busy || !msg.trim()} onClick={send}
                    className="h-11 px-4 rounded-full bg-gradient-to-r from-primary to-secondary text-black disabled:opacity-40 inline-flex items-center gap-1.5">
                    <Send className="w-4 h-4" /> Send
                  </button>
                </div>
                <div className="mt-2 text-[10px] uppercase tracking-widest text-muted-foreground">
                  {flag?.enabled ? 'Voice mode available — hold to talk in the next release.' : 'Text mode active. Voice mode ships with Phase 7.'}
                </div>
              </footer>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  )
}
