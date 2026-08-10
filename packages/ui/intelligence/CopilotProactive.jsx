'use client'
import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Sparkles, ArrowRight, Zap, Loader2, MessageSquare } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AIFeedbackWidget } from '@/packages/ui/feedback/AIFeedbackWidget'
import { renderText } from '@/packages/utils/renderText'
import { cn } from '@/packages/utils/cn'

const PRI = { high: 'bg-red-500/15 text-red-300 border-red-500/30', medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30', low: 'bg-blue-500/15 text-blue-300 border-blue-500/30' }

export function CopilotProactive() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => { (async () => {
    try {
      const r = await fetch('/api/intelligence/copilot')
      if (r.ok) setData(await r.json())
    } finally { setLoading(false) }
  })() }, [])

  if (loading) return <GlassCard className="p-5 flex items-center gap-3"><Loader2 className="w-4 h-4 animate-spin text-purple-400" /><span className="text-sm text-muted-foreground">Career Copilot is thinking…</span></GlassCard>
  if (!data) return null

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
      <GlassCard strong className="p-6">
        <div className="flex items-start gap-3 mb-4">
          <div className="w-11 h-11 rounded-2xl gradient-purple grid place-items-center soft-glow relative shrink-0">
            <span className="text-xl">🤖</span>
            <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-background" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-semibold">{renderText(data.greeting)}</div>
            <div className="text-sm text-muted-foreground mt-0.5">{renderText(data.insight)}</div>
          </div>
          <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30 gap-1 shrink-0"><Sparkles className="w-3 h-3" /> Proactive</Badge>
        </div>

        {data.weekly_focus && (
          <div className="mb-4 p-3 rounded-2xl bg-purple-500/10 border border-purple-500/25 flex items-start gap-2">
            <Zap className="w-4 h-4 text-purple-400 mt-0.5 shrink-0" />
            <div><div className="text-[10px] uppercase tracking-wider text-purple-400 mb-0.5">This week, focus on</div><div className="text-sm">{renderText(data.weekly_focus)}</div></div>
          </div>
        )}

        <div className="space-y-2">
          {(data.recommendations || []).map((r, i) => (
            <div key={i} className="flex items-start gap-3 p-3 rounded-2xl bg-background/40 hover:bg-background/70 transition-colors group cursor-pointer">
              <Badge className={cn('shrink-0', PRI[r.priority] || PRI.medium)}>{renderText(r.priority) || 'medium'}</Badge>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium">{renderText(r.title)}</div>
                <div className="text-xs text-muted-foreground mt-0.5">{renderText(r.reason)}</div>
                {r.expected_impact && <div className="text-[10px] text-purple-400 mt-1">Expected impact: {renderText(r.expected_impact)}</div>}
              </div>
              <ArrowRight className="w-4 h-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity self-center" />
            </div>
          ))}
        </div>

        <div className="flex justify-end mt-3 pt-3 border-t border-border/30">
          <AIFeedbackWidget feature="career_copilot" compact />
        </div>
      </GlassCard>
    </motion.div>
  )
}
