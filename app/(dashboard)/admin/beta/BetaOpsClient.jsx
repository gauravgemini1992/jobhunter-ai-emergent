'use client'
// v3.9.0 — Beta Operations Mission Control (client).
// Renders KPI grid, funnel, feature adoption, feedback stream. All from existing APIs.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { Room, RoomHeader, Panel, ScoreRing } from '@/packages/ui/os/Room'
import { Users, Zap, TrendingUp, MessageSquare, FileText, Shield, Send, Star, Heart, Sparkles, Rocket, Bug } from 'lucide-react'

async function safeGet(url) {
  try { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) return null; return await r.json() } catch { return null }
}

function Kpi({ icon: Icon, label, value, hint, tone = 'gold' }) {
  const accent = tone === 'purple' ? 'text-secondary' : tone === 'cyan' ? 'text-cyan-300' : tone === 'emerald' ? 'text-emerald-300' : 'text-primary'
  const ring = tone === 'purple' ? 'border-secondary/25 bg-secondary/10' : tone === 'cyan' ? 'border-cyan-300/25 bg-cyan-300/10' : tone === 'emerald' ? 'border-emerald-300/25 bg-emerald-300/10' : 'border-primary/25 bg-primary/10'
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass rounded-2xl p-4 relative overflow-hidden">
      <div className="flex items-start justify-between">
        <div className={`grid h-9 w-9 place-items-center rounded-2xl border ${ring}`}><Icon className={`h-4 w-4 ${accent}`} /></div>
        <div className="font-display text-3xl tabular-nums text-foreground/95">{value ?? '—'}</div>
      </div>
      <div className="mt-3 text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{label}</div>
      {hint && <div className="mt-0.5 text-[11px] text-muted-foreground/85">{hint}</div>}
    </motion.div>
  )
}

export function BetaOpsClient() {
  const [data, setData] = useState({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => {
      const [ov, feedback, waitlist] = await Promise.all([
        safeGet('/api/admin/overview'),
        safeGet('/api/admin/feedback?limit=8'),
        safeGet('/api/admin/beta/waitlist?limit=8'),
      ])
      // Derive Career Health average and feature adoption from overview when available
      const health = ov?.health_average || null
      const feat = ov?.feature_adoption || null
      setData({ ov, feedback, waitlist, health, feat })
      setLoading(false)
    })()
  }, [])

  const ov = data.ov || {}
  const funnel = ov.funnel || {
    visitors:     ov.visitors ?? '—',
    demo_starts:  ov.demo_starts ?? '—',
    demo_completions: ov.demo_completions ?? '—',
    signups:      ov.signups ?? '—',
    activated:    ov.activated ?? '—',
  }

  return (
    <Room tone="admin">
      <RoomHeader
        chapterN="☉"
        chapterTitle="Beta Ops"
        title="Mission"
        emphasis="Control."
        narrator={loading ? 'Composing operations feed…' : `${ov.users ?? 0} users · ${ov.active_today ?? 0} active today · Career Health avg ${data.health?.average ?? '—'}`}
        tone="gold"
        actions={<Link href="/admin" prefetch={false} className="inline-flex items-center gap-1.5 rounded-full glass border-primary/25 px-3 py-1.5 text-[11px] uppercase tracking-[0.22em] text-primary hover:border-primary/50 transition">Admin →</Link>}
      />

      {/* Row 1 — core user KPIs */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4 mb-8">
        <Kpi icon={Users}     label="Total users"       value={ov.users}          hint="All-time signups" />
        <Kpi icon={Zap}       label="Active today"      value={ov.active_today}   hint="Signed-in ≤ 24h" tone="purple" />
        <Kpi icon={TrendingUp}label="Returning"         value={ov.returning}      hint="≥ 2 sessions this week" tone="cyan" />
        <Kpi icon={Rocket}    label="Demo completions"  value={ov.demo_completions} hint="Reached demo end-CTA" tone="emerald" />
      </div>

      {/* Row 2 — platform activity */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4 lg:grid-cols-6 mb-8">
        <Kpi icon={FileText}     label="Resumes"    value={ov.resumes}          />
        <Kpi icon={Shield}       label="ATS reports" value={ov.ats_reports}     />
        <Kpi icon={Sparkles}     label="Rewrites"    value={ov.rewrites}        tone="purple" />
        <Kpi icon={MessageSquare}label="Interviews"  value={ov.interviews}     tone="purple" />
        <Kpi icon={Send}         label="Applications" value={ov.applications}  tone="cyan" />
        <Kpi icon={Star}         label="Offers"      value={ov.offers}          />
      </div>

      {/* Row 3 — signals + funnel */}
      <div className="grid gap-4 lg:grid-cols-[1fr_1fr] mb-8">
        <Panel title="Career Health average" subtitle="Across active users · rolling 7-day">
          <div className="flex items-center gap-6">
            <ScoreRing value={Number(data.health?.average) || 0} size={110} thickness={10} color="#F5C97B" />
            <div className="flex-1">
              <div className="font-display text-3xl text-gold-gradient tabular-nums">{data.health?.average ?? '—'}<span className="text-lg text-primary/60">%</span></div>
              <div className="mt-1 text-[12px] text-muted-foreground">{data.health?.n ?? 0} users measured</div>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full glass border-primary/25 px-3 py-1 text-[11px]">Median {data.health?.median ?? '—'}</span>
                <span className="inline-flex items-center gap-1.5 rounded-full glass border-secondary/25 px-3 py-1 text-[11px]">p90 {data.health?.p90 ?? '—'}</span>
              </div>
            </div>
          </div>
        </Panel>

        <Panel title="Conversion funnel" subtitle="Visitor → Activated user">
          <div className="space-y-2">
            {[
              { l: 'Visitors',        v: funnel.visitors,        c: '#F5C97B' },
              { l: 'Demo starts',     v: funnel.demo_starts,     c: '#F5C97B' },
              { l: 'Demo completions',v: funnel.demo_completions,c: '#A88BFA' },
              { l: 'Signups',         v: funnel.signups,         c: '#4CC9F0' },
              { l: 'Activated',       v: funnel.activated,       c: '#7CD9A5' },
            ].map((r, i, arr) => {
              const max = Number(arr[0].v) || 1
              const pct = Math.max(6, Math.min(100, (Number(r.v) || 0) / max * 100))
              return (
                <div key={r.l}>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="uppercase tracking-[0.22em] text-muted-foreground">{r.l}</span>
                    <span className="font-display text-lg tabular-nums text-foreground/95">{r.v ?? '—'}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${r.c}, ${r.c}80)` }} />
                  </div>
                </div>
              )
            })}
          </div>
        </Panel>
      </div>

      {/* Row 4 — Feedback + NPS + Waitlist */}
      <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        <Panel title="Recent feedback" subtitle={`${data.feedback?.total ?? 0} total · NPS ${data.feedback?.nps ?? '—'}`}>
          <div className="space-y-2">
            {(data.feedback?.items || []).slice(0, 8).map((f, i) => (
              <div key={i} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.22em] text-primary/80">
                    {f.kind === 'bug' ? <Bug className="h-3 w-3" /> : <MessageSquare className="h-3 w-3" />} {f.kind || 'general'}
                  </div>
                  <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{f.rating != null ? `NPS ${f.rating}` : (f.created_at ? new Date(f.created_at).toLocaleDateString() : '')}</span>
                </div>
                <div className="mt-1.5 text-[12.5px] text-foreground/85 line-clamp-2">{f.text || <span className="text-muted-foreground italic">(no text)</span>}</div>
              </div>
            ))}
            {(!data.feedback?.items || data.feedback.items.length === 0) && (
              <div className="text-[12px] text-muted-foreground text-center py-6">No feedback yet.</div>
            )}
          </div>
        </Panel>
        <Panel title="Waitlist" subtitle={`${data.waitlist?.total ?? 0} total · last ${data.waitlist?.items?.length ?? 0}`}>
          <div className="space-y-1.5">
            {(data.waitlist?.items || []).slice(0, 8).map((w, i) => (
              <div key={i} className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                <span className="text-[12px] truncate">{w.email}</span>
                <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{w.created_at ? new Date(w.created_at).toLocaleDateString() : ''}</span>
              </div>
            ))}
            {(!data.waitlist?.items || data.waitlist.items.length === 0) && (
              <div className="text-[12px] text-muted-foreground text-center py-6">No waitlist entries yet.</div>
            )}
          </div>
        </Panel>
      </div>

      {/* Row 5 — Feature adoption */}
      <div className="mt-8">
        <Panel title="Feature adoption" subtitle="% of active users engaging in the last 7 days">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { l: 'Resume',       k: 'resume',       c: '#F5C97B' },
              { l: 'ATS',          k: 'ats',          c: '#F5C97B' },
              { l: 'Career/Coach', k: 'career',       c: '#A88BFA' },
              { l: 'Interview',    k: 'interview',    c: '#A88BFA' },
              { l: 'Applications', k: 'applications', c: '#4CC9F0' },
              { l: 'Offers',       k: 'offers',       c: '#F5C97B' },
              { l: 'Demo',         k: 'demo',         c: '#7CD9A5' },
              { l: 'Copilot',      k: 'copilot',      c: '#F5C97B' },
            ].map((f) => (
              <div key={f.k} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3 py-3">
                <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{f.l}</div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="font-display text-xl tabular-nums">{data.feat?.[f.k] ?? '—'}</span>
                  <span className="text-[10px] text-muted-foreground">%</span>
                </div>
                <div className="mt-2 h-1 rounded-full bg-white/[0.05] overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${Number(data.feat?.[f.k]) || 0}%`, background: f.c }} />
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </Room>
  )
}
