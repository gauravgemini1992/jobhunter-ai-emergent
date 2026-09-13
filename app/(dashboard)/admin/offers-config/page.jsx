'use client'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { DollarSign, Loader2, Plus, Trash2, Save } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminSectionHeader, ConfigNumberGroup, ConfigReadOnlyList } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

// P0-10 (part 3/3) — Offer Intelligence config, exposing
// services/offers/config.js's `offerConfig` (v3.1.8).
//
// Removal is only offered for currencies an admin added beyond the 6
// compiled-in defaults (DEFAULT_FX_RATES). system.config.service's `_cfg()`
// merge is `{...DEFAULT_FX_RATES, ...storedOverride}` — SHALLOW, key-by-key
// — so a stored override that simply omits one of these 6 keys does NOT
// suppress it: the default value re-merges straight back in on the next
// read. Offering a "remove" button on a seeded default would silently not
// do what it claims, so those 6 are edit-only (can be re-priced, e.g. to
// signal "unused" isn't representable here) and only admin-added currencies
// (which have no default to fall back to) get a working remove button.
const SEEDED_DEFAULT_CODES = ['INR', 'USD', 'EUR', 'GBP', 'SGD', 'AED']

export default function OffersConfigPage() {
  const [cfg, setCfg] = useState(null)
  const [loading, setLoading] = useState(true)
  const [fx, setFx] = useState({})
  const [savingFx, setSavingFx] = useState(false)
  const [newCcy, setNewCcy] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/offers/config', { cache: 'no-store' })
      if (r.ok) { const d = await r.json(); setCfg(d); setFx(d.fx_rates || {}) }
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const addCurrency = () => {
    const code = newCcy.trim().toUpperCase()
    if (!/^[A-Z]{3}$/.test(code)) { toast.error('Use a 3-letter currency code, e.g. JPY'); return }
    if (fx[code] != null) { toast.error(`${code} already exists`); return }
    setFx(prev => ({ ...prev, [code]: 1 }))
    setNewCcy('')
  }
  const removeCurrency = (code) => {
    if (SEEDED_DEFAULT_CODES.includes(code)) { toast.error(`${code} is a compiled-in default and can't be removed — you can still re-price it`); return }
    setFx(prev => { const n = { ...prev }; delete n[code]; return n })
  }
  const saveFx = async () => {
    setSavingFx(true)
    try {
      const cleaned = Object.fromEntries(Object.entries(fx).map(([k, v]) => [k, Number(v)]))
      if (Object.values(cleaned).some(v => !Number.isFinite(v) || v <= 0)) throw new Error('Every rate must be a positive number')
      const r = await fetch('/api/admin/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'offer_fx_rates', value: cleaned, note: 'Edited via Admin Config UI' }),
      })
      if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error || 'Save failed')
      toast.success('FX rates saved')
    } catch (e) { toast.error(e.message) } finally { setSavingFx(false) }
  }

  if (loading) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading offers config…</div>
  if (!cfg) return <div className="text-sm text-muted-foreground py-16 text-center">Could not load offers config.</div>

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Offers Config"
        subtitle="Comparison/readiness weights, financial thresholds and FX rates behind Offer Intelligence. Changes apply on the next request, no redeploy."
        icon={DollarSign}
        right={<Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">{cfg.version}</Badge>}
      />

      <ConfigNumberGroup
        title="Comparison weights"
        description="How each dimension weighs into the multi-offer comparison ranking. Should sum to 1.00."
        configKey="offer_comparison_weights"
        values={cfg.comparison_weights}
        showSum
      />

      <ConfigNumberGroup
        title="Readiness weights (Offer Fit Score)"
        description="How each dimension weighs into a single offer's Fit score. Should sum to 1.00."
        configKey="offer_readiness_weights"
        values={cfg.readiness_weights}
        showSum
      />

      <ConfigNumberGroup
        title="Financial fit thresholds"
        description="Target-vs-offer ratios used to grade financial fit (target_hit_pct = 1.00 means matching target = full score)."
        configKey="offer_financial_thresholds"
        values={cfg.financial_thresholds}
      />

      <GlassCard className="p-4">
        <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
          <div>
            <div className="text-sm font-semibold">FX rates</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Units of currency per 1 INR (the base). Used to normalize compensation across offers in different currencies — no live provider is wired up (P2 backlog item), so these are the only source of truth.</div>
          </div>
          <Button size="sm" onClick={saveFx} disabled={savingFx} className="bg-purple-500 hover:bg-purple-600 rounded-xl h-8 text-xs gap-1.5">
            <Save className="w-3 h-3" /> {savingFx ? 'Saving…' : 'Save rates'}
          </Button>
        </div>
        <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-2">
          {Object.entries(fx).map(([code, rate]) => (
            <div key={code} className="flex items-center justify-between gap-2 p-2 rounded-xl bg-background/40 border border-border/30">
              <code className="text-[11px] font-mono">{code}</code>
              <div className="flex items-center gap-1">
                <Input type="number" step="any" value={rate} onChange={e => setFx(prev => ({ ...prev, [code]: e.target.value }))} className="h-7 w-20 text-xs bg-secondary/60 text-right" />
                {!SEEDED_DEFAULT_CODES.includes(code) && (
                  <button onClick={() => removeCurrency(code)} className="w-6 h-6 rounded-lg grid place-items-center hover:bg-red-500/20 hover:text-red-400 shrink-0" aria-label={`Remove ${code}`}><Trash2 className="w-3 h-3" /></button>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 mt-3 pt-3 border-t border-border/30">
          <Input value={newCcy} onChange={e => setNewCcy(e.target.value)} className="h-8 w-28 text-xs bg-secondary/60 uppercase" placeholder="e.g. JPY" maxLength={3} />
          <Button size="sm" variant="outline" onClick={addCurrency} className="h-8 text-xs gap-1"><Plus className="w-3 h-3" /> Add currency</Button>
        </div>
      </GlassCard>

      <div className="grid md:grid-cols-3 gap-4">
        <ConfigReadOnlyList title="Statuses" items={cfg.statuses} sourceHint="services/offers/config.js — OFFER_STATUSES" />
        <ConfigReadOnlyList title="Comparison dimensions" items={cfg.comparison_dimensions} sourceHint="services/offers/config.js — COMPARISON_DIMENSIONS" />
        <ConfigReadOnlyList title="Negotiation templates" items={cfg.negotiation_templates} sourceHint="services/offers/config.js — NEGOTIATION_TEMPLATES" />
      </div>
    </div>
  )
}
