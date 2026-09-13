'use client'
import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { cn } from '@/packages/utils/cn'
import { TrendingDown, TrendingUp, Minus, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'

const TONES = {
  purple: 'text-purple-400 bg-purple-500/15',
  emerald: 'text-emerald-400 bg-emerald-500/15',
  sky: 'text-sky-400 bg-sky-500/15',
  amber: 'text-amber-400 bg-amber-500/15',
  red: 'text-red-400 bg-red-500/15',
  slate: 'text-slate-300 bg-slate-500/15',
}

export function AdminKpiCard({ icon: Icon, label, value, sub, tone = 'purple', trend, delay = 0, onClick }) {
  const trendIcon = trend > 0 ? TrendingUp : trend < 0 ? TrendingDown : Minus
  const TrendIcon = trendIcon
  const trendColor = trend > 0 ? 'text-emerald-400' : trend < 0 ? 'text-red-400' : 'text-muted-foreground'

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay }}>
      <GlassCard className={cn('p-4 hover:bg-background/60 transition-colors', onClick && 'cursor-pointer')} onClick={onClick}>
        <div className="flex items-start justify-between mb-2">
          <div className={cn('w-9 h-9 rounded-2xl grid place-items-center shrink-0', TONES[tone] || TONES.purple)}>
            {Icon && <Icon className="w-4 h-4" />}
          </div>
          {trend != null && (
            <div className={cn('text-[10px] flex items-center gap-1 rounded-full px-1.5 py-0.5', trendColor, 'bg-white/5')}>
              <TrendIcon className="w-3 h-3" /> {Math.abs(trend)}%
            </div>
          )}
        </div>
        <div className="text-2xl font-semibold tracking-tight leading-none">{value ?? '—'}</div>
        <div className="text-[11px] uppercase tracking-wider text-muted-foreground mt-1">{label}</div>
        {sub && <div className="text-[11px] text-muted-foreground/80 mt-1 truncate">{sub}</div>}
      </GlassCard>
    </motion.div>
  )
}

export function AdminSparkline({ data = [], color = '#a855f7', height = 40 }) {
  if (!data.length) return null
  const w = 240, h = height, pad = 4
  const nums = data.map(x => typeof x === 'number' ? x : x?.value ?? 0)
  const min = Math.min(...nums, 0), max = Math.max(...nums, 1), rng = max - min || 1
  const pts = nums.map((v, i) => {
    const x = pad + (i / Math.max(nums.length - 1, 1)) * (w - pad * 2)
    const y = h - pad - ((v - min) / rng) * (h - pad * 2)
    return `${x},${y}`
  })
  const path = `M ${pts.join(' L ')}`
  const area = `${path} L ${w - pad},${h} L ${pad},${h} Z`
  const gid = `sk-${color.replace('#', '')}-${data.length}`
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" style={{ height }}>
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.5" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function AdminSectionHeader({ title, subtitle, icon: Icon, right }) {
  return (
    <div className="flex items-start justify-between gap-4 flex-wrap">
      <div>
        <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-1 flex items-center gap-1">
          {Icon && <Icon className="w-3 h-3" />} Operations
        </div>
        <h1 className="text-2xl md:text-3xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-muted-foreground text-sm mt-1">{subtitle}</p>}
      </div>
      {right}
    </div>
  )
}

export function AdminEmptyState({ icon: Icon, title, hint }) {
  return (
    <GlassCard className="p-8 text-center">
      {Icon && <div className="w-12 h-12 rounded-3xl bg-purple-500/15 grid place-items-center mx-auto mb-2"><Icon className="w-5 h-5 text-purple-400" /></div>}
      <div className="font-semibold text-sm">{title}</div>
      {hint && <div className="text-xs text-muted-foreground mt-1">{hint}</div>}
    </GlassCard>
  )
}

// ---- Admin Config Pages (P0-10) shared primitives ----
// Both are pure presentation over the existing, already-admin-gated
// GET /api/{module}/config (read) + POST /api/admin/config (write, via
// systemConfigService.set — see services/config/system.config.service.js)
// pair. No new backend was added for these: every key edited here is one
// already read by its module's config.js via systemConfigService.get(key,
// default) — see services/interview/config.js, services/applications/config.js,
// services/offers/config.js. Writing an object value REPLACES the stored
// override wholesale (system.config.service's _cfg merge is shallow), so
// callers must always pass the complete edited object, never a partial diff.

// Editable key -> numeric-value object (rubric weights, thresholds, hours,
// multipliers, FX rates, ...). Renders one row per key with a number input,
// an optional live weight-sum badge, and a single Save button that POSTs
// the whole object to /api/admin/config under `configKey`.
export function ConfigNumberGroup({ title, description, configKey, values, onSaved, showSum = false }) {
  const [vals, setVals] = useState(() => ({ ...(values || {}) }))
  const [saving, setSaving] = useState(false)
  useEffect(() => { setVals({ ...(values || {}) }) }, [values])

  const sum = Object.values(vals).reduce((s, v) => s + (Number(v) || 0), 0)
  const sumOk = Math.abs(sum - 1) < 0.011

  const save = async () => {
    setSaving(true)
    try {
      const cleaned = Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, Number(v)]))
      if (Object.values(cleaned).some(v => !Number.isFinite(v))) throw new Error('Every value must be a number')
      const r = await fetch('/api/admin/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: configKey, value: cleaned, note: 'Edited via Admin Config UI' }),
      })
      if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error || 'Save failed')
      toast.success(`${title} saved — takes effect on the next request, no redeploy needed`)
      onSaved?.(cleaned)
    } catch (e) { toast.error(e.message) } finally { setSaving(false) }
  }

  return (
    <GlassCard className="p-4">
      <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
        <div>
          <div className="text-sm font-semibold">{title}</div>
          {description && <div className="text-[11px] text-muted-foreground mt-0.5">{description}</div>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {showSum && <Badge className={sumOk ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}>sum {sum.toFixed(2)}</Badge>}
          <Button size="sm" onClick={save} disabled={saving} className="bg-purple-500 hover:bg-purple-600 rounded-xl h-8 text-xs gap-1.5">
            <Save className="w-3 h-3" /> {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
      <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-2">
        {Object.entries(vals).map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-2 p-2 rounded-xl bg-background/40 border border-border/30">
            <code className="text-[11px] text-muted-foreground truncate" title={k}>{k}</code>
            <Input type="number" step="any" value={v} onChange={e => setVals(prev => ({ ...prev, [k]: e.target.value }))} className="h-7 w-24 text-xs bg-secondary/60 text-right shrink-0" />
          </div>
        ))}
      </div>
    </GlassCard>
  )
}

// Read-only reference chips for structural enums (stages, categories,
// statuses, ...). These are referenced by exact string throughout services
// and UI components — deliberately not freely editable from this UI; the
// file+line pointer tells an admin exactly where to add a new one safely.
export function ConfigReadOnlyList({ title, description, items = [], sourceHint }) {
  return (
    <GlassCard className="p-4">
      <div className="text-sm font-semibold">{title}</div>
      {description && <div className="text-[11px] text-muted-foreground mt-0.5 mb-3">{description}</div>}
      <div className="flex flex-wrap gap-1.5 mt-2">
        {items.map(x => <Badge key={x} variant="outline" className="text-[10px] font-mono">{x}</Badge>)}
      </div>
      {sourceHint && <div className="text-[10px] text-muted-foreground/70 mt-3">Structural — defined in <code className="bg-white/10 px-1 rounded">{sourceHint}</code>. Add a new one there, not here.</div>}
    </GlassCard>
  )
}

export function exportCsv(filename, rows) {
  if (!rows?.length) return
  const headers = Object.keys(rows[0])
  const escape = v => {
    if (v == null) return ''
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
    if (s.includes(',') || s.includes('"') || s.includes('\n')) return `"${s.replace(/"/g, '""')}"`
    return s
  }
  const csv = [headers.join(','), ...rows.map(r => headers.map(h => escape(r[h])).join(','))].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
