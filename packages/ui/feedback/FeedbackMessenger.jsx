'use client'
// Feedback messenger panel.
//
// Milestone 1.1 fix-sprint: this used to render its own floating
// bottom-right trigger button, positioned almost exactly on top of Nova's
// floating button (packages/ui/nova/NovaAssistant.jsx) — same corner, same
// size, same gold gradient — so every dashboard page showed two
// unexplained circular controls. This is real, wired functionality (posts
// to /api/feedback, a founder actually reads these), not dead code, so
// the fix is to merge it into Nova rather than delete it: Nova's drawer
// header now has a "Feedback" entry point that dispatches
// 'ncj:open-feedback', and this component just listens for that and
// renders the panel — no floating trigger of its own, so there is exactly
// one floating control (Nova) across the whole app.
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { X, Send, Sparkles, Star } from 'lucide-react'

const FEATURES = [
  { key: 'general',     label: 'General' },
  { key: 'resume',      label: 'Resume' },
  { key: 'ats',         label: 'ATS' },
  { key: 'career',      label: 'Career' },
  { key: 'interview',   label: 'Interview' },
  { key: 'applications',label: 'Applications' },
  { key: 'offers',      label: 'Offers' },
  { key: 'bug',         label: 'Bug' },
]

export function FeedbackMessenger() {
  const [open, setOpen] = useState(false)
  const [feature, setFeature] = useState('general')
  const [rating, setRating] = useState(0)
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)

  useEffect(() => {
    const openPanel = () => setOpen(true)
    window.addEventListener('ncj:open-feedback', openPanel)
    return () => window.removeEventListener('ncj:open-feedback', openPanel)
  }, [])

  const submit = async () => {
    if (!note.trim() && rating === 0) { toast.error('Add a rating or a short note.'); return }
    setSending(true)
    try {
      const r = await fetch('/api/feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature, rating: rating || null, note: note.trim() || null, ref_id: typeof window !== 'undefined' ? window.location.pathname : null }),
      })
      if (!r.ok) throw new Error('Failed')
      toast.success('Thanks — we read every message.')
      setNote(''); setRating(0); setFeature('general'); setOpen(false)
    } catch (_) { toast.error('Send failed. Please try again.') }
    finally { setSending(false) }
  }

  if (!open) return null

  return (
    <>
      {/* Panel — opened via Nova's drawer ("Feedback" entry point), not a
          floating trigger of its own. See file header note. */}
      {open && (
        <div className="fixed bottom-5 right-5 z-50 w-[calc(100vw-2.5rem)] max-w-sm rounded-3xl border border-white/10 bg-[#0b0912]/95 backdrop-blur-xl shadow-[0_20px_60px_rgba(0,0,0,0.55)] print:hidden animate-in slide-in-from-bottom-2 fade-in duration-200">
          <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06]">
            <div className="flex items-center gap-2">
              <div className="grid h-8 w-8 place-items-center rounded-xl border border-primary/25 bg-primary/10"><Sparkles className="h-4 w-4 text-primary" /></div>
              <div>
                <div className="text-[13px] font-semibold">Send us feedback</div>
                <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">A founder reads every message</div>
              </div>
            </div>
            <button aria-label="Close" onClick={() => setOpen(false)} className="grid h-8 w-8 place-items-center rounded-full hover:bg-white/[0.06]"><X className="h-4 w-4 text-muted-foreground" /></button>
          </div>
          <div className="px-5 py-4 space-y-4">
            <div>
              <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Topic</label>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {FEATURES.map((f) => (
                  <button key={f.key} type="button" onClick={() => setFeature(f.key)}
                    className={`text-[11px] uppercase tracking-[0.18em] rounded-full border px-2.5 py-1 transition ${feature === f.key ? 'border-primary/45 bg-primary/15 text-primary' : 'border-white/10 bg-white/[0.03] text-muted-foreground hover:text-foreground'}`}>
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">How's it going?</label>
              <div className="mt-2 flex items-center gap-1.5">
                {[1,2,3,4,5].map((n) => (
                  <button key={n} type="button" aria-label={`Rate ${n}`} onClick={() => setRating(n)}
                    className={`h-8 w-8 grid place-items-center rounded-full border transition ${rating >= n ? 'border-primary/45 bg-primary/15 text-primary' : 'border-white/10 bg-white/[0.03] text-muted-foreground hover:text-foreground'}`}>
                    <Star className={`h-4 w-4 ${rating >= n ? 'fill-current' : ''}`} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Tell us more (optional)</label>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} placeholder="What's working? What's broken? What would you love to see next?"
                className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-[13px] outline-none focus:border-primary/40 placeholder:text-muted-foreground/70" />
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Founding Member · direct line</span>
              <button onClick={submit} disabled={sending}
                className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] text-[#1A1200] px-4 py-2 text-[12px] font-semibold shadow-[0_0_18px_rgba(245,201,123,0.35)] disabled:opacity-60">
                {sending ? 'Sending…' : (<><Send className="h-3.5 w-3.5" />Send</>)}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
