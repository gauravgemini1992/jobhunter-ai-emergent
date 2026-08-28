'use client'
import { useEffect, useState } from 'react'
import { Loader2, FileText, Shield, Send, Handshake, Star, TrendingUp, GraduationCap, CheckCircle2, Sparkles } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'

const TYPE_META = {
  resume_uploaded:     { icon: FileText,    label: 'Resume uploaded',     color: 'text-purple-300 border-purple-500/40 bg-purple-500/10' },
  ats_improved:        { icon: Shield,      label: 'ATS score improved',  color: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
  ats_report_generated:{ icon: Shield,      label: 'ATS report',          color: 'text-sky-300 border-sky-500/40 bg-sky-500/10' },
  resume_optimized:    { icon: Sparkles,    label: 'Resume optimized',    color: 'text-purple-300 border-purple-500/40 bg-purple-500/10' },
  application:         { icon: Send,        label: 'Application sent',    color: 'text-amber-300 border-amber-500/40 bg-amber-500/10' },
  interview:           { icon: Handshake,   label: 'Interview scheduled', color: 'text-pink-300 border-pink-500/40 bg-pink-500/10' },
  interview_completed: { icon: CheckCircle2,label: 'Interview complete',  color: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
  offer:               { icon: Star,        label: 'Offer received',      color: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
  certification:       { icon: GraduationCap, label: 'Certification',     color: 'text-blue-300 border-blue-500/40 bg-blue-500/10' },
  roadmap_generated:   { icon: TrendingUp,  label: 'Roadmap',             color: 'text-sky-300 border-sky-500/40 bg-sky-500/10' },
  default:             { icon: CheckCircle2,label: 'Milestone',            color: 'text-muted-foreground border-border/40 bg-secondary/40' },
}
function meta(type) { return TYPE_META[type] || TYPE_META.default }

export function CareerSuccessTimeline({ limit = 30 }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`/api/timeline?limit=${limit}`, { cache: 'no-store' })
        if (r.ok) { const d = await r.json(); setItems(d.items || []) }
      } finally { setLoading(false) }
    })()
  }, [limit])

  if (loading) return <div className="flex items-center gap-2 text-sm text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading your journey…</div>

  if (items.length === 0) {
    return (
      <GlassCard className="p-8 text-center">
        <Star className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
        <div className="text-sm font-medium">Your career timeline is empty</div>
        <div className="text-xs text-muted-foreground mt-1">Upload a resume or track an application to start writing your story.</div>
      </GlassCard>
    )
  }

  return (
    <div className="relative pl-8">
      <div className="absolute left-3 top-2 bottom-2 w-0.5 bg-gradient-to-b from-purple-500/50 via-purple-500/20 to-transparent" />
      <div className="space-y-4">{items.map((it, i) => {
        const m = meta(it.type); const Icon = m.icon
        return (
          <div key={i} className="relative">
            <div className={`absolute -left-8 top-1 w-6 h-6 rounded-full border-2 grid place-items-center ${m.color}`}><Icon className="w-3 h-3" /></div>
            <div className="p-3 rounded-xl bg-secondary/30 border border-border/30 hover:border-purple-500/30 transition">
              <div className="flex items-center justify-between mb-1">
                <div className="text-sm font-medium">{it.title || m.label}</div>
                <div className="text-[10px] text-muted-foreground">{new Date(it.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</div>
              </div>
              {it.detail && <div className="text-xs text-muted-foreground leading-relaxed">{it.detail}</div>}
            </div>
          </div>
        )
      })}</div>
    </div>
  )
}
