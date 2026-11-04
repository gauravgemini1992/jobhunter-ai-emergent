'use client'
import { useEffect, useState } from 'react'
import { Loader2, Sparkles, TrendingUp, AlertCircle, RefreshCw, LogIn } from 'lucide-react'
import Link from 'next/link'
import { useUser } from '@clerk/nextjs'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AIFeedback } from '@/packages/ui/feedback/AIFeedback'
import { planRefusalMessage, planUpgradeUrl } from '@/lib/billing/limit-error'

// Client-side island that fetches the AI Match Score for the signed-in user.
// Shows a sign-in prompt for anonymous visitors.
//
// Opening the page only READS a match that is already worked out (`?cached=1`). On a plan that counts it, a new match is an ATS Analysis, so it
// starts when the person asks (the "Calculate my match" button, or Recalculate). Before the plan update the server still works one out on open,
// exactly as it always did, so nothing changes for anybody until then. A refusal from the plan is said in its own words, never drawn as a card.
export function CompanyMatchCard({ companySlug, companyName }) {
  const { isSignedIn, isLoaded } = useUser()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [recomputing, setRecomputing] = useState(false)
  const [error, setError] = useState(null)
  const [needsCompute, setNeedsCompute] = useState(false)
  const [planNote, setPlanNote] = useState(null) // { message, url } when the plan said no

  // mode: 'open' (read what is stored), 'compute' (the person asked for a new match), 'force' (Recalculate)
  const load = async (mode = 'open') => {
    if (!isSignedIn) return
    setLoading(true); setError(null); setPlanNote(null)
    try {
      const qs = mode === 'force' ? '?force=1' : mode === 'open' ? '?cached=1' : ''
      const r = await fetch(`/api/company/${companySlug}/match${qs}`, { cache: 'no-store' })
      if (r.status === 401) { setError('sign_in'); return }
      const d = await r.json().catch(() => null)
      const refusal = planRefusalMessage(d, r.status)
      if (refusal) { setPlanNote({ message: refusal, url: planUpgradeUrl(d) }); return }
      if (!r.ok || !d) { setError('failed'); return }
      if (d.needs_resume) { setError('needs_resume'); return }
      if (d.needs_compute) { setNeedsCompute(true); return }
      setNeedsCompute(false); setData(d)
    } catch (e) { setError('failed') } finally { setLoading(false); setRecomputing(false) }
  }

  useEffect(() => { if (isLoaded && isSignedIn) load('open') }, [isLoaded, isSignedIn, companySlug])

  if (!isLoaded) return <div className="p-6 rounded-2xl bg-secondary/30 border border-border/40 animate-pulse h-40" />

  if (!isSignedIn) {
    return (
      <div className="p-6 rounded-2xl bg-gradient-to-br from-purple-500/15 to-purple-500/5 border border-purple-500/30">
        <div className="flex items-center gap-2 mb-2"><Sparkles className="w-5 h-5 text-purple-400" /><div className="font-semibold">See how well you match {companyName}</div></div>
        <p className="text-sm text-muted-foreground mb-4">Sign in and upload your resume to unlock a personalised match score, missing skills and interview readiness for {companyName}.</p>
        <Link href="/sign-in"><Button className="bg-purple-500 hover:bg-purple-600 rounded-xl gap-2"><LogIn className="w-4 h-4" /> Sign in to compute your match</Button></Link>
      </div>
    )
  }

  if (error === 'needs_resume') {
    return (
      <div className="p-6 rounded-2xl bg-amber-500/10 border border-amber-500/30">
        <div className="flex items-center gap-2 mb-2"><AlertCircle className="w-5 h-5 text-amber-400" /><div className="font-semibold">Upload your resume first</div></div>
        <p className="text-sm text-muted-foreground mb-3">We need to see your resume before we can compute your match with {companyName}.</p>
        <Link href="/resume"><Button className="bg-amber-500 hover:bg-amber-600 rounded-xl text-black">Upload resume</Button></Link>
      </div>
    )
  }

  if (planNote && !data) {
    return (
      <div className="p-6 rounded-2xl bg-amber-500/10 border border-amber-500/30" data-testid="company-match-plan-note">
        <div className="flex items-center gap-2 mb-2"><AlertCircle className="w-5 h-5 text-amber-400" /><div className="font-semibold">Your match with {companyName}</div></div>
        <p className="text-sm text-muted-foreground mb-3">{planNote.message}</p>
        <Link href={planNote.url}><Button className="bg-amber-500 hover:bg-amber-600 rounded-xl text-black">See plans</Button></Link>
      </div>
    )
  }

  if (needsCompute && !data && !loading) {
    return (
      <div className="p-6 rounded-2xl bg-gradient-to-br from-purple-500/15 to-purple-500/5 border border-purple-500/30" data-testid="company-match-calculate">
        <div className="flex items-center gap-2 mb-2"><Sparkles className="w-5 h-5 text-purple-400" /><div className="font-semibold">See how well you match {companyName}</div></div>
        <p className="text-sm text-muted-foreground mb-4">Your match with {companyName} is worked out when you ask for it. It counts as one ATS analysis on your plan.</p>
        <Button onClick={() => load('compute')} className="bg-purple-500 hover:bg-purple-600 rounded-xl gap-2"><Sparkles className="w-4 h-4" /> Calculate my match</Button>
      </div>
    )
  }

  if (loading && !data) return <div className="p-6 rounded-2xl bg-secondary/30 border border-border/40 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Computing your match with {companyName}…</div>

  if (!data) return null
  const m = data
  const scoreColor = m.overall_match >= 80 ? 'text-emerald-400' : m.overall_match >= 60 ? 'text-amber-400' : 'text-red-400'

  return (
    <div className="p-6 rounded-2xl bg-gradient-to-br from-purple-500/15 to-purple-500/5 border border-purple-500/30 relative overflow-hidden">
      <div className="absolute -top-8 -right-8 w-32 h-32 rounded-full bg-purple-500/10 blur-2xl" />
      <div className="relative">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2"><Sparkles className="w-4 h-4 text-purple-400" /><div className="text-sm font-semibold">Your match with {companyName}</div></div>
          <Button size="sm" variant="ghost" onClick={() => { setRecomputing(true); load('force') }} disabled={recomputing} className="h-7 text-[11px] gap-1">
            {recomputing ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Recalculate
          </Button>
        </div>

        {planNote ? (
          <div className="mb-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-muted-foreground" data-testid="company-match-plan-note">
            {planNote.message} <Link href={planNote.url} className="underline text-amber-300">See plans</Link>
          </div>
        ) : null}

        <div className="grid grid-cols-3 gap-4 items-start mb-5">
          <div className="col-span-1 text-center">
            <div className={`text-6xl font-semibold ${scoreColor}`}>{m.overall_match}%</div>
            <div className="text-[10px] text-muted-foreground uppercase tracking-wider mt-1">Overall Match</div>
            <Badge className="mt-2 bg-purple-500/15 text-purple-300 border-purple-500/30 text-[10px]">Confidence {m.confidence}%</Badge>
          </div>
          <div className="col-span-2 space-y-1.5">
            {Object.entries(m.scores || {}).map(([k, v]) => (
              <div key={k} className="flex items-center gap-2 text-xs">
                <span className="w-40 capitalize text-muted-foreground truncate">{k.replace(/_/g, ' ')}</span>
                <div className="flex-1 h-2 rounded-full bg-secondary/60 overflow-hidden"><div className="h-full bg-gradient-to-r from-purple-500 to-pink-500" style={{ width: `${v}%` }} /></div>
                <span className="w-9 text-right font-semibold">{v}%</span>
              </div>
            ))}
          </div>
        </div>

        {m.opportunity && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-5">
            <div className="p-3 rounded-xl bg-background/40">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Interview chance</div>
              <div className="text-lg font-semibold text-emerald-300">{m.opportunity.expected_interview_chance}%</div>
            </div>
            <div className="p-3 rounded-xl bg-background/40">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Offer chance</div>
              <div className="text-lg font-semibold text-purple-300">{m.opportunity.expected_offer_chance}%</div>
            </div>
            <div className="p-3 rounded-xl bg-background/40">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Competition</div>
              <div className="text-lg font-semibold capitalize">{m.opportunity.competition_level?.replace('_', ' ')}</div>
            </div>
            <div className="p-3 rounded-xl bg-background/40">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Salary est.</div>
              <div className="text-sm font-semibold text-sky-300">{m.opportunity.estimated_salary_range}</div>
            </div>
          </div>
        )}

        {m.why_this_fits && (
          <div className="p-4 rounded-xl bg-background/40 mb-4">
            <div className="text-[10px] uppercase tracking-wider text-purple-300 mb-1">Why this fits you</div>
            <div className="text-sm leading-relaxed">{m.why_this_fits}</div>
          </div>
        )}

        {m.opportunity?.top_3_improvements?.length > 0 && (
          <div className="mb-4">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-2">Top improvements to unlock this role</div>
            <ul className="space-y-1 text-sm">{m.opportunity.top_3_improvements.map((t, i) => <li key={i} className="flex items-start gap-2"><TrendingUp className="w-3.5 h-3.5 text-emerald-400 mt-0.5 shrink-0" /><span>{t}</span></li>)}</ul>
          </div>
        )}

        {m.missing_skills?.length > 0 && (
          <div className="mb-4">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-2">Skills to add for {companyName}</div>
            <div className="flex flex-wrap gap-1.5">{m.missing_skills.map((s, i) => <span key={i} className="text-[11px] px-2 py-0.5 rounded-md bg-red-500/10 border border-red-500/25 text-red-300">{s}</span>)}</div>
          </div>
        )}

        <div className="flex items-center justify-between mt-4 pt-3 border-t border-border/30">
          <div className="text-[10px] text-muted-foreground">{m.disclaimer} · Calculated {m.calculatedAt ? new Date(m.calculatedAt).toLocaleString() : 'just now'}</div>
          <AIFeedback feature="company_match" responseId={`${companySlug}:${m.calculatedAt}`} compact />
        </div>
      </div>
    </div>
  )
}
