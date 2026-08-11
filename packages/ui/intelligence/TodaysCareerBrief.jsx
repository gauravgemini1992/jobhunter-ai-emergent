'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { Sparkles, Loader2, ArrowRight, Target, Info, TrendingUp } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { AIFeedbackWidget } from '@/packages/ui/feedback/AIFeedbackWidget'
import { renderText } from '@/packages/utils/renderText'
import { cn } from '@/packages/utils/cn'

const PRIORITY_STYLE = {
  high:   'bg-red-500/15 text-red-300 border-red-500/25',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
  low:    'bg-blue-500/15 text-blue-300 border-blue-500/25',
}

const VERDICT_STYLE = {
  excellent: 'text-emerald-400',
  strong:    'text-purple-400',
  building:  'text-amber-400',
  early:     'text-sky-400',
}

export function TodaysCareerBrief({ firstName }) {
  const [loading, setLoading] = useState(true)
  const [brief, setBrief] = useState(null)
  const [error, setError] = useState(null)
  const router = useRouter()
  const prefetched = new Set()

  useEffect(() => {
    (async () => {
      try {
        const q = firstName ? `?firstName=${encodeURIComponent(firstName)}` : ''
        const r = await fetch(`/api/intelligence/daily-brief${q}`, { cache: 'no-store' })
        const d = await r.json()
        if (!r.ok) { setError(d.error || 'Failed to load brief'); return }
        setBrief(d)
      } catch (e) { setError(e.message) }
      finally { setLoading(false) }
    })()
  }, [firstName])

  if (loading) return (
    <GlassCard strong className="p-6">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-2xl gradient-purple grid place-items-center soft-glow"><Loader2 className="w-4 h-4 text-white animate-spin" /></div>
        <div>
          <div className="text-sm font-semibold">Mission Control is compiling your brief…</div>
          <div className="text-[11px] text-muted-foreground">Reading your Career Graph in real time.</div>
        </div>
      </div>
    </GlassCard>
  )

  if (error || !brief) return null

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <GlassCard strong className="p-6 relative overflow-hidden led-ring">
        <div className="absolute inset-0 opacity-40 pointer-events-none bg-[radial-gradient(circle_at_top_right,rgba(168,85,247,0.15),transparent_60%)]" />

        {/* Header */}
        <div className="relative flex items-start gap-4 mb-5 flex-wrap">
          <div className="w-12 h-12 rounded-2xl gradient-purple grid place-items-center soft-glow shrink-0"><Sparkles className="w-5 h-5 text-white" /></div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30 gap-1 text-[10px]"><Sparkles className="w-3 h-3" /> Career Mission Control</Badge>
              <span className="text-[10px] text-muted-foreground">Today's Brief</span>
            </div>
            <h2 className="text-xl md:text-2xl font-semibold leading-snug">{renderText(brief.greeting)}</h2>
            <p className="text-sm text-muted-foreground mt-1">{renderText(brief.headline)}</p>
          </div>
          {typeof brief.career_intelligence_score === 'number' && (
            <div className="flex flex-col items-center gap-1 shrink-0">
              <ProgressRing value={brief.career_intelligence_score} label="CIS" size={92} />
              <span className={cn('text-[10px] uppercase tracking-wider font-semibold', VERDICT_STYLE[brief.score_verdict] || 'text-muted-foreground')}>{brief.score_verdict}</span>
            </div>
          )}
        </div>

        {/* Today's signals */}
        {(brief.today_signals || []).length > 0 && (
          <div className="relative grid md:grid-cols-2 gap-2 mb-5">
            {brief.today_signals.map((s, i) => (
              <div key={i} className="flex items-start gap-2.5 p-3 rounded-2xl bg-background/40 border border-border/30">
                <span className="text-lg leading-none shrink-0">{renderText(s?.emoji) || '•'}</span>
                <span className="text-sm">{renderText(s?.text ?? s)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Focus of the day */}
        {brief.focus_of_the_day && (
          <div className="relative mb-5 p-4 rounded-2xl bg-gradient-to-br from-purple-500/15 to-transparent border border-purple-500/25 flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-purple-500/25 grid place-items-center shrink-0"><Target className="w-4 h-4 text-purple-300" /></div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-0.5">Focus of the day</div>
              <div className="text-sm">{renderText(brief.focus_of_the_day)}</div>
            </div>
          </div>
        )}

        {/* Recommended actions */}
        {(brief.recommended_actions || []).length > 0 && (
          <div className="relative space-y-2 mb-4">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1 flex items-center gap-1"><TrendingUp className="w-3 h-3" /> Recommended actions</div>
            {brief.recommended_actions.map((r, i) => {
              const href = typeof r?.cta_href === 'string' ? r.cta_href : '/dashboard'
              const onHover = () => { if (prefetched.has(href)) return; prefetched.add(href); try { router.prefetch(href) } catch {} }
              return (
                <Link key={i} href={href} prefetch={false} onMouseEnter={onHover} onFocus={onHover}>
                  <div className="flex items-start gap-3 p-3 rounded-2xl bg-background/40 hover:bg-background/70 border border-border/30 transition-colors group cursor-pointer mb-2">
                    <Badge className={cn('shrink-0', PRIORITY_STYLE[r?.priority] || PRIORITY_STYLE.medium)}>{renderText(r?.priority) || 'medium'}</Badge>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium">{renderText(r?.title)}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">{renderText(r?.reason)}</div>
                      {r?.estimated_effort && <div className="text-[10px] text-purple-400 mt-1">⏱ {renderText(r.estimated_effort)}</div>}
                    </div>
                    <ArrowRight className="w-4 h-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity self-center" />
                  </div>
                </Link>
              )
            })}
          </div>
        )}

        <div className="relative text-[10px] text-muted-foreground flex items-center gap-1 justify-between flex-wrap">
          <div className="flex items-center gap-1"><Info className="w-3 h-3" /> {brief._meta?.disclaimer}</div>
          <AIFeedbackWidget feature="daily_brief" compact refId={brief._meta?.generated_at} />
        </div>
      </GlassCard>
    </motion.div>
  )
}
