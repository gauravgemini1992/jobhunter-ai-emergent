'use client'
import { useEffect, useState } from 'react'
import { Trophy, Loader2, FileText, Shield, Award, Send, Handshake, Star, MessageSquare, BookOpen, GraduationCap, Compass, Search, Lock } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Badge } from '@/components/ui/badge'
import { Room, RoomHeader } from '@/packages/ui/os/Room'

const ICONS = { FileText, Shield, Award, Send, Handshake, Star, MessageSquare, BookOpen, GraduationCap, Compass, Search, Trophy }
const TIER_COLOR = { starter: 'bg-purple-500/15 text-purple-300 border-purple-500/30', skill: 'bg-sky-500/15 text-sky-300 border-sky-500/30', milestone: 'bg-amber-500/15 text-amber-300 border-amber-500/30', elite: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' }

export default function AchievementsPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => { try { const r = await fetch('/api/achievements', { cache: 'no-store' }); if (r.ok) setData(await r.json()) } catch (_) { /* graceful empty state */ } finally { setLoading(false) } })()
  }, [])

  if (loading) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading milestones…</div>
  if (!data) return <div className="max-w-3xl mx-auto py-16 text-center"><Trophy className="w-8 h-8 text-primary/70 mx-auto" /><h2 className="mt-4 font-display text-2xl">Milestones haven't loaded yet</h2><p className="mt-2 text-sm text-muted-foreground">Come back after your first resume upload — every meaningful action unlocks one.</p></div>
  const pct = Math.round((data.unlocked_count / data.total) * 100)

  return (
    <Room tone="dashboard">
      <RoomHeader
        chapterN="14"
        chapterTitle="Milestones"
        title="Real career-defining"
        emphasis="moments."
        narrator={`${data.unlocked_count} of ${data.total} milestones unlocked \u00b7 ${pct}% \u00b7 Each moment marks meaningful progress.`}
        tone="gold"
      />
      <div className="max-w-5xl mx-auto space-y-6">

      <GlassCard className="p-6">
        <div className="flex items-center gap-4 mb-3">
          <div className="text-5xl font-semibold text-amber-300">{data.unlocked_count}<span className="text-2xl text-muted-foreground">/{data.total}</span></div>
          <div className="flex-1">
            <div className="text-sm font-medium mb-1">Milestones unlocked</div>
            <div className="h-2 rounded-full bg-secondary/60 overflow-hidden"><div className="h-full bg-gradient-to-r from-purple-500 to-amber-400" style={{ width: `${pct}%` }} /></div>
          </div>
        </div>
      </GlassCard>

      {data.unlocked?.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Unlocked ({data.unlocked_count})</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">{data.unlocked.map(a => {
            const Icon = ICONS[a.icon] || Trophy
            return (
              <GlassCard key={a.key} className="p-4 border-emerald-500/30">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 grid place-items-center"><Icon className="w-5 h-5 text-emerald-300" /></div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap"><div className="font-semibold">{a.name}</div><Badge className={TIER_COLOR[a.tier]}>{a.tier}</Badge></div>
                    <div className="text-xs text-muted-foreground leading-relaxed">{a.why}</div>
                  </div>
                </div>
              </GlassCard>
            )
          })}</div>
        </section>
      )}

      {data.locked?.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Locked ({data.locked.length})</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">{data.locked.map(a => {
            const Icon = ICONS[a.icon] || Lock
            return (
              <GlassCard key={a.key} className="p-4 opacity-70">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-secondary/60 grid place-items-center relative"><Icon className="w-5 h-5 text-muted-foreground" /><Lock className="absolute -bottom-1 -right-1 w-3 h-3 text-muted-foreground" /></div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap"><div className="font-semibold">{a.name}</div><Badge className={TIER_COLOR[a.tier]}>{a.tier}</Badge></div>
                    <div className="text-xs text-muted-foreground leading-relaxed">{a.why}</div>
                  </div>
                </div>
              </GlassCard>
            )
          })}</div>
        </section>
      )}
      </div>
    </Room>
  )
}
