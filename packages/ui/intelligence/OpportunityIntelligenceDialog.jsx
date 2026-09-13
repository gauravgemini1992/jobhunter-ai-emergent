'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { Sparkles, Loader2, Target, Shield, MessageSquare, Award, TrendingUp, AlertTriangle, CheckCircle2, ChevronRight, FileEdit, Mail, Users, X, Info } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { AIFeedbackWidget } from '@/packages/ui/feedback/AIFeedbackWidget'
import { toast } from 'sonner'
import { cn } from '@/packages/utils/cn'
import { applyButtonLabel } from '@/packages/utils/application-status'

const ACTION_STYLE = {
  apply_now:          { icon: CheckCircle2, color: 'bg-emerald-500 text-white' },
  tweak_resume_first: { icon: FileEdit,     color: 'bg-amber-500 text-white' },
  build_skill_first:  { icon: TrendingUp,   color: 'bg-purple-500 text-white' },
  save_for_later:     { icon: Info,         color: 'bg-blue-500 text-white' },
  skip:               { icon: X,            color: 'bg-red-500 text-white' },
}

// ROUND 6 FIX: job search results only carry the JD as `description_html`
// (confirmed via a live /api/jobs/search call) — there is no plain-text
// `description` field on these items. This dialog was sending an empty
// string to /api/opportunity/analyze for every job, silently degrading its
// analysis to a resume-only read with no actual job-fit signal. Found while
// testing the new "Optimize Resume for This Job" flow, which hit the exact
// same missing-field bug.
function stripHtml(html) {
  if (!html) return ''
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim()
  } catch { return html.replace(/<[^>]+>/g, ' ').trim() }
}

export function OpportunityIntelligenceDialog({ open, onOpenChange, job }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState(null)
  const [applying, setApplying] = useState(false)

  // Step 5 (Application Command Center) — the same Apply entrypoint as the
  // Jobs page's openJob(): creates/reopens the in-app application record and
  // navigates into the Workspace. This dialog's "Apply on portal" button used
  // to open job.url directly — the exact fabricated-instant-apply behavior
  // Step 5 replaces everywhere Apply can be triggered from, not only the
  // most obvious entrypoint.
  const applyToJob = async () => {
    if (!job) return
    setApplying(true)
    try {
      const r = await fetch('/api/applications/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job }) })
      const d = await r.json().catch(() => null)
      if (!r.ok || !d?.application?.id) throw new Error(d?.error || `Could not open this application (${r.status})`)
      onOpenChange(false)
      router.push(`/applications/${d.application.id}`)
    } catch (e) {
      toast.error(e.message || 'Could not open this application')
    } finally {
      setApplying(false)
    }
  }

  const analyze = async () => {
    if (!job) return
    setLoading(true); setResult(null)
    try {
      const jobDescription = stripHtml(job.description_html) || job.description || job.description_text || ''
      const r = await fetch('/api/opportunity/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job: {
          external_id: job.external_id, title: job.title, company: job.company,
          description: jobDescription, location: job.location, salary: job.salary_summary, url: job.url,
        } })
      })
      // Read body once — works for both success and failure paths.
      let d
      try { d = await r.json() } catch { d = null }
      if (!r.ok) {
        const detail = d?.error || `HTTP ${r.status}`
        const code = d?.code ? ` [${d.code}]` : ''
        // Surface enough detail so RC2.2 diagnostics can be pinpointed in prod.
        console.error('[opportunity.analyze] failed', { status: r.status, code: d?.code, error: d?.error })
        throw new Error(`${detail}${code}`)
      }
      if (!d || !d.overall_match) {
        console.error('[opportunity.analyze] empty result', d)
        throw new Error('AI returned an empty result. Please try again.')
      }
      setResult(d)
    } catch (e) { toast.error(e.message || 'Analysis failed') } finally { setLoading(false) }
  }

  const action = result?.suggested_next_action
  const ActionIcon = action ? (ACTION_STYLE[action.action]?.icon || Info) : Info

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto bg-background/95 backdrop-blur border-border/60 rounded-3xl led-ring">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <div className="w-8 h-8 rounded-xl gradient-purple grid place-items-center soft-glow"><Sparkles className="w-4 h-4 text-white" /></div>
            Opportunity Intelligence
          </DialogTitle>
        </DialogHeader>

        <div className="text-sm">
          <div className="mb-4 p-3 rounded-2xl bg-background/60 border border-border/40">
            <div className="font-semibold">{job?.title}</div>
            <div className="text-xs text-muted-foreground">{job?.company} {job?.location ? `· ${job.location}` : ''}</div>
          </div>

          {!result && !loading && (
            <div className="text-center py-8">
              <p className="text-muted-foreground text-sm mb-4">Get an AI analysis of this job against your Career Profile before you apply.</p>
              <Button onClick={analyze} className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 purple-glow"><Sparkles className="w-4 h-4" /> Analyse this Opportunity</Button>
            </div>
          )}

          {loading && (
            <div className="text-center py-10 text-muted-foreground flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Analysing this opportunity against your Career Profile…</div>
          )}

          {result && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
              {/* Overall Match */}
              <div className="grid md:grid-cols-[auto_1fr] gap-4 items-center p-4 rounded-3xl bg-gradient-to-br from-purple-500/15 to-transparent border border-purple-500/25">
                <ProgressRing value={result.overall_match?.value ?? 0} label="Match" size={110} />
                <div>
                  <Badge className="bg-purple-500 text-white border-0 mb-1 uppercase text-[10px]">{result.overall_match?.verdict}</Badge>
                  <div className="text-sm mb-1">{result.overall_match?.explanation}</div>
                </div>
              </div>

              {/* Probabilities */}
              <div className="grid grid-cols-3 gap-2">
                <ProbTile icon={Shield}        label="ATS Pass"       data={result.probabilities?.ats_pass} tone="text-sky-400" />
                <ProbTile icon={MessageSquare} label="Interview Call" data={result.probabilities?.interview_call} tone="text-purple-400" />
                <ProbTile icon={Award}         label="Offer"          data={result.probabilities?.offer} tone="text-emerald-400" />
              </div>

              {/* Suggested action */}
              {action && (
                <div className={cn('p-4 rounded-3xl border', 'bg-background/60 border-border/40')}>
                  <div className="flex items-center gap-2 mb-2">
                    <div className={cn('w-8 h-8 rounded-xl grid place-items-center', ACTION_STYLE[action.action]?.color || 'bg-purple-500 text-white')}><ActionIcon className="w-4 h-4" /></div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Suggested next action</div>
                  </div>
                  <div className="text-sm font-semibold mb-1">{(action.action || '').replace(/_/g, ' ')}</div>
                  <div className="text-xs text-muted-foreground mb-2">{action.reasoning}</div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <Badge variant="outline">Priority: {action.priority}</Badge>
                    <span className="text-muted-foreground">· Effort: {action.estimated_effort}</span>
                  </div>
                </div>
              )}

              {/* Missing skills */}
              {(result.missing_skills || []).length > 0 && (
                <Section icon={TrendingUp} title="Missing / Weak Skills" color="text-amber-400">
                  <div className="grid md:grid-cols-2 gap-2">
                    {result.missing_skills.map((s, i) => (
                      <div key={i} className="p-2.5 rounded-xl bg-background/40 border border-border/30 text-xs">
                        <div className="flex items-center gap-1 mb-1"><span className="font-semibold">{s.skill}</span>{s.critical && <Badge className="bg-red-500/20 text-red-300 border-red-500/25 text-[9px]">critical</Badge>}</div>
                        <div className="text-muted-foreground mb-1">{s.why_matters}</div>
                        <div className="text-emerald-400">→ {s.how_to_bridge}</div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">Time: {s.time_to_learn}</div>
                      </div>
                    ))}
                  </div>
                </Section>
              )}

              {/* Resume recommendation */}
              {result.resume_recommendation && (
                <Section icon={FileEdit} title="Resume Recommendation" color="text-purple-400">
                  <div className="p-3 rounded-2xl bg-background/40 border border-border/30 text-xs">
                    <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/25 mb-2">{result.resume_recommendation.verdict?.replace(/_/g, ' ')}</Badge>
                    {result.resume_recommendation.changes_needed?.length ? (<><div className="uppercase text-[10px] text-muted-foreground mb-1">Changes needed</div><ul className="list-disc pl-4 space-y-0.5 mb-2">{result.resume_recommendation.changes_needed.map((c, i) => <li key={i}>{c}</li>)}</ul></>) : null}
                    {result.resume_recommendation.keywords_to_add?.length ? <div className="mb-2"><span className="uppercase text-[10px] text-muted-foreground">Add keywords:</span> {result.resume_recommendation.keywords_to_add.join(', ')}</div> : null}
                    {result.resume_recommendation.expected_ats_boost && <div className="text-emerald-400 text-[11px]">Expected ATS boost: {result.resume_recommendation.expected_ats_boost}</div>}
                  </div>
                </Section>
              )}

              {/* Cover letter */}
              {result.cover_letter_recommendation && (
                <Section icon={Mail} title="Cover Letter Recommendation" color="text-sky-400">
                  <div className="p-3 rounded-2xl bg-background/40 border border-border/30 text-xs">
                    <div className="mb-2 flex items-center gap-2"><Badge className={result.cover_letter_recommendation.should_write ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25' : 'bg-muted text-muted-foreground'}>{result.cover_letter_recommendation.should_write ? 'Yes, write one' : 'Optional'}</Badge>{result.cover_letter_recommendation.tone && <span className="text-muted-foreground">Tone: {result.cover_letter_recommendation.tone}</span>}</div>
                    <div className="mb-1"><span className="uppercase text-[10px] text-muted-foreground">Hook:</span> {result.cover_letter_recommendation.hook_angle}</div>
                    {result.cover_letter_recommendation['3_key_points']?.length ? <ul className="list-disc pl-4 space-y-0.5">{result.cover_letter_recommendation['3_key_points'].map((p, i) => <li key={i}>{p}</li>)}</ul> : null}
                  </div>
                </Section>
              )}

              {/* Recruiter interest */}
              {result.recruiter_interest_estimate && (
                <Section icon={Users} title="Recruiter Interest" color="text-rose-400">
                  <div className="grid md:grid-cols-[auto_1fr] gap-3 items-center p-3 rounded-2xl bg-background/40 border border-border/30 text-xs">
                    <ProgressRing value={result.recruiter_interest_estimate.value} label="Est." size={72} />
                    <div>
                      <div className="mb-1">{result.recruiter_interest_estimate.reasoning}</div>
                      {result.recruiter_interest_estimate.signals?.length ? (<><div className="uppercase text-[10px] text-muted-foreground mb-1">Signals</div><ul className="list-disc pl-4 space-y-0.5">{result.recruiter_interest_estimate.signals.map((s, i) => <li key={i}>{s}</li>)}</ul></>) : null}
                    </div>
                  </div>
                </Section>
              )}

              {result.why_this_recommendation && (
                <div className="text-[11px] italic text-muted-foreground border-l-2 border-purple-500 pl-3">{result.why_this_recommendation}</div>
              )}
              <div className="text-[10px] text-muted-foreground flex items-center gap-1"><Info className="w-3 h-3" /> {result._meta?.disclaimer}</div>

              <div className="flex gap-2">
                {/* Step 6: label matches the Jobs page exactly (shared
                    packages/utils/application-status.js) — this button never
                    opened job.url directly even before Step 6, but it used to
                    always say "Apply" regardless of an already-existing
                    application, which could look like starting over. */}
                <Button onClick={applyToJob} disabled={applying} className="flex-1 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2">
                  {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronRight className="w-3.5 h-3.5" />} {applyButtonLabel(job?.application_stage)}
                </Button>
                <Button variant="outline" onClick={() => onOpenChange(false)} className="rounded-2xl">Close</Button>
              </div>

              <div className="flex justify-end pt-2 border-t border-border/30">
                <AIFeedbackWidget feature="opportunity_intelligence" refId={job?.external_id || job?.title} />
              </div>
            </motion.div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ProbTile({ icon: Icon, label, data, tone }) {
  if (!data) return null
  return (
    <div className="p-3 rounded-2xl bg-background/40 border border-border/30">
      <div className="flex items-center gap-1 mb-1"><Icon className={cn('w-3.5 h-3.5', tone)} /><span className="text-[10px] uppercase text-muted-foreground">{label}</span></div>
      <div className="text-lg font-semibold">{data.value}%</div>
      <div className="h-1 rounded-full bg-white/5 overflow-hidden my-1"><div className="h-full gradient-purple" style={{ width: `${data.value}%` }} /></div>
      <div className="text-[10px] text-muted-foreground leading-tight line-clamp-2" title={data.reasoning}>{data.reasoning}</div>
    </div>
  )
}

function Section({ icon: Icon, title, color, children }) {
  return (
    <div>
      <div className={cn('text-[10px] uppercase tracking-wider mb-2 flex items-center gap-1', color)}><Icon className="w-3 h-3" /> {title}</div>
      {children}
    </div>
  )
}
