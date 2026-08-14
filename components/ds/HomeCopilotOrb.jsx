'use client'
// v4.0.0 — Home Career Copilot orb + drawer.
// The unauthenticated homepage now has a working Copilot that opens a
// cinematic quick-start drawer with sample prompts, tour actions and a
// direct hand-off to the authenticated Copilot inside the OS.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import { Sparkles, X, Send, ArrowRight, Compass, FileText, Target, MessageSquare } from 'lucide-react'
import { AICompanion } from '@/components/ds'

const SUGGESTIONS = [
  { icon: FileText, label: 'Analyse my resume for ATS gaps', hint: 'Get an instant recruiter-grade score.' },
  { icon: Target,   label: 'Optimise me for a specific job',  hint: 'Paste any JD, get a tailored plan.' },
  { icon: Compass,  label: 'Show my 5-year career roadmap',   hint: 'AI simulates 3 alternate futures.' },
  { icon: MessageSquare, label: 'Prep me for tomorrow’s interview', hint: 'Adaptive mock questions & feedback.' },
]

export function HomeCopilotOrb() {
  const [open, setOpen] = useState(false)
  const [prompt, setPrompt] = useState('')

  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = '' }
  }, [open])

  const enterHref = prompt.trim()
    ? `/sign-up?intent=${encodeURIComponent(prompt.trim().slice(0, 240))}`
    : '/sign-up'

  return (
    <>
      <div className="fixed bottom-6 right-6 z-40 hidden md:block">
        <AICompanion greeting="Career Copilot" onClick={() => setOpen(true)} />
      </div>

      <AnimatePresence>
        {open && (
          <>
            <motion.div
              key="backdrop"
              className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
            />
            <motion.aside
              key="drawer"
              role="dialog"
              aria-label="Career Copilot"
              className="fixed right-0 top-0 bottom-0 z-50 w-full sm:w-[440px] flex flex-col border-l border-white/10 bg-[#080a17]/95 backdrop-blur-2xl shadow-[0_0_80px_rgba(168,139,250,0.25)]"
              initial={{ x: 480, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 480, opacity: 0 }}
              transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
            >
              <header className="flex items-center justify-between px-5 py-4 border-b border-white/10">
                <div className="flex items-center gap-3">
                  <div className="relative w-10 h-10 rounded-full grid place-items-center bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#A88BFA] text-[#1A1200]">
                    <Sparkles className="w-4 h-4" />
                    <span className="absolute inset-0 rounded-full border border-primary/40 animate-ping" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-foreground">Career Copilot</div>
                    <div className="text-[11px] uppercase tracking-[0.25em] text-muted-foreground">Awakening · Beta</div>
                  </div>
                </div>
                <button onClick={() => setOpen(false)} className="w-9 h-9 grid place-items-center rounded-full border border-white/10 hover:bg-white/[0.04]" aria-label="Close">
                  <X className="w-4 h-4 text-muted-foreground" />
                </button>
              </header>

              <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                  <p className="text-sm leading-relaxed text-foreground/90">
                    I’m your Career Copilot. I read every resume, every job, every offer — and I’ve been
                    waiting for you. Tell me what you want to build, and I’ll open the OS at exactly the right place.
                  </p>
                </div>

                <div>
                  <div className="text-[10px] uppercase tracking-[0.25em] text-muted-foreground mb-2">Quick starts</div>
                  <div className="grid grid-cols-1 gap-2">
                    {SUGGESTIONS.map((s, i) => {
                      const Icon = s.icon
                      return (
                        <button
                          key={i}
                          onClick={() => setPrompt(s.label)}
                          className="group flex items-start gap-3 text-left rounded-xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] hover:border-primary/30 transition p-3"
                        >
                          <span className="w-9 h-9 grid place-items-center rounded-lg bg-gradient-to-br from-primary/25 to-secondary/25 text-primary">
                            <Icon className="w-4 h-4" />
                          </span>
                          <span className="flex-1">
                            <span className="block text-sm font-medium text-foreground">{s.label}</span>
                            <span className="block text-[11px] text-muted-foreground">{s.hint}</span>
                          </span>
                          <ArrowRight className="w-4 h-4 text-muted-foreground opacity-0 group-hover:opacity-100 mt-2" />
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] uppercase tracking-[0.25em] text-muted-foreground mb-2">Or ask anything</div>
                  <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 focus-within:border-primary/40">
                    <MessageSquare className="w-4 h-4 text-muted-foreground" />
                    <input
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder="e.g. Rewrite my resume for a Senior PM role at Stripe"
                      className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-muted-foreground">Your prompt lands in the OS the moment you sign in.</p>
                </div>
              </div>

              <footer className="px-5 py-4 border-t border-white/10 bg-black/30">
                <div className="flex items-center gap-2">
                  <Link
                    href={enterHref}
                    className="flex-1 inline-flex items-center justify-center gap-2 h-11 rounded-full bg-gradient-to-r from-primary via-primary to-secondary text-[#1A1200] font-semibold text-sm hover:opacity-95"
                  >
                    <Send className="w-4 h-4" /> Enter the OS
                  </Link>
                  <Link
                    href="/how-it-works"
                    className="h-11 inline-flex items-center justify-center rounded-full px-4 border border-white/15 text-sm text-foreground hover:bg-white/[0.04]"
                  >
                    Tour
                  </Link>
                </div>
              </footer>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  )
}
