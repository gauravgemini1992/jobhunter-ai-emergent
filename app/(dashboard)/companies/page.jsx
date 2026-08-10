'use client'
import { useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Building2, Search, Loader2, Users, Sparkles, Lightbulb, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'

export default function CompaniesPage() {
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState(null)

  const research = async () => {
    if (!name.trim()) { toast.error('Enter a company name'); return }
    setLoading(true); setData(null)
    try {
      const r = await fetch('/api/companies/summarize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim() }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setData(d)
    } catch (e) { toast.error(e.message) } finally { setLoading(false) }
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs uppercase tracking-wider text-purple-400 mb-2">Company Intelligence</div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Research <span className="gradient-text">smarter</span></h1>
        <p className="text-muted-foreground mt-1">AI-powered company briefs — culture, hiring style, tech stack, and how to shine there.</p>
      </div>

      <GlassCard strong className="p-4 flex flex-col md:flex-row gap-3">
        <div className="flex-1 relative"><Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && research()} placeholder="Enter a company name (e.g. Microsoft, Stripe, Anthropic)" className="pl-11 h-11 bg-secondary/60 border-border/60 rounded-2xl" /></div>
        <Button onClick={research} disabled={loading} className="h-11 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 px-6">{loading ? <><Loader2 className="w-4 h-4 animate-spin" /> Researching</> : <><Sparkles className="w-4 h-4" /> Research</>}</Button>
      </GlassCard>

      {data && (
        <div className="space-y-4">
          <GlassCard strong className="p-6">
            <div className="flex items-start gap-4">
              <div className="w-14 h-14 rounded-2xl gradient-purple grid place-items-center soft-glow"><Building2 className="w-6 h-6 text-white" /></div>
              <div className="flex-1">
                <h2 className="text-2xl font-semibold">{data.name}</h2>
                <div className="flex flex-wrap gap-2 mt-2">
                  {data.industry && <Badge className="bg-white/5 border-white/10">{data.industry}</Badge>}
                  {data.headquarters && <Badge variant="outline" className="border-border/60">{data.headquarters}</Badge>}
                  {data.size_range && <Badge variant="outline" className="border-border/60 gap-1"><Users className="w-3 h-3" /> {data.size_range}</Badge>}
                </div>
                <p className="text-sm text-muted-foreground mt-3 leading-relaxed">{data.summary}</p>
              </div>
            </div>
          </GlassCard>

          <div className="grid lg:grid-cols-2 gap-4">
            <GlassCard className="p-6">
              <h3 className="font-semibold mb-3">Tech Stack</h3>
              <div className="flex flex-wrap gap-2">{(data.tech_stack || []).map((t, i) => <Badge key={i} className="bg-purple-500/12 text-purple-300 border-purple-500/30 rounded-lg">{t}</Badge>)}</div>
            </GlassCard>
            <GlassCard className="p-6">
              <h3 className="font-semibold mb-3">Culture Pillars</h3>
              <div className="flex flex-wrap gap-2">{(data.culture_pillars || []).map((c, i) => <Badge key={i} className="bg-sky-500/12 text-sky-300 border-sky-500/30 rounded-lg">{c}</Badge>)}</div>
            </GlassCard>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <GlassCard className="p-6">
              <div className="text-xs uppercase tracking-wider text-emerald-400 mb-2">Hiring Trends</div>
              <p className="text-sm">{data.hiring_trends}</p>
              <div className="text-xs uppercase tracking-wider text-emerald-400 mt-4 mb-2">Salary Reputation</div>
              <p className="text-sm">{data.salary_qualitative}</p>
              <div className="text-xs uppercase tracking-wider text-emerald-400 mt-4 mb-2">Interview Style</div>
              <p className="text-sm">{data.interview_style}</p>
            </GlassCard>
            <GlassCard className="p-6">
              <div className="flex items-center gap-2 mb-2"><Lightbulb className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold text-sm">How to shine here</h3></div>
              <ul className="text-sm space-y-2 mb-4">{(data.strengths_for_candidate || []).map((s, i) => <li key={i} className="flex gap-2"><span className="text-emerald-400">•</span>{s}</li>)}</ul>
              <div className="flex items-center gap-2 mb-2"><AlertTriangle className="w-4 h-4 text-amber-400" /><h3 className="font-semibold text-sm">Watch outs</h3></div>
              <ul className="text-sm space-y-2">{(data.watchouts_for_candidate || []).map((s, i) => <li key={i} className="flex gap-2"><span className="text-amber-400">•</span>{s}</li>)}</ul>
            </GlassCard>
          </div>

          <GlassCard className="p-6">
            <h3 className="font-semibold mb-3">Typical Open Roles</h3>
            <div className="flex flex-wrap gap-2">{(data.typical_open_roles || []).map((r, i) => <Badge key={i} className="bg-white/5 border-white/10">{r}</Badge>)}</div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
