'use client'
// v3.1.8 — Offer Intelligence & Negotiation Platform: Offer detail workspace.
//
// Backend has existed since the "Backend-only sprint"
// (docs/v3.1.8-offer-intelligence.md) — this wires every existing endpoint
// to a real screen for the first time. Compensation + Readiness are
// deterministic and zero-AI-cost, so they auto-load on open. Negotiation and
// Decision Support both call the LLM (services/offers/negotiation.service.js,
// decision.service.js) — those stay button-gated, mirroring how every other
// AI-calling surface in this app (Resume Intelligence rewrites, interview
// question generation) avoids firing AI on page load. Both degrade honestly:
// if the AI call itself fails (e.g. no provider credentials), `llm_used`
// comes back false and the panel says so instead of pretending it worked.
import { useEffect, useState, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Progress } from '@/components/ui/progress'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import {
  ArrowLeft, Trash2, Building2, ExternalLink, Plus, AlertCircle, CheckCircle2,
  XCircle, Info, Sparkles, MessageSquareText,
} from 'lucide-react'
import { toast } from 'sonner'
import { planRefusalMessage } from '@/lib/billing/limit-error'
import { Room, RoomHeader, Panel, ScoreRing } from '@/packages/ui/os/Room'
import { formatMoney, timeAgo } from '@/packages/utils/format'

const STATUS_BADGE = {
  received: 'border-sky-400/30 text-sky-300',
  reviewing: 'border-amber-400/30 text-amber-300',
  negotiating: 'border-purple-400/30 text-purple-300',
  accepted: 'border-emerald-400/30 text-emerald-300',
  declined: 'border-red-400/30 text-red-300',
  withdrawn: 'border-neutral-400/30 text-neutral-300',
  expired: 'border-neutral-500/30 text-neutral-400',
}

const DIMENSION_LABELS = {
  offer_fit: 'Offer Fit', career_fit: 'Career Fit', financial_fit: 'Financial Fit',
  growth_potential: 'Growth Potential', skill_alignment: 'Skill Alignment', long_term_value: 'Long-Term Value',
}

const RECOMMENDATION_LABEL = {
  accept: 'Accept', accept_with_negotiation: 'Accept — after negotiating',
  negotiate_and_decide: 'Negotiate, then decide', lean_decline: 'Lean toward declining',
}

const DEFAULT_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'SGD', 'AED']
const DEFAULT_STATUSES = ['received', 'reviewing', 'negotiating', 'accepted', 'declined', 'withdrawn', 'expired']
const DEFAULT_EMPLOYMENT_TYPES = ['full_time', 'contract', 'part_time', 'intern', 'consultant']
const DEFAULT_WORK_MODELS = ['onsite', 'hybrid', 'remote']

function toDateInput(iso) { if (!iso) return ''; try { return new Date(iso).toISOString().slice(0, 10) } catch { return '' } }
function num(v) { return (v === '' || v == null) ? 0 : Number(v) || 0 }

function emptyForm() {
  return {
    level: '', location: '', country: 'IN', employment_type: 'full_time', work_model: 'onsite', currency: 'INR',
    offer_date: '', joining_date: '', expiry_date: '',
    base_annual: '', bonus_annual: '', variable_pay_annual: '', equity_total_value: '', equity_vesting_years: '4',
    joining_bonus_one_time: '', retention_bonus_one_time: '',
    medical_insurance: false, life_insurance: false, disability_insurance: false, relocation_covered: false,
    retirement_match_pct: '', wellness_stipend_annual: '', learning_stipend_annual: '',
    annual_leave_days: '', sick_leave_days: '', parental_leave_weeks: '', sabbatical_weeks: '', unlimited_pto: false,
    resumeId: '', atsReportId: '',
  }
}

export default function OfferDetailPage() {
  const { id } = useParams()
  const router = useRouter()

  const [offer, setOffer] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)

  const [comp, setComp] = useState(null)
  const [compLoading, setCompLoading] = useState(false)
  const [readiness, setReadiness] = useState(null)
  const [readinessLoading, setReadinessLoading] = useState(false)

  const [negotiation, setNegotiation] = useState(null)
  const [negotiationLoading, setNegotiationLoading] = useState(false)
  const [negTone, setNegTone] = useState('professional')
  const [negTarget, setNegTarget] = useState('')
  const [negCompeting, setNegCompeting] = useState(new Set())

  const [decision, setDecision] = useState(null)
  const [decisionLoading, setDecisionLoading] = useState(false)
  const [currentSalary, setCurrentSalary] = useState('')
  const [decisionTarget, setDecisionTarget] = useState('')

  const [otherOffers, setOtherOffers] = useState([])
  const [resumes, setResumes] = useState([])
  const [atsReports, setAtsReports] = useState([])

  const [noteText, setNoteText] = useState('')
  const [addingNote, setAddingNote] = useState(false)

  const [editOpen, setEditOpen] = useState(false)
  const [form, setForm] = useState(emptyForm())
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const r = await fetch(`/api/offers/${id}`)
      if (r.status === 404) { setNotFound(true); return }
      const d = await r.json().catch(() => null)
      setOffer(d)
      if (!cfg) { const cr = await fetch('/api/offers/config'); setCfg(await cr.json().catch(() => null)) }
    } catch {
      toast.error('Could not load this offer')
    } finally { setLoading(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => { if (id) load() }, [id, load])

  useEffect(() => {
    fetch('/api/offers').then(r => r.json()).then(d => setOtherOffers((d.items || []).filter(o => o.id !== id))).catch(() => {})
    fetch('/api/resume/list').then(r => r.json()).then(d => setResumes(d.items || [])).catch(() => {})
    fetch('/api/ats/list').then(r => r.json()).then(d => setAtsReports(d.items || [])).catch(() => {})
  }, [id])

  const refreshAnalysis = useCallback(() => {
    setCompLoading(true)
    fetch(`/api/offers/${id}/compensation`, { method: 'POST' })
      .then(r => r.ok ? r.json() : null).then(setComp).finally(() => setCompLoading(false))
    setReadinessLoading(true)
    fetch(`/api/offers/${id}/readiness`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) })
      .then(r => r.ok ? r.json() : null).then(setReadiness).finally(() => setReadinessLoading(false))
  }, [id])

  // Deterministic, zero-AI-cost analyses auto-load exactly once per offer.
  useEffect(() => { if (offer?.id) refreshAnalysis() }, [offer?.id, refreshAnalysis])

  const statusLabels = cfg?.status_labels || {}
  const statuses = cfg?.statuses?.length ? cfg.statuses : DEFAULT_STATUSES
  const employmentTypes = cfg?.employment_types?.length ? cfg.employment_types : DEFAULT_EMPLOYMENT_TYPES
  const workModels = cfg?.work_models?.length ? cfg.work_models : DEFAULT_WORK_MODELS
  const currencies = cfg?.fx_rates ? Object.keys(cfg.fx_rates) : DEFAULT_CURRENCIES

  const changeStatus = async (status) => {
    const r = await fetch(`/api/offers/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })
    if (r.ok) { toast.success(`Status → ${statusLabels[status] || status}`); load() } else { const d = await r.json().catch(() => null); toast.error(planRefusalMessage(d, r.status) || 'Could not update status') }
  }

  const del = async () => {
    if (!confirm('Delete this offer? This cannot be undone.')) return
    const r = await fetch(`/api/offers/${id}`, { method: 'DELETE' })
    if (!r.ok) { const d = await r.json().catch(() => null); toast.error(planRefusalMessage(d, r.status) || 'Could not delete this offer'); return }
    toast.success('Offer deleted')
    router.push('/offers')
  }

  const addNote = async () => {
    if (!noteText.trim()) return
    setAddingNote(true)
    try {
      const r = await fetch(`/api/offers/${id}/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: noteText.trim() }) })
      if (r.ok) { setNoteText(''); load() } else { const d = await r.json().catch(() => ({})); toast.error(d?.error || 'Could not add note') }
    } finally { setAddingNote(false) }
  }

  const toggleCompeting = (oid) => setNegCompeting(prev => { const n = new Set(prev); n.has(oid) ? n.delete(oid) : n.add(oid); return n })

  const runNegotiation = async () => {
    setNegotiationLoading(true)
    try {
      const r = await fetch(`/api/offers/${id}/negotiation`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ competingOfferIds: [...negCompeting], targetCompensationAnnual: negTarget ? Number(negTarget) : null, tone: negTone }),
      })
      const d = await r.json().catch(() => null)
      if (!r.ok) { toast.error(d?.error || 'Could not generate negotiation guidance'); return }
      setNegotiation(d)
    } finally { setNegotiationLoading(false) }
  }

  const runDecision = async () => {
    setDecisionLoading(true)
    try {
      const r = await fetch(`/api/offers/${id}/decision`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentSalaryAnnual: currentSalary ? Number(currentSalary) : null, targetCompensationAnnual: decisionTarget ? Number(decisionTarget) : null }),
      })
      const d = await r.json().catch(() => null)
      if (!r.ok) { toast.error(d?.error || 'Could not generate decision support'); return }
      setDecision(d)
    } finally { setDecisionLoading(false) }
  }

  const openEdit = () => {
    if (!offer) return
    const c = offer.compensation || {}
    const benefits = c.benefits || {}
    const leave = c.leave || {}
    setForm({
      level: offer.level || '', location: offer.location || '', country: offer.country || 'IN',
      employment_type: offer.employment_type || 'full_time', work_model: offer.work_model || 'onsite', currency: offer.currency || 'INR',
      offer_date: toDateInput(offer.offer_date), joining_date: toDateInput(offer.joining_date), expiry_date: toDateInput(offer.expiry_date),
      base_annual: c.base_annual ?? '', bonus_annual: c.bonus_annual ?? '', variable_pay_annual: c.variable_pay_annual ?? '',
      equity_total_value: c.equity_total_value ?? '', equity_vesting_years: c.equity_vesting_years ?? 4,
      joining_bonus_one_time: c.joining_bonus_one_time ?? '', retention_bonus_one_time: c.retention_bonus_one_time ?? '',
      medical_insurance: !!benefits.medical_insurance, life_insurance: !!benefits.life_insurance, disability_insurance: !!benefits.disability_insurance,
      relocation_covered: !!benefits.relocation_covered, retirement_match_pct: benefits.retirement_match_pct ?? '',
      wellness_stipend_annual: benefits.wellness_stipend_annual ?? '', learning_stipend_annual: benefits.learning_stipend_annual ?? '',
      annual_leave_days: leave.annual_leave_days ?? '', sick_leave_days: leave.sick_leave_days ?? '',
      parental_leave_weeks: leave.parental_leave_weeks ?? '', sabbatical_weeks: leave.sabbatical_weeks ?? '', unlimited_pto: !!leave.unlimited_pto,
      resumeId: offer.links?.resumeId || '', atsReportId: offer.links?.atsReportId || '',
    })
    setEditOpen(true)
  }

  const saveEdit = async () => {
    setSaving(true)
    try {
      const compensation = {
        base_annual: num(form.base_annual), bonus_annual: num(form.bonus_annual), variable_pay_annual: num(form.variable_pay_annual),
        equity_total_value: num(form.equity_total_value), equity_vesting_years: num(form.equity_vesting_years) || 4,
        joining_bonus_one_time: num(form.joining_bonus_one_time), retention_bonus_one_time: num(form.retention_bonus_one_time),
        benefits: {
          medical_insurance: form.medical_insurance, life_insurance: form.life_insurance, disability_insurance: form.disability_insurance,
          relocation_covered: form.relocation_covered, retirement_match_pct: num(form.retirement_match_pct),
          wellness_stipend_annual: num(form.wellness_stipend_annual), learning_stipend_annual: num(form.learning_stipend_annual),
        },
        leave: {
          annual_leave_days: num(form.annual_leave_days), sick_leave_days: num(form.sick_leave_days),
          parental_leave_weeks: num(form.parental_leave_weeks), sabbatical_weeks: num(form.sabbatical_weeks), unlimited_pto: form.unlimited_pto,
        },
      }
      const patch = {
        level: form.level || null, location: form.location || null, country: form.country || 'IN',
        employment_type: form.employment_type, work_model: form.work_model, currency: form.currency,
        offer_date: form.offer_date ? new Date(form.offer_date).toISOString() : offer.offer_date,
        joining_date: form.joining_date ? new Date(form.joining_date).toISOString() : null,
        expiry_date: form.expiry_date ? new Date(form.expiry_date).toISOString() : null,
        compensation,
      }
      const r = await fetch(`/api/offers/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
      if (!r.ok) { const d = await r.json().catch(() => ({})); toast.error(d?.error || 'Could not save'); return }
      // offersService.link() only ever ADDS/overwrites non-empty values (it
      // can't clear a link) — only call it when there's a real new value.
      const links = {}
      if (form.resumeId && form.resumeId !== (offer.links?.resumeId || '')) links.resumeId = form.resumeId
      if (form.atsReportId && form.atsReportId !== (offer.links?.atsReportId || '')) links.atsReportId = form.atsReportId
      if (Object.keys(links).length > 0) {
        await fetch(`/api/offers/${id}/link`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ links }) })
      }
      toast.success('Offer updated')
      setEditOpen(false)
      await load()
      refreshAnalysis()
    } finally { setSaving(false) }
  }

  if (loading) {
    return <Room tone="offers"><p className="text-sm text-muted-foreground">Loading offer…</p></Room>
  }
  if (notFound || !offer) {
    return (
      <Room tone="offers">
        <GlassCard className="p-8 text-center max-w-md mx-auto">
          <p className="text-sm text-muted-foreground mb-4">This offer doesn&apos;t exist, or isn&apos;t yours.</p>
          <Button onClick={() => router.push('/offers')} className="rounded-xl">Back to Offers</Button>
        </GlassCard>
      </Room>
    )
  }

  return (
    <Room tone="offers">
      <div className="mb-6 flex items-center justify-between">
        <button onClick={() => router.push('/offers')} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-3.5 h-3.5" /> All offers
        </button>
        <button onClick={del} className="inline-flex items-center gap-1.5 text-xs text-red-400/70 hover:text-red-400">
          <Trash2 className="w-3.5 h-3.5" /> Delete offer
        </button>
      </div>

      <RoomHeader
        chapterN="15"
        chapterTitle="Offer Intelligence"
        title={offer.role || 'Offer'}
        emphasis={`at ${offer.company || 'this company'}.`}
        narrator={`${statusLabels[offer.status] || offer.status}${offer.location ? ' · ' + offer.location : ''}${offer.work_model ? ' · ' + offer.work_model.replace('_', ' ') : ''}`}
        tone="gold"
        actions={[
          <select key="status" value={offer.status} onChange={e => changeStatus(e.target.value)} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
            {statuses.map(s => <option key={s} value={s}>{statusLabels[s] || s}</option>)}
          </select>,
          <Button key="edit" onClick={openEdit} className="h-10 rounded-xl bg-amber-500 hover:bg-amber-600 text-black">Edit offer</Button>,
        ]}
        kpis={[
          { label: 'First-year cash', value: comp ? formatMoney(comp.totals.first_year_cash, comp.currency) : '—' },
          { label: 'Steady-state TC', value: comp ? formatMoney(comp.totals.steady_state_total_comp, comp.currency) : '—' },
          { label: 'Readiness', value: readiness ? String(readiness.overall) : '—', suffix: readiness ? '/100' : undefined, hint: readiness?.tier },
          { label: 'Expiry', value: offer.expiry_date ? new Date(offer.expiry_date).toLocaleDateString() : '—' },
        ]}
      />

      {offer.applicationId && (
        <div className="mb-6">
          <Link href={`/applications/${offer.applicationId}`} className="inline-flex items-center gap-1.5 text-xs text-cyan-300 hover:underline">
            <ExternalLink className="w-3 h-3" /> View linked application
          </Link>
        </div>
      )}

      <div className="space-y-6">
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel title="Compensation" subtitle={comp ? `Engine ${comp.engine_version} · deterministic` : undefined} tone="gold">
            {compLoading && <p className="text-xs text-muted-foreground">Analysing…</p>}
            {!compLoading && !comp && <p className="text-xs text-muted-foreground">No compensation entered yet — click Edit offer.</p>}
            {!compLoading && comp && (
              <>
                <div className="grid grid-cols-2 gap-3 mb-4">
                  <div className="rounded-2xl bg-white/[0.03] p-3">
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">First-year cash</div>
                    <div className="mt-1 font-display text-2xl">{formatMoney(comp.totals.first_year_cash, comp.currency)}</div>
                  </div>
                  <div className="rounded-2xl bg-white/[0.03] p-3">
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Steady-state TC</div>
                    <div className="mt-1 font-display text-2xl">{formatMoney(comp.totals.steady_state_total_comp, comp.currency)}</div>
                  </div>
                </div>
                <div className="space-y-1.5 text-xs mb-4">
                  <div className="flex justify-between"><span className="text-muted-foreground">Base</span><span>{formatMoney(comp.components.base_annual, comp.currency)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Bonus</span><span>{formatMoney(comp.components.bonus_annual, comp.currency)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Variable pay</span><span>{formatMoney(comp.components.variable_pay_annual, comp.currency)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Equity (annualized / {comp.components.equity_vesting_years}y)</span><span>{formatMoney(comp.components.equity_annualized, comp.currency)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Joining bonus</span><span>{formatMoney(comp.components.joining_bonus_one_time, comp.currency)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Retention bonus</span><span>{formatMoney(comp.components.retention_bonus_one_time, comp.currency)}</span></div>
                </div>
                {comp.market_positioning ? (
                  <div className="rounded-2xl border border-white/10 p-3 mb-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Market position</span>
                      <Badge variant="outline" className="text-[10px]">{comp.market_positioning.band_position?.replace(/_/g, ' ')}</Badge>
                    </div>
                    {comp.market_positioning.disclaimer && <p className="mt-1.5 text-[11px] text-muted-foreground">{comp.market_positioning.disclaimer}</p>}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-white/10 p-3 mb-4 text-[11px] text-muted-foreground flex items-center gap-2">
                    <Info className="w-3.5 h-3.5 shrink-0" /> No market dataset match yet for this role/level/country.
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {comp.benefits.medical_insurance && <Badge variant="outline" className="text-[10px]">Medical</Badge>}
                  {comp.benefits.life_insurance && <Badge variant="outline" className="text-[10px]">Life insurance</Badge>}
                  {comp.benefits.disability_insurance && <Badge variant="outline" className="text-[10px]">Disability</Badge>}
                  {comp.benefits.relocation_covered && <Badge variant="outline" className="text-[10px]">Relocation</Badge>}
                  {comp.benefits.learning_stipend > 0 && <Badge variant="outline" className="text-[10px]">Learning {formatMoney(comp.benefits.learning_stipend, comp.currency)}</Badge>}
                  {comp.benefits.wellness_stipend > 0 && <Badge variant="outline" className="text-[10px]">Wellness {formatMoney(comp.benefits.wellness_stipend, comp.currency)}</Badge>}
                  {comp.leave.unlimited_pto ? <Badge variant="outline" className="text-[10px]">Unlimited PTO</Badge> : comp.leave.annual_leave_days > 0 && <Badge variant="outline" className="text-[10px]">{comp.leave.annual_leave_days}d leave</Badge>}
                  {comp.leave.parental_leave_weeks > 0 && <Badge variant="outline" className="text-[10px]">{comp.leave.parental_leave_weeks}w parental</Badge>}
                </div>
              </>
            )}
          </Panel>

          <Panel title="Readiness — Offer Fit Score" subtitle={readiness ? 'deterministic composite' : undefined} tone="gold">
            {readinessLoading && <p className="text-xs text-muted-foreground">Scoring…</p>}
            {!readinessLoading && readiness && (
              <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start">
                <ScoreRing value={readiness.overall} label={readiness.tier} color="#F5C97B" />
                <div className="flex-1 w-full space-y-3">
                  {Object.entries(readiness.dimensions).map(([k, v]) => (
                    <div key={k}>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-muted-foreground">{DIMENSION_LABELS[k] || k}</span>
                        <span className="tabular-nums">{v.value}</span>
                      </div>
                      <Progress value={v.value} className="h-1.5" />
                    </div>
                  ))}
                  {!readiness.context.has_gap && (
                    <p className="text-[10px] text-muted-foreground pt-1 flex items-center gap-1.5"><Info className="w-3 h-3 shrink-0" />Link a resume (Edit offer) to sharpen Career Fit &amp; Skill Alignment.</p>
                  )}
                </div>
              </div>
            )}
          </Panel>
        </div>

        <Panel title="Negotiation Guidance" subtitle="AI narrative grounded in your real numbers — deterministic opportunities never fabricated" tone="gold" right={<MessageSquareText className="w-4 h-4 text-amber-300/70" />}>
          {!negotiation && (
            <div className="space-y-3">
              {otherOffers.length > 0 && (
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Compare against (optional)</div>
                  <div className="flex flex-wrap gap-2">
                    {otherOffers.map(o => (
                      <label key={o.id} className="inline-flex items-center gap-1.5 text-xs rounded-full border border-border/60 px-2.5 py-1 cursor-pointer">
                        <Checkbox checked={negCompeting.has(o.id)} onCheckedChange={() => toggleCompeting(o.id)} />
                        {o.company}
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Input value={negTarget} onChange={e => setNegTarget(e.target.value)} placeholder="Target comp (optional)" type="number" className="h-10 rounded-xl w-48" />
                <select value={negTone} onChange={e => setNegTone(e.target.value)} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
                  <option value="professional">Professional</option>
                  <option value="confident">Confident</option>
                  <option value="collaborative">Collaborative</option>
                  <option value="direct">Direct</option>
                </select>
                <Button onClick={runNegotiation} disabled={negotiationLoading} className="h-10 rounded-xl bg-amber-500 hover:bg-amber-600 text-black gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />{negotiationLoading ? 'Thinking…' : 'Get negotiation guidance'}
                </Button>
              </div>
            </div>
          )}
          {negotiation && (
            <div className="space-y-4">
              {!negotiation.llm_used && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />AI narrative unavailable right now — showing the deterministic opportunities only.
                </div>
              )}
              <div>
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Opportunities</div>
                <div className="space-y-1.5">
                  {negotiation.opportunities.map((o, i) => (
                    <div key={i} className="flex items-start gap-2 text-xs rounded-xl bg-white/[0.03] p-2.5">
                      <Badge variant="outline" className="text-[9px] shrink-0 mt-0.5">{o.priority}</Badge>
                      <div><span className="font-medium">{o.template.replace(/_/g, ' ')}</span> — <span className="text-muted-foreground">{o.reason}</span></div>
                    </div>
                  ))}
                  {negotiation.opportunities.length === 0 && <p className="text-xs text-muted-foreground">No obvious negotiation levers detected from the numbers entered.</p>}
                </div>
              </div>
              {negotiation.talking_points?.length > 0 && (
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Talking points</div>
                  <div className="space-y-2">
                    {negotiation.talking_points.map((t, i) => (
                      <div key={i} className="text-xs rounded-xl bg-white/[0.03] p-2.5">
                        {t.opening && <p className="italic text-foreground/90">&ldquo;{t.opening}&rdquo;</p>}
                        {t.suggested_ask && <p className="mt-1 text-muted-foreground">Ask: {t.suggested_ask}</p>}
                        {t.justification && <p className="mt-0.5 text-muted-foreground">{t.justification}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {negotiation.suggested_counter_offers?.length > 0 && (
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Suggested counters</div>
                  <div className="space-y-1.5">
                    {negotiation.suggested_counter_offers.map((c, i) => (
                      <div key={i} className="text-xs rounded-xl bg-white/[0.03] p-2.5">
                        <span className="font-medium">{c.template?.replace(/_/g, ' ')}</span>{c.current && c.suggested ? `: ${c.current} → ${c.suggested}` : ''}
                        {c.rationale && <p className="mt-0.5 text-muted-foreground">{c.rationale}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {negotiation.preparation_tips?.length > 0 && (
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Preparation tips</div>
                  <ul className="text-xs text-muted-foreground list-disc pl-4 space-y-1">
                    {negotiation.preparation_tips.map((t, i) => <li key={i}>{t}</li>)}
                  </ul>
                </div>
              )}
              {negotiation.risk_assessment?.length > 0 && (
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Risks</div>
                  <div className="space-y-1.5">
                    {negotiation.risk_assessment.map((r, i) => (
                      <div key={i} className="text-xs flex items-start gap-2">
                        <Badge variant="outline" className="text-[9px] shrink-0 mt-0.5">{r.likelihood}</Badge>
                        <span>{r.risk} {r.mitigation && <span className="text-muted-foreground">— {r.mitigation}</span>}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {negotiation.disclaimer && <p className="text-[10px] text-muted-foreground italic">{negotiation.disclaimer}</p>}
              <Button size="sm" variant="outline" onClick={() => setNegotiation(null)} className="h-8 rounded-lg">Run again</Button>
            </div>
          )}
        </Panel>

        <Panel title="Decision Support" subtitle="Deterministic recommendation tier + AI narrative" tone="gold">
          {!decision && (
            <div className="flex flex-wrap gap-2">
              <Input value={currentSalary} onChange={e => setCurrentSalary(e.target.value)} placeholder="Current salary (optional)" type="number" className="h-10 rounded-xl w-48" />
              <Input value={decisionTarget} onChange={e => setDecisionTarget(e.target.value)} placeholder="Target comp (optional)" type="number" className="h-10 rounded-xl w-48" />
              <Button onClick={runDecision} disabled={decisionLoading} className="h-10 rounded-xl bg-amber-500 hover:bg-amber-600 text-black gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />{decisionLoading ? 'Thinking…' : 'Get decision support'}
              </Button>
            </div>
          )}
          {decision && (
            <div className="space-y-4">
              {!decision.llm_used && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />AI narrative unavailable right now — showing the deterministic breakdown only.
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Badge className="text-xs px-3 py-1 bg-amber-500/20 border-amber-400/30 text-amber-200">{RECOMMENDATION_LABEL[decision.recommendation_tier] || decision.recommendation_tier}</Badge>
                <span className="text-xs text-muted-foreground">Readiness {decision.readiness_overall}/100 · {decision.readiness_tier}</span>
              </div>
              {decision.final_recommendation && <p className="text-sm text-foreground/90">{decision.final_recommendation}</p>}
              {decision.why && <p className="text-xs text-muted-foreground">{decision.why}</p>}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-emerald-300/80 mb-1.5">Pros</div>
                  <div className="space-y-1">
                    {decision.pros.map((p, i) => <div key={i} className="text-xs flex items-start gap-1.5"><CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0 mt-0.5" />{DIMENSION_LABELS[p.area] || p.area?.replace(/_/g, ' ')}</div>)}
                    {decision.pros.length === 0 && <p className="text-xs text-muted-foreground">None flagged.</p>}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-red-300/80 mb-1.5">Cons</div>
                  <div className="space-y-1">
                    {decision.cons.map((c, i) => <div key={i} className="text-xs flex items-start gap-1.5"><XCircle className="w-3 h-3 text-red-400 shrink-0 mt-0.5" />{DIMENSION_LABELS[c.area] || c.area?.replace(/_/g, ' ')}</div>)}
                    {decision.cons.length === 0 && <p className="text-xs text-muted-foreground">None flagged.</p>}
                  </div>
                </div>
              </div>
              {decision.risks?.length > 0 && (
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Risks</div>
                  <div className="space-y-1">{decision.risks.map((r, i) => <div key={i} className="text-xs"><span className="text-foreground/90">{r.risk}</span>{r.mitigation && <span className="text-muted-foreground"> — {r.mitigation}</span>}</div>)}</div>
                </div>
              )}
              {decision.salary_impact?.delta != null && (
                <div className="text-xs text-muted-foreground">
                  Salary impact: {formatMoney(decision.salary_impact.current, offer.currency)} → {formatMoney(decision.salary_impact.offered, offer.currency)}
                  {decision.salary_impact.delta_pct != null && ` (${(decision.salary_impact.delta_pct * 100).toFixed(1)}%)`}
                </div>
              )}
              {decision.caveats?.length > 0 && (
                <ul className="text-[11px] text-muted-foreground list-disc pl-4 space-y-0.5">{decision.caveats.map((c, i) => <li key={i}>{c}</li>)}</ul>
              )}
              <Button size="sm" variant="outline" onClick={() => setDecision(null)} className="h-8 rounded-lg">Run again</Button>
            </div>
          )}
        </Panel>

        <Panel title="Notes" tone="gold">
          <div className="space-y-2 mb-3 max-h-56 overflow-y-auto">
            {(offer.notes || []).slice().reverse().map(n => (
              <div key={n.id} className="text-xs rounded-xl bg-white/[0.03] p-2.5">
                <p className="text-foreground/90 whitespace-pre-wrap">{n.text}</p>
                <p className="mt-1 text-[10px] text-muted-foreground">{timeAgo(n.at)}</p>
              </div>
            ))}
            {(!offer.notes || offer.notes.length === 0) && <p className="text-xs text-muted-foreground">No notes yet.</p>}
          </div>
          <div className="flex gap-2">
            <Textarea value={noteText} onChange={e => setNoteText(e.target.value)} placeholder="Add a note…" className="text-sm min-h-[40px]" />
            <Button onClick={addNote} disabled={addingNote || !noteText.trim()} className="h-10 rounded-xl bg-amber-500 hover:bg-amber-600 text-black shrink-0"><Plus className="w-4 h-4" /></Button>
          </div>
        </Panel>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Edit offer</DialogTitle></DialogHeader>
          <div className="space-y-5">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">Basics</div>
              <div className="grid grid-cols-2 gap-3">
                <div><Label className="text-xs">Level</Label><Input value={form.level} onChange={e => setForm(f => ({ ...f, level: e.target.value }))} placeholder="e.g. L5, Senior" className="mt-1" /></div>
                <div><Label className="text-xs">Location</Label><Input value={form.location} onChange={e => setForm(f => ({ ...f, location: e.target.value }))} placeholder="e.g. Bengaluru" className="mt-1" /></div>
                <div><Label className="text-xs">Country</Label><Input value={form.country} onChange={e => setForm(f => ({ ...f, country: e.target.value }))} placeholder="IN" className="mt-1" /></div>
                <div>
                  <Label className="text-xs">Currency</Label>
                  <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))} className="mt-1 h-10 w-full rounded-md bg-secondary/60 border border-border/60 px-3 text-sm">
                    {currencies.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <Label className="text-xs">Employment type</Label>
                  <select value={form.employment_type} onChange={e => setForm(f => ({ ...f, employment_type: e.target.value }))} className="mt-1 h-10 w-full rounded-md bg-secondary/60 border border-border/60 px-3 text-sm">
                    {employmentTypes.map(t => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
                  </select>
                </div>
                <div>
                  <Label className="text-xs">Work model</Label>
                  <select value={form.work_model} onChange={e => setForm(f => ({ ...f, work_model: e.target.value }))} className="mt-1 h-10 w-full rounded-md bg-secondary/60 border border-border/60 px-3 text-sm">
                    {workModels.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div><Label className="text-xs">Offer date</Label><Input type="date" value={form.offer_date} onChange={e => setForm(f => ({ ...f, offer_date: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Joining date</Label><Input type="date" value={form.joining_date} onChange={e => setForm(f => ({ ...f, joining_date: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Expiry date</Label><Input type="date" value={form.expiry_date} onChange={e => setForm(f => ({ ...f, expiry_date: e.target.value }))} className="mt-1" /></div>
              </div>
            </div>

            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">Compensation (annual, in {form.currency})</div>
              <div className="grid grid-cols-2 gap-3">
                <div><Label className="text-xs">Base</Label><Input type="number" value={form.base_annual} onChange={e => setForm(f => ({ ...f, base_annual: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Bonus</Label><Input type="number" value={form.bonus_annual} onChange={e => setForm(f => ({ ...f, bonus_annual: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Variable pay</Label><Input type="number" value={form.variable_pay_annual} onChange={e => setForm(f => ({ ...f, variable_pay_annual: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Equity total value</Label><Input type="number" value={form.equity_total_value} onChange={e => setForm(f => ({ ...f, equity_total_value: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Equity vesting (years)</Label><Input type="number" value={form.equity_vesting_years} onChange={e => setForm(f => ({ ...f, equity_vesting_years: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Joining bonus (one-time)</Label><Input type="number" value={form.joining_bonus_one_time} onChange={e => setForm(f => ({ ...f, joining_bonus_one_time: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Retention bonus (one-time)</Label><Input type="number" value={form.retention_bonus_one_time} onChange={e => setForm(f => ({ ...f, retention_bonus_one_time: e.target.value }))} className="mt-1" /></div>
              </div>
            </div>

            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">Benefits</div>
              <div className="grid grid-cols-2 gap-2 mb-3">
                {[['medical_insurance', 'Medical insurance'], ['life_insurance', 'Life insurance'], ['disability_insurance', 'Disability insurance'], ['relocation_covered', 'Relocation covered']].map(([k, label]) => (
                  <label key={k} className="inline-flex items-center gap-2 text-sm"><Checkbox checked={form[k]} onCheckedChange={v => setForm(f => ({ ...f, [k]: !!v }))} />{label}</label>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div><Label className="text-xs">Retirement match %</Label><Input type="number" value={form.retirement_match_pct} onChange={e => setForm(f => ({ ...f, retirement_match_pct: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Wellness stipend/yr</Label><Input type="number" value={form.wellness_stipend_annual} onChange={e => setForm(f => ({ ...f, wellness_stipend_annual: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Learning stipend/yr</Label><Input type="number" value={form.learning_stipend_annual} onChange={e => setForm(f => ({ ...f, learning_stipend_annual: e.target.value }))} className="mt-1" /></div>
              </div>
            </div>

            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">Leave</div>
              <label className="inline-flex items-center gap-2 text-sm mb-2"><Checkbox checked={form.unlimited_pto} onCheckedChange={v => setForm(f => ({ ...f, unlimited_pto: !!v }))} />Unlimited PTO</label>
              <div className="grid grid-cols-3 gap-3">
                <div><Label className="text-xs">Annual leave (days)</Label><Input type="number" value={form.annual_leave_days} onChange={e => setForm(f => ({ ...f, annual_leave_days: e.target.value }))} className="mt-1" disabled={form.unlimited_pto} /></div>
                <div><Label className="text-xs">Sick leave (days)</Label><Input type="number" value={form.sick_leave_days} onChange={e => setForm(f => ({ ...f, sick_leave_days: e.target.value }))} className="mt-1" /></div>
                <div><Label className="text-xs">Parental leave (weeks)</Label><Input type="number" value={form.parental_leave_weeks} onChange={e => setForm(f => ({ ...f, parental_leave_weeks: e.target.value }))} className="mt-1" /></div>
              </div>
            </div>

            <div>
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">Linked resume &amp; ATS report</div>
              <p className="text-[11px] text-muted-foreground mb-1.5">Sharpens Career Fit, Skill Alignment and market-positioning accuracy. Once set here, a link can&apos;t be cleared from this form — only replaced with another.</p>
              <div className="grid grid-cols-2 gap-3">
                <select value={form.resumeId} onChange={e => setForm(f => ({ ...f, resumeId: e.target.value }))} className="h-10 rounded-md bg-secondary/60 border border-border/60 px-3 text-sm">
                  <option value="">— No resume linked —</option>
                  {resumes.map(r => <option key={r.id} value={r.id}>{r.job_title || r.file_name || r.id}</option>)}
                </select>
                <select value={form.atsReportId} onChange={e => setForm(f => ({ ...f, atsReportId: e.target.value }))} className="h-10 rounded-md bg-secondary/60 border border-border/60 px-3 text-sm">
                  <option value="">— No ATS report linked —</option>
                  {atsReports.map(a => <option key={a.id} value={a.id}>{a.job_title || a.id}</option>)}
                </select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button onClick={saveEdit} disabled={saving} className="bg-amber-500 hover:bg-amber-600 text-black">{saving ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Room>
  )
}
