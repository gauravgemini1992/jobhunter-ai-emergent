'use client'
// v3.1.8 — Offer Intelligence & Negotiation Platform: multi-offer comparison.
//
// Reached only from the Offers list (checkbox-select two or more, then
// "Compare") — never linked to directly. Every score here is deterministic
// (services/offers/comparison.service.js has zero LLM calls); this page only
// visualises what POST /api/offers/compare already computes. Matches the
// existing `useSearchParams()`-without-Suspense convention already used by
// app/(dashboard)/jobs/page.jsx and app/(dashboard)/ats/page.jsx.
import { useEffect, useState } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { ArrowLeft, Trophy, ExternalLink } from 'lucide-react'
import { Room, RoomHeader, Panel } from '@/packages/ui/os/Room'
import { formatMoney } from '@/packages/utils/format'

const DIMENSION_LABELS = {
  compensation: 'Compensation', career_growth: 'Career Growth', learning_opportunity: 'Learning Opportunity',
  work_life_balance: 'Work-Life Balance', role_alignment: 'Role Alignment', skill_growth: 'Skill Growth',
  commute_location: 'Commute / Location', remote_flexibility: 'Remote Flexibility',
}

export default function CompareOffersPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const ids = (searchParams?.get('ids') || '').split(',').filter(Boolean)

  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [target, setTarget] = useState('')
  const [offersById, setOffersById] = useState({})

  const runCompare = async () => {
    setLoading(true); setError('')
    try {
      const r = await fetch('/api/offers/compare', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offerIds: ids, targetCompensationAnnual: target ? Number(target) : null }),
      })
      const d = await r.json().catch(() => null)
      if (!r.ok) { setError(d?.error || 'Could not compare these offers'); setResult(null); return }
      setResult(d)
    } catch {
      setError('Could not compare these offers')
    } finally { setLoading(false) }
  }

  useEffect(() => {
    if (ids.length < 2) { setLoading(false); setError('Select at least two offers on the Offers page to compare.'); return }
    runCompare()
    fetch('/api/offers').then(r => r.json()).then(d => {
      const map = {}
      for (const o of (d.items || [])) map[o.id] = o
      setOffersById(map)
    }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const dims = result ? Object.keys(result.weights || {}) : []

  return (
    <Room tone="offers">
      <div className="mb-6">
        <button onClick={() => router.push('/offers')} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-3.5 h-3.5" /> All offers
        </button>
      </div>

      <RoomHeader
        chapterN="15"
        chapterTitle="Offer Intelligence"
        title="Offers,"
        emphasis="side by side."
        narrator={ids.length >= 2 ? `Comparing ${ids.length} offers across ${dims.length || 8} weighted dimensions` : 'Nothing selected to compare'}
        tone="gold"
      />

      {error && (
        <GlassCard className="p-8 text-center max-w-md mx-auto">
          <p className="text-sm text-muted-foreground mb-4">{error}</p>
          <Button onClick={() => router.push('/offers')} className="rounded-xl">Back to Offers</Button>
        </GlassCard>
      )}

      {!error && (
        <div className="space-y-6">
          <GlassCard className="p-3 flex flex-wrap items-center gap-2">
            <Input value={target} onChange={e => setTarget(e.target.value)} placeholder="Target compensation (optional)" type="number" className="h-10 rounded-xl w-56" />
            <Button onClick={runCompare} disabled={loading} variant="outline" className="h-10 rounded-xl">{loading ? 'Comparing…' : 'Re-run comparison'}</Button>
          </GlassCard>

          {loading && <p className="text-xs text-muted-foreground">Comparing…</p>}

          {!loading && result && (
            <>
              <div className={`grid gap-4 ${result.offers.length === 2 ? 'md:grid-cols-2' : result.offers.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2 lg:grid-cols-4'}`}>
                {result.offers.map(o => {
                  const isRecommended = o.offer_id === result.recommended_offer_id
                  const rank = result.overall_rank[o.offer_id]
                  const meta = offersById[o.offer_id]
                  return (
                    <Panel key={o.offer_id} tone="gold" className={isRecommended ? 'ring-1 ring-amber-400/50' : ''}>
                      <div className="flex items-start justify-between mb-2 gap-2">
                        <div className="min-w-0">
                          <div className="font-display text-lg truncate">{o.company}</div>
                          <div className="text-xs text-muted-foreground truncate">{o.role}</div>
                        </div>
                        {isRecommended && <Badge className="bg-amber-500/20 border-amber-400/30 text-amber-200 text-[10px] gap-1 shrink-0"><Trophy className="w-3 h-3" />Top pick</Badge>}
                      </div>
                      <div className="flex items-baseline gap-2 mb-1">
                        <span className="font-display text-3xl tabular-nums">{o.value}</span>
                        <span className="text-xs text-muted-foreground">overall · rank #{rank}</span>
                      </div>
                      <div className="text-xs text-muted-foreground mb-3">Readiness {o.readiness_overall}/100 · {o.readiness_tier}</div>
                      <div className="text-xs mb-3 space-y-0.5">
                        <div className="flex justify-between"><span className="text-muted-foreground">First-year cash</span><span>{formatMoney(o.totals.first_year_cash, meta?.currency)}</span></div>
                        <div className="flex justify-between"><span className="text-muted-foreground">Steady-state TC</span><span>{formatMoney(o.totals.steady_state_total_comp, meta?.currency)}</span></div>
                      </div>
                      <Link href={`/offers/${o.offer_id}`} className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline"><ExternalLink className="w-3 h-3" /> Open offer</Link>
                    </Panel>
                  )
                })}
              </div>

              <Panel title="Per-dimension breakdown" subtitle="Higher is better on every dimension · rank shown in parentheses" tone="gold">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Dimension</TableHead>
                        {result.offers.map(o => <TableHead key={o.offer_id}>{o.company}</TableHead>)}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {dims.map(dim => (
                        <TableRow key={dim}>
                          <TableCell className="text-xs text-muted-foreground">{DIMENSION_LABELS[dim] || dim}</TableCell>
                          {result.offers.map(o => {
                            const cell = o.dimensions[dim]
                            const dimRank = result.per_dimension_rank[dim]?.[o.offer_id]
                            const isBest = dimRank === 1
                            return (
                              <TableCell key={o.offer_id} className={`text-xs tabular-nums ${isBest ? 'text-emerald-300 font-medium' : ''}`}>
                                {cell?.value ?? '—'}{dimRank ? <span className="text-muted-foreground"> (#{dimRank})</span> : null}
                              </TableCell>
                            )
                          })}
                        </TableRow>
                      ))}
                      <TableRow className="border-t border-border/60">
                        <TableCell className="text-xs font-medium">Overall</TableCell>
                        {result.offers.map(o => (
                          <TableCell key={o.offer_id} className={`text-xs font-medium tabular-nums ${o.offer_id === result.recommended_offer_id ? 'text-amber-300' : ''}`}>
                            {o.value} (#{result.overall_rank[o.offer_id]})
                          </TableCell>
                        ))}
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
              </Panel>
            </>
          )}
        </div>
      )}
    </Room>
  )
}
