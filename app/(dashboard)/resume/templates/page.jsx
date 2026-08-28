'use client'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { FileText, ChevronLeft, Shield, Award, Building2, ChevronRight, Info, Filter, MapPin } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/packages/utils/cn'

export default function TemplatesPage() {
  const [items, setItems] = useState([])
  const [industry, setIndustry] = useState('All')
  const [seniority, setSeniority] = useState('All')
  const [industries, setIndustries] = useState(['All'])
  const [seniorities, setSeniorities] = useState(['All'])
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/resume/templates')
        const d = await r.json()
        setItems(d.items || [])
        setIndustries(['All', ...(d.industries || [])])
        setSeniorities(['All', ...(d.seniorities || [])])
      } finally { setLoading(false) }
    })()
  }, [])

  const filtered = useMemo(() => items.filter(t => {
    if (industry !== 'All' && t.industry !== industry) return false
    if (seniority !== 'All' && !(t.seniority || []).includes(seniority)) return false
    return true
  }), [items, industry, seniority])

  return (
    <div className="space-y-6">
      <div>
        <Link href="/resume" className="text-xs text-purple-400 hover:underline flex items-center gap-1 mb-1"><ChevronLeft className="w-3 h-3" /> Back to Resume</Link>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl gradient-purple grid place-items-center soft-glow"><FileText className="w-5 h-5 text-white" /></div>
          Resume Template Marketplace
        </h1>
        <p className="text-muted-foreground mt-1">Ten hand-crafted, ATS-friendly templates. Filter by industry and seniority.</p>
      </div>

      <GlassCard className="p-4">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><Filter className="w-3.5 h-3.5" /> Filter</div>
          <Select value={industry} onValueChange={setIndustry}>
            <SelectTrigger className="h-9 w-44 rounded-xl bg-secondary/60 border-border/60 text-xs"><SelectValue placeholder="Industry" /></SelectTrigger>
            <SelectContent>{industries.map(i => <SelectItem key={i} value={i}>{i}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={seniority} onValueChange={setSeniority}>
            <SelectTrigger className="h-9 w-44 rounded-xl bg-secondary/60 border-border/60 text-xs"><SelectValue placeholder="Seniority" /></SelectTrigger>
            <SelectContent>{seniorities.map(s => <SelectItem key={s} value={s}>{s === 'All' ? 'All' : s.charAt(0).toUpperCase() + s.slice(1)}</SelectItem>)}</SelectContent>
          </Select>
          <div className="text-xs text-muted-foreground ml-auto">{filtered.length} of {items.length} templates</div>
        </div>
      </GlassCard>

      {loading ? (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">{Array.from({ length: 6 }).map((_, i) => <GlassCard key={i} className="h-72 p-5"><div className="animate-pulse w-full h-full bg-white/5 rounded-2xl" /></GlassCard>)}</div>
      ) : filtered.length === 0 ? (
        <GlassCard className="p-10 text-center text-sm text-muted-foreground">No templates match this filter — try widening the criteria.</GlassCard>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((t, idx) => (
            <motion.div key={t.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.03 }}>
              <GlassCard className="p-5 hover:bg-background/60 transition-colors cursor-pointer h-full flex flex-col" onClick={() => setSelected(t)}>
                {/* Preview */}
                <TemplatePreview template={t} />
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div>
                    <div className="font-semibold text-sm">{t.name}</div>
                    <div className="text-[11px] text-muted-foreground">{t.tagline}</div>
                  </div>
                  <Badge className={cn('text-[10px] shrink-0', t.ats_compatibility >= 95 ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25' : 'bg-amber-500/15 text-amber-300 border-amber-500/25')}>
                    <Shield className="w-3 h-3 mr-0.5" /> {t.ats_compatibility}% ATS
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-1 mt-auto pt-2">
                  <Badge variant="outline" className="text-[10px]"><Building2 className="w-2.5 h-2.5 mr-1" /> {t.industry}</Badge>
                  {(t.seniority || []).slice(0, 2).map(s => <Badge key={s} variant="outline" className="text-[10px] capitalize">{s}</Badge>)}
                </div>
              </GlassCard>
            </motion.div>
          ))}
        </div>
      )}

      <TemplateDetailDialog template={selected} onClose={() => setSelected(null)} />
    </div>
  )
}

function TemplatePreview({ template: t }) {
  return (
    <div className="mb-4 aspect-[8.5/11] w-full rounded-lg bg-white overflow-hidden relative shadow-lg" style={{ maxHeight: 180 }}>
      <div className="h-full flex flex-col p-2 gap-1 text-[6px] text-gray-800">
        <div className="h-3 w-2/3 rounded-sm" style={{ background: t.color }} />
        <div className="h-1.5 w-1/2 bg-gray-300 rounded-sm" />
        <div className="h-1 w-1/3 bg-gray-300 rounded-sm mt-0.5" />
        <div className="h-px bg-gray-200 my-1" />
        {(t.sections || []).slice(0, 5).map((s, i) => (
          <div key={i} className="space-y-0.5">
            <div className="h-1.5 w-1/4 rounded-sm" style={{ background: t.color, opacity: 0.7 }} />
            <div className="h-1 w-full bg-gray-200 rounded-sm" />
            <div className="h-1 w-11/12 bg-gray-200 rounded-sm" />
            <div className="h-1 w-4/5 bg-gray-200 rounded-sm" />
          </div>
        ))}
      </div>
      <div className="absolute inset-0 bg-gradient-to-t from-white/0 via-transparent to-transparent" />
    </div>
  )
}

function TemplateDetailDialog({ template: t, onClose }) {
  if (!t) return null
  return (
    <Dialog open={!!t} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto bg-background/95 backdrop-blur rounded-3xl border-border/60">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl grid place-items-center" style={{ background: t.color }}><FileText className="w-4 h-4 text-white" /></div>
            {t.name}
          </DialogTitle>
        </DialogHeader>
        <div className="grid md:grid-cols-[minmax(0,240px)_1fr] gap-6">
          <div className="space-y-3">
            <TemplatePreview template={t} />
            <Badge className={cn('w-full justify-center', t.ats_compatibility >= 95 ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25' : 'bg-amber-500/15 text-amber-300 border-amber-500/25')}>
              <Shield className="w-3 h-3 mr-1" /> ATS compatibility {t.ats_compatibility}%
            </Badge>
          </div>
          <div className="space-y-3">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Tagline</div>
              <div className="text-sm">{t.tagline}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Best for</div>
              <div className="text-sm">{t.best_for}</div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="outline"><Building2 className="w-3 h-3 mr-1" /> {t.industry}</Badge>
              {(t.seniority || []).map(s => <Badge key={s} variant="outline" className="capitalize">{s}</Badge>)}
              {(t.geography || []).map(g => <Badge key={g} variant="outline"><MapPin className="w-3 h-3 mr-1" /> {g}</Badge>)}
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Sections</div>
              <div className="flex flex-wrap gap-1.5">{(t.sections || []).map(s => <Badge key={s} className="bg-purple-500/10 text-purple-300 border-purple-500/25">{s}</Badge>)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-1">Strengths</div>
              <ul className="text-xs list-disc pl-4 space-y-0.5">{(t.strengths || []).map((s, i) => <li key={i}>{s}</li>)}</ul>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-amber-400 mb-1">Watch-outs</div>
              <ul className="text-xs list-disc pl-4 space-y-0.5">{(t.watchouts || []).map((s, i) => <li key={i}>{s}</li>)}</ul>
            </div>
            <div className="flex gap-2 pt-2">
              <Link href={`/resume?template=${t.id}`} className="flex-1">
                <Button className="w-full bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2">Use this Template <ChevronRight className="w-4 h-4" /></Button>
              </Link>
              <Button variant="outline" onClick={onClose} className="rounded-2xl">Close</Button>
            </div>
            <div className="text-[10px] text-muted-foreground flex items-center gap-1 pt-1"><Info className="w-3 h-3" /> Templates are optimised for ATS parsers; edit within Resume Intelligence to fill in your details.</div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
