'use client'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Briefcase, Loader2, Plus, Trash2, Save, ArrowRight } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminSectionHeader, ConfigNumberGroup, ConfigReadOnlyList } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

// P0-10 (part 2/3) — Application Intelligence config, exposing
// services/applications/config.js's `appConfig` (v3.1.7). Reminder rules
// are the one array-shaped domain made genuinely editable here — the rest
// (stages, transitions, document kinds, timeline events) are shown as
// read-only reference because they're referenced by exact string
// throughout services/UI (STAGE_LABELS, DEFAULT_TRANSITIONS, etc.); an
// admin freely rewriting those from a raw string list, with no validation
// on the write path, could silently break the Kanban/workflow logic. The
// gap report (docs/audits/10-PLATFORM-GAP-REPORT.md, P0-10) itself frames
// this whole page as "zero new backend work" — the safe reading of that is
// exposing the tuning knobs the config file's own comments call out as
// runtime-overridable, not adding new server-side validation this pass.
const KNOWN_TYPES = ['status_review', 'recruiter_followup', 'personal_reminder', 'offer_review', 'interview_prep']

export default function ApplicationsConfigPage() {
  const [cfg, setCfg] = useState(null)
  const [loading, setLoading] = useState(true)
  const [rules, setRules] = useState([])
  const [savingRules, setSavingRules] = useState(false)
  const [draft, setDraft] = useState({ on_stage: '', type: '', hours_after: 24, message: '' })

  const load = async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/applications/config', { cache: 'no-store' })
      if (r.ok) { const d = await r.json(); setCfg(d); setRules(d.reminder_rules || []) }
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const stageOptions = useMemo(() => cfg?.stages || [], [cfg])

  const updateRule = (idx, patch) => setRules(prev => prev.map((r, i) => i === idx ? { ...r, ...patch } : r))
  const removeRule = (idx) => setRules(prev => prev.filter((_, i) => i !== idx))
  const addRule = () => {
    if (!draft.on_stage || !draft.type?.trim()) { toast.error('Stage and type are required'); return }
    setRules(prev => [...prev, { ...draft, type: draft.type.trim(), hours_after: Number(draft.hours_after) || 0 }])
    setDraft({ on_stage: '', type: '', hours_after: 24, message: '' })
  }

  const saveRules = async () => {
    setSavingRules(true)
    try {
      const cleaned = rules.map(r => ({ on_stage: r.on_stage, type: r.type, hours_after: Number(r.hours_after) || 0, message: r.message || '' }))
      const r = await fetch('/api/admin/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'application_reminder_rules', value: cleaned, note: 'Edited via Admin Config UI' }),
      })
      if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error || 'Save failed')
      toast.success('Reminder rules saved — new reminders use these immediately')
    } catch (e) { toast.error(e.message) } finally { setSavingRules(false) }
  }

  if (loading) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading applications config…</div>
  if (!cfg) return <div className="text-sm text-muted-foreground py-16 text-center">Could not load applications config.</div>

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Applications Config"
        subtitle="Stages, reminder rules and analytics thresholds behind Application Tracking. Changes apply on the next request, no redeploy."
        icon={Briefcase}
        right={<Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">{cfg.version}</Badge>}
      />

      <GlassCard className="p-4">
        <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
          <div>
            <div className="text-sm font-semibold">Reminder rules</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Fires `createFromStage()` when an application enters `on_stage`. Negative hours = before the (interview-prep) round; positive = after.</div>
          </div>
          <Button size="sm" onClick={saveRules} disabled={savingRules} className="bg-purple-500 hover:bg-purple-600 rounded-xl h-8 text-xs gap-1.5">
            <Save className="w-3 h-3" /> {savingRules ? 'Saving…' : 'Save rules'}
          </Button>
        </div>

        <div className="space-y-2">
          {rules.map((r, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-background/40 border border-border/30">
              <Badge variant="outline" className="text-[10px] font-mono shrink-0">{r.on_stage}</Badge>
              <Badge variant="outline" className="text-[10px] font-mono shrink-0">{r.type}</Badge>
              <div className="flex items-center gap-1 shrink-0">
                <Input type="number" value={r.hours_after} onChange={e => updateRule(i, { hours_after: e.target.value })} className="h-7 w-20 text-xs bg-secondary/60 text-right" title="hours_after" />
                <span className="text-[10px] text-muted-foreground">hrs</span>
              </div>
              <Input value={r.message} onChange={e => updateRule(i, { message: e.target.value })} className="h-7 flex-1 min-w-[200px] text-xs bg-secondary/60" placeholder="Reminder message" />
              <button onClick={() => removeRule(i)} className="w-7 h-7 rounded-lg grid place-items-center hover:bg-red-500/20 hover:text-red-400 shrink-0" aria-label="Remove rule"><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
          ))}
          {rules.length === 0 && <div className="text-xs text-muted-foreground text-center py-4">No reminder rules configured.</div>}
        </div>

        <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-border/30">
          <select value={draft.on_stage} onChange={e => setDraft({ ...draft, on_stage: e.target.value })} className="h-8 px-2 rounded-lg bg-secondary/60 border border-border/60 text-xs">
            <option value="">Stage…</option>
            {stageOptions.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <Input list="reminder-types" value={draft.type} onChange={e => setDraft({ ...draft, type: e.target.value })} className="h-8 w-40 text-xs bg-secondary/60" placeholder="type (e.g. offer_review)" />
          <datalist id="reminder-types">{KNOWN_TYPES.map(t => <option key={t} value={t} />)}</datalist>
          <Input type="number" value={draft.hours_after} onChange={e => setDraft({ ...draft, hours_after: e.target.value })} className="h-8 w-20 text-xs bg-secondary/60 text-right" placeholder="hrs" />
          <Input value={draft.message} onChange={e => setDraft({ ...draft, message: e.target.value })} className="h-8 flex-1 min-w-[200px] text-xs bg-secondary/60" placeholder="Message" />
          <Button size="sm" variant="outline" onClick={addRule} className="h-8 text-xs gap-1"><Plus className="w-3 h-3" /> Add rule</Button>
        </div>
      </GlassCard>

      <ConfigNumberGroup
        title="Analytics thresholds"
        description="Cutoffs applicationAnalyticsService uses to grade a user's funnel as healthy vs. flagged."
        configKey="application_analytics_thresholds"
        values={cfg.analytics_thresholds}
      />

      <div className="grid md:grid-cols-2 gap-4">
        <ConfigReadOnlyList title="Stages" description={`${cfg.stages?.length || 0} canonical stages.`} items={cfg.stages} sourceHint="services/applications/config.js — APPLICATION_STAGES" />
        <ConfigReadOnlyList title="Document kinds" items={cfg.document_kinds} sourceHint="services/applications/config.js — DOCUMENT_KINDS" />
      </div>

      <GlassCard className="p-4">
        <div className="text-sm font-semibold mb-1">Stage transitions</div>
        <div className="text-[11px] text-muted-foreground mb-3">Which stage changes isTransitionAllowed() permits. Structural — edit DEFAULT_TRANSITIONS in services/applications/config.js to change.</div>
        <div className="space-y-1.5 max-h-80 overflow-y-auto">
          {Object.entries(cfg.transitions || {}).map(([from, tos]) => (
            <div key={from} className="flex items-center gap-2 text-xs p-2 rounded-lg bg-background/40 border border-border/20">
              <Badge variant="outline" className="text-[10px] font-mono shrink-0">{from}</Badge>
              <ArrowRight className="w-3 h-3 text-muted-foreground shrink-0" />
              <div className="flex flex-wrap gap-1">{tos.length ? tos.map(t => <Badge key={t} className="text-[10px] font-mono bg-secondary/60 border-0">{t}</Badge>) : <span className="text-muted-foreground">terminal</span>}</div>
            </div>
          ))}
        </div>
      </GlassCard>
    </div>
  )
}
