'use client'
import { useState } from 'react'
import { ThumbsUp, ThumbsDown, Check, X, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

/**
 * Universal AI Feedback widget. Attach to any AI-generated section.
 *
 * Props:
 *  - feature      (required)  — e.g. 'company_match', 'daily_brief', 'ats_analysis'
 *  - promptId     (optional)  — the prompt version / template id
 *  - responseId   (optional)  — the specific response id (Mongo id)
 *  - provider     (optional)  — 'openai' | 'gemini'
 *  - model        (optional)  — model name
 *  - latencyMs    (optional)
 *  - compact      (optional)  — render inline mini variant
 */
export function AIFeedback({ feature, promptId, responseId, provider, model, latencyMs, compact = false, className = '' }) {
  const [state, setState] = useState('idle') // idle | asking | submitting | done
  const [rating, setRating] = useState(null)
  const [note, setNote] = useState('')

  const submit = async (r, extraNote = '') => {
    setState('submitting'); setRating(r)
    try {
      await fetch('/api/log/ai-feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feature, prompt_id: promptId, response_id: responseId, provider, model,
          rating: r, feedback: extraNote || note,
          page: typeof window !== 'undefined' ? window.location.pathname : '',
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
          latency_ms: latencyMs, session_id: typeof window !== 'undefined' ? (window.__ncj_session || (window.__ncj_session = Math.random().toString(36).slice(2))) : null,
        }),
      })
    } catch {}
    setState('done')
  }

  const handleUp = () => submit('up')
  const handleDown = () => setState('asking')

  if (state === 'done') {
    return (
      <div className={`inline-flex items-center gap-1.5 text-[11px] text-emerald-400 ${className}`}>
        <Check className="w-3 h-3" /> Thanks — your feedback improves our AI.
      </div>
    )
  }

  if (state === 'asking') {
    return (
      <div className={`p-3 rounded-xl bg-secondary/60 border border-border/40 ${className}`}>
        <div className="text-xs font-medium mb-2">What was incorrect or missing?</div>
        <Textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Salary range seemed too low for Bengaluru senior roles" className="text-xs bg-background/60 mb-2" />
        <div className="flex gap-2 justify-end">
          <Button size="sm" variant="ghost" onClick={() => setState('idle')} className="h-7 text-[11px]"><X className="w-3 h-3 mr-1" /> Cancel</Button>
          <Button size="sm" onClick={() => submit('down', note)} className="h-7 text-[11px] bg-purple-500 hover:bg-purple-600">Submit</Button>
        </div>
      </div>
    )
  }

  const busy = state === 'submitting'
  return (
    <div className={`inline-flex items-center gap-2 ${compact ? 'text-[10px]' : 'text-[11px]'} text-muted-foreground ${className}`}>
      <span>{compact ? 'Helpful?' : 'Was this helpful?'}</span>
      <button onClick={handleUp} disabled={busy} className="w-6 h-6 rounded-md grid place-items-center hover:bg-emerald-500/15 hover:text-emerald-300 transition disabled:opacity-40" aria-label="Helpful">
        {busy && rating === 'up' ? <Loader2 className="w-3 h-3 animate-spin" /> : <ThumbsUp className="w-3 h-3" />}
      </button>
      <button onClick={handleDown} disabled={busy} className="w-6 h-6 rounded-md grid place-items-center hover:bg-red-500/15 hover:text-red-300 transition disabled:opacity-40" aria-label="Not helpful">
        <ThumbsDown className="w-3 h-3" />
      </button>
    </div>
  )
}
