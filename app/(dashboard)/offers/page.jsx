'use client'
// v3.1.8 — Offer Intelligence & Negotiation Platform: Offers list workspace.
//
// The backend (services/offers/*, /api/offers*) has existed since the
// "Backend-only sprint" (docs/v3.1.8-offer-intelligence.md) with zero UI —
// this is the first screen. Mirrors the Application Command Center's list
// pattern (app/(dashboard)/applications/page.jsx) for visual/structural
// consistency: same GlassCard filter bar, same Table, same NovaEmptyState
// preset pattern, same inline quick-add. Full compensation/benefits editing
// happens on the detail page (/offers/[id]) — this quick-add only requires
// what offersService.create() itself requires (company + role) plus
// currency, then routes straight into the detail page to finish the record.
import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { Plus, Trash2, ArrowUpDown, ExternalLink, Scale, Building2 } from 'lucide-react'
import { toast } from 'sonner'
import { planRefusalMessage } from '@/lib/billing/limit-error'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { NovaEmptyState, NOVA_EMPTY_PRESETS } from '@/packages/ui/nova/NovaEmptyState'
import { timeAgo, formatMoney } from '@/packages/utils/format'

const SORT_OPTIONS = [
  { code: 'newest', label: 'Newest first' },
  { code: 'oldest', label: 'Oldest first' },
  { code: 'company', label: 'Company (A–Z)' },
  { code: 'compensation', label: 'Base compensation (high→low)' },
  { code: 'expiry', label: 'Expiry (soonest)' },
]

const STATUS_BADGE = {
  received: 'border-sky-400/30 text-sky-300',
  reviewing: 'border-amber-400/30 text-amber-300',
  negotiating: 'border-purple-400/30 text-purple-300',
  accepted: 'border-emerald-400/30 text-emerald-300',
  declined: 'border-red-400/30 text-red-300',
  withdrawn: 'border-neutral-400/30 text-neutral-300',
  expired: 'border-neutral-500/30 text-neutral-400',
}

const DEFAULT_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'SGD', 'AED']

function daysUntil(iso) {
  if (!iso) return null
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000)
}

export default function OffersPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  // Deep-link support for the Application Workspace's "Add Offer" entry
  // point (app/(dashboard)/applications/[id]/page.jsx) — pre-fills the
  // quick-add form and links the new offer straight back to that
  // application, instead of leaving the user to re-type it and re-link
  // manually.
  const prefillApplicationId = searchParams?.get('applicationId') || null
  const [items, setItems] = useState([])
  const [cfg, setCfg] = useState(null)
  const [loading, setLoading] = useState(true)
  const [company, setCompany] = useState(searchParams?.get('company') || '')
  const [role, setRole] = useState(searchParams?.get('role') || '')
  const [currency, setCurrency] = useState('INR')
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [sortBy, setSortBy] = useState('newest')
  const [selected, setSelected] = useState(new Set())

  const load = async () => {
    const [offersRes, cfgRes] = await Promise.all([fetch('/api/offers'), fetch('/api/offers/config')])
    const [offersData, cfgData] = await Promise.all([offersRes.json().catch(() => ({})), cfgRes.json().catch(() => null)])
    setItems(offersData.items || [])
    setCfg(cfgData)
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  const add = async () => {
    if (!company || !role) { toast.error('Company and role required'); return }
    setAdding(true)
    try {
      const r = await fetch('/api/offers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company, role, currency, applicationId: prefillApplicationId || undefined }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { toast.error(d?.error || 'Could not add offer'); return }
      toast.success('Offer added — add compensation details next')
      router.push(`/offers/${d.id}`)
    } finally {
      setAdding(false)
    }
  }

  const del = async (id, e) => {
    e?.stopPropagation()
    if (!confirm('Delete this offer? This cannot be undone.')) return
    const r = await fetch(`/api/offers/${id}`, { method: 'DELETE' })
    if (!r.ok) { const d = await r.json().catch(() => null); toast.error(planRefusalMessage(d, r.status) || 'Could not delete this offer'); return }
    setSelected(prev => { const n = new Set(prev); n.delete(id); return n })
    load()
  }

  const open = (id) => router.push(`/offers/${id}`)

  const toggleSelect = (id, e) => {
    e?.stopPropagation()
    setSelected(prev => {
      const n = new Set(prev)
      if (n.has(id)) n.delete(id); else n.add(id)
      return n
    })
  }

  const runCompare = () => {
    if (selected.size < 2) return
    router.push(`/offers/compare?ids=${[...selected].join(',')}`)
  }

  const statusLabels = cfg?.status_labels || {}
  const statuses = cfg?.statuses?.length ? cfg.statuses : []
  const currencies = cfg?.fx_rates ? Object.keys(cfg.fx_rates) : DEFAULT_CURRENCIES

  const filtered = items.filter(o => {
    if (statusFilter && o.status !== statusFilter) return false
    if (q) {
      const hay = `${o.company || ''} ${o.role || ''}`.toLowerCase()
      if (!hay.includes(q.toLowerCase())) return false
    }
    return true
  })
  const sorted = [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'oldest': return new Date(a.createdAt || a.offer_date || 0) - new Date(b.createdAt || b.offer_date || 0)
      case 'company': return (a.company || '').localeCompare(b.company || '')
      case 'compensation': return (Number(b.compensation?.base_annual) || 0) - (Number(a.compensation?.base_annual) || 0)
      case 'expiry': {
        const da = daysUntil(a.expiry_date); const db = daysUntil(b.expiry_date)
        if (da == null && db == null) return 0
        if (da == null) return 1
        if (db == null) return -1
        return da - db
      }
      case 'newest':
      default: return new Date(b.createdAt || b.offer_date || 0) - new Date(a.createdAt || a.offer_date || 0)
    }
  })

  const activeStatuses = ['received', 'reviewing', 'negotiating']
  const highest = items.reduce((max, o) => {
    const base = Number(o.compensation?.base_annual) || 0
    return base > (max?.base || 0) ? { base, currency: o.currency || 'INR' } : max
  }, null)

  return (
    <Room tone="offers">
      <RoomHeader
        chapterN="15"
        chapterTitle="Offer Intelligence"
        title="Every offer,"
        emphasis="weighed clearly."
        narrator={`${items.length} offer${items.length === 1 ? '' : 's'} tracked · ${items.filter(o => activeStatuses.includes(o.status)).length} in play · ${items.filter(o => o.status === 'accepted').length} accepted`}
        tone="gold"
        kpis={[
          { label: 'Total offers', value: items.length },
          { label: 'In play', value: items.filter(o => activeStatuses.includes(o.status)).length },
          { label: 'Accepted', value: items.filter(o => o.status === 'accepted').length },
          { label: 'Highest base', value: highest ? formatMoney(highest.base, highest.currency) : '—' },
        ]}
      />

      <div data-nova-tour="offers-board" className="space-y-6">
        {prefillApplicationId && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-2">
            <span>Logging an offer for this application — it will link back automatically.</span>
            <button onClick={() => router.push(`/applications/${prefillApplicationId}`)} className="underline shrink-0">Back to application</button>
          </div>
        )}
        <GlassCard strong className="p-4 flex flex-col md:flex-row gap-3">
          <Input value={company} onChange={e => setCompany(e.target.value)} placeholder="Company" className="h-11 bg-secondary/60 border-border/60 rounded-2xl md:w-56" />
          <Input value={role} onChange={e => setRole(e.target.value)} placeholder="Role" className="h-11 bg-secondary/60 border-border/60 rounded-2xl flex-1" />
          <select value={currency} onChange={e => setCurrency(e.target.value)} className="h-11 rounded-2xl bg-secondary/60 border border-border/60 px-3 text-sm md:w-28">
            {currencies.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <Button onClick={add} disabled={adding} className="h-11 bg-amber-500 hover:bg-amber-600 text-black rounded-2xl gap-2 px-5"><Plus className="w-4 h-4" /> Add offer</Button>
        </GlassCard>

        {!loading && items.length === 0 && (
          <NovaEmptyState {...NOVA_EMPTY_PRESETS.no_offers} />
        )}

        {items.length > 0 && (
          <>
            <GlassCard className="p-3 flex flex-wrap items-center gap-2">
              <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search company or role…" className="h-10 rounded-xl flex-1 min-w-[180px]" />
              <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
                <option value="">All statuses</option>
                {statuses.map(s => <option key={s} value={s}>{statusLabels[s] || s}</option>)}
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <ArrowUpDown className="w-3.5 h-3.5" />
                <select value={sortBy} onChange={e => setSortBy(e.target.value)} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-2 text-sm">
                  {SORT_OPTIONS.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}
                </select>
              </label>
              <Button
                onClick={runCompare}
                disabled={selected.size < 2}
                variant="outline"
                className="h-10 rounded-xl gap-1.5 ml-auto"
                title={selected.size < 2 ? 'Select at least two offers to compare' : `Compare ${selected.size} offers`}
              >
                <Scale className="w-3.5 h-3.5" /> Compare{selected.size >= 2 ? ` (${selected.size})` : ''}
              </Button>
            </GlassCard>

            <GlassCard className="p-0 overflow-hidden">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10" />
                      <TableHead>Company</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Compensation</TableHead>
                      <TableHead>Offer date</TableHead>
                      <TableHead>Expiry</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sorted.map(o => {
                      const d = daysUntil(o.expiry_date)
                      const urgent = d != null && d <= 3
                      return (
                        <TableRow key={o.id} className="cursor-pointer hover:bg-white/5" onClick={() => open(o.id)}>
                          <TableCell onClick={e => e.stopPropagation()}>
                            <Checkbox checked={selected.has(o.id)} onCheckedChange={() => toggleSelect(o.id)} />
                          </TableCell>
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-2"><Building2 className="w-3.5 h-3.5 text-amber-300/70 shrink-0" />{o.company || '—'}</div>
                          </TableCell>
                          <TableCell>{o.role || '—'}{o.level && <span className="text-muted-foreground text-xs"> · {o.level}</span>}</TableCell>
                          <TableCell><Badge variant="outline" className={`text-[10px] ${STATUS_BADGE[o.status] || ''}`}>{statusLabels[o.status] || o.status}</Badge></TableCell>
                          <TableCell className="text-xs">
                            {o.compensation?.base_annual ? (
                              <>
                                {formatMoney(o.compensation.base_annual, o.currency)}
                                {o.compensation?.bonus_annual ? <span className="text-muted-foreground"> + bonus</span> : null}
                              </>
                            ) : <span className="text-muted-foreground">Not entered</span>}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{o.offer_date ? timeAgo(o.offer_date) : '—'}</TableCell>
                          <TableCell className="text-xs">
                            {o.expiry_date ? (
                              <span className={urgent ? 'text-red-400 font-medium' : 'text-muted-foreground'}>
                                {d < 0 ? 'Expired' : d === 0 ? 'Today' : `${d}d left`}
                              </span>
                            ) : '—'}
                          </TableCell>
                          <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1.5">
                              <Button size="sm" variant="outline" onClick={() => open(o.id)} className="h-8 rounded-lg gap-1"><ExternalLink className="w-3 h-3" />Open</Button>
                              <button onClick={(e) => del(o.id, e)} aria-label="Delete offer" className="text-red-400 opacity-40 hover:opacity-100 w-8 h-8 grid place-items-center"><Trash2 className="w-3.5 h-3.5" /></button>
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                    {sorted.length === 0 && (
                      <TableRow><TableCell colSpan={8} className="text-center text-xs text-muted-foreground py-8">No offers match these filters.</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </GlassCard>
          </>
        )}
      </div>
    </Room>
  )
}
