'use client'
import { useState } from 'react'
import { ThumbsUp, ThumbsDown, Check, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { cn } from '@/packages/utils/cn'

/**
 * Reusable AI-feedback widget. Drop under any AI output.
 * Props:
 *  - feature: string (one of FEEDBACK_FEATURES on the backend)
 *  - refId: optional id of the underlying record (e.g. resumeId, sessionId)
 *  - compact: renders as icon-only pill
 */
export function AIFeedbackWidget({ feature, refId, compact = false, className }) {
  const [state, setState] = useState('idle') // idle | submitting | thanks | note
  const [rating, setRating] = useState(null)
  const [note, setNote] = useState('')

  const submit = async (r, noteText) => {
    setRating(r); setState('submitting')
    try {
      const res = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature, rating: r, ref_id: refId, note: noteText || undefined })
      })
      if (!res.ok) throw new Error('Failed')
      // If down-rated without a note, open the note form for context
      if (r === 'down' && !noteText) { setState('note'); return }
      setState('thanks')
      toast.success('Thanks — feedback logged')
    } catch (e) { setState('idle'); toast.error(e.message) }
  }

  if (state === 'thanks') return (
    <div className={cn('inline-flex items-center gap-1 text-[11px] text-emerald-400 rounded-full bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1', className)}>
      <Check className="w-3 h-3" /> Feedback logged
    </div>
  )

  if (state === 'note') return (
    <div className={cn('rounded-2xl border border-border/40 bg-background/40 p-3 space-y-2 max-w-md', className)}>
      <div className="flex items-center gap-2 text-[11px]"><ThumbsDown className="w-3.5 h-3.5 text-red-400" /> Help us fix this. What was wrong?</div>
      <Textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="e.g. wrong salary, hallucinated company, incorrect skill…" className="bg-secondary/60 border-border/60 rounded-xl text-xs min-h-[60px]" />
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => submit('down', note)} className="h-7 rounded-lg bg-purple-500 hover:bg-purple-600 text-xs">Send</Button>
        <Button size="sm" variant="ghost" onClick={() => { setState('thanks'); toast.success('Thanks — logged') }} className="h-7 rounded-lg text-xs">Skip</Button>
        <button onClick={() => setState('idle')} aria-label="Cancel" className="ml-auto text-muted-foreground hover:text-foreground"><X className="w-3.5 h-3.5" /></button>
      </div>
    </div>
  )

  return (
    <div className={cn('inline-flex items-center gap-1 rounded-full bg-white/5 border border-border/40 p-1', className)}>
      {!compact && <span className="text-[10px] uppercase tracking-wider text-muted-foreground px-2">Rate this</span>}
      <button
        onClick={() => submit('up')}
        aria-label="Thumbs up"
        disabled={state === 'submitting'}
        className={cn('w-7 h-7 rounded-full grid place-items-center transition-colors',
          rating === 'up' ? 'bg-emerald-500/25 text-emerald-300' : 'text-muted-foreground hover:text-emerald-300 hover:bg-emerald-500/15')}
      >
        {state === 'submitting' && rating === 'up' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ThumbsUp className="w-3.5 h-3.5" />}
      </button>
      <button
        onClick={() => submit('down')}
        aria-label="Thumbs down"
        disabled={state === 'submitting'}
        className={cn('w-7 h-7 rounded-full grid place-items-center transition-colors',
          rating === 'down' ? 'bg-red-500/25 text-red-300' : 'text-muted-foreground hover:text-red-300 hover:bg-red-500/15')}
      >
        {state === 'submitting' && rating === 'down' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ThumbsDown className="w-3.5 h-3.5" />}
      </button>
    </div>
  )
}
