'use client'
// v4.1.0 Phase 5 — Career Journey Timeline.
// Renders the 9-milestone timeline returned by /api/nova/timeline.

import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Sparkles, FileText, Shield, TrendingUp, Mic, Trophy, Rocket, Send, Award, Check, Clock,
} from 'lucide-react'
import { nova } from '@/packages/config/nova.js'
import { NovaLoader } from './NovaLoader.jsx'

const ICONS = { file: FileText, sparkles: Sparkles, shield: Shield, 'trending-up': TrendingUp, mic: Mic, trophy: Trophy, rocket: Rocket, send: Send, award: Award }
const TONE = {
  gold:    { ring: 'border-primary/25 bg-primary/10',       text: 'text-primary' },
  emerald: { ring: 'border-emerald-300/25 bg-emerald-400/10', text: 'text-emerald-300' },
  purple:  { ring: 'border-secondary/25 bg-secondary/10',   text: 'text-secondary' },
  cyan:    { ring: 'border-cyan-300/25 bg-cyan-400/10',     text: 'text-cyan-300' },
}

async function trackEvent(event, meta = {}) {
  try {
    await fetch('/api/nova/events', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, meta }),
    })
  } catch {}
}

export function CareerTimeline() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/nova/timeline', { cache: 'no-store' })
        if (r.ok) setData(await r.json())
        await trackEvent('nova_timeline_view')
      } finally { setLoading(false) }
    })()
  }, [])

  if (loading) {
    return <NovaLoader context="generic" lines={['Loading your career journey…', 'Composing your milestones…']} />
  }
  if (!data) return null

  const { items, unlocked, total, percent } = data

  return (
    <section className="glass rounded-3xl p-6 md:p-8">
      <div className="flex items-center justify-between mb-6 gap-4 flex-wrap">
        <div>
          <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Your Career Journey</div>
          <div className="mt-1 font-display text-xl md:text-2xl leading-tight text-foreground/95">
            {unlocked} of {total} milestones unlocked.
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground">{nova.name} tracks every step — not to gamify, but to prove momentum.</div>
        </div>
        <div className="text-right">
          <div className="font-display text-4xl text-gold-gradient tabular-nums">{percent}%</div>
          <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">of the arc</div>
        </div>
      </div>

      <div className="relative">
        {/* Vertical connector line */}
        <div className="absolute left-5 top-2 bottom-2 w-px bg-gradient-to-b from-primary/40 via-white/[0.08] to-transparent" aria-hidden />

        <ol className="space-y-4">
          {items.map((m, i) => {
            const Icon = ICONS[m.icon] || Sparkles
            const tone = TONE[m.tone] || TONE.gold
            return (
              <motion.li
                key={m.id}
                initial={{ opacity: 0, x: -8 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
                transition={{ delay: i * 0.04 }}
                className="relative pl-14"
              >
                <div className={`absolute left-0 top-1 grid h-11 w-11 place-items-center rounded-full border ${tone.ring} ${m.achieved ? '' : 'opacity-60'}`}>
                  {m.achieved ? <Check className={`w-4 h-4 ${tone.text}`} /> : <Icon className={`w-4 h-4 ${tone.text}`} />}
                </div>
                <div className={`rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 ${m.achieved ? '' : 'opacity-70'}`}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="font-display text-[15px] text-foreground/95">{m.title}</div>
                    {m.achieved ? (
                      <span className={`text-[9px] uppercase tracking-[0.22em] px-2 py-0.5 rounded-full border ${tone.ring} ${tone.text}`}>Unlocked</span>
                    ) : (
                      <span className="text-[9px] uppercase tracking-[0.22em] px-2 py-0.5 rounded-full border border-white/[0.08] text-muted-foreground inline-flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5" /> Locked
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[12px] text-muted-foreground/90 leading-relaxed">{m.description}</div>
                  {m.achievedAt && (
                    <div className="mt-1 text-[10px] uppercase tracking-[0.22em] text-muted-foreground/70">
                      {new Date(m.achievedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                    </div>
                  )}
                </div>
              </motion.li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}
