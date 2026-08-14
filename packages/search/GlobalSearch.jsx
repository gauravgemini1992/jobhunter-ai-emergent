'use client'
// v4.1.0 — Global marketing search. Client-side fuzzy across every content surface.
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Search, BookOpen, Calculator, Users, Trophy, Scale, GraduationCap, Sparkles, ArrowRight, Compass } from 'lucide-react'

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
const score = (hay, needle) => { const h = norm(hay), n = norm(needle); if (!n) return 0; if (h === n) return 100; if (h.startsWith(n)) return 80; if (h.includes(n)) return 60; const nt = n.split(' '); let s = 0; for (const t of nt) if (t.length > 2 && h.includes(t)) s += 15; return s }

const ICONS = { blog: BookOpen, tool: Calculator, use: Users, blueprint: Trophy, comparison: Scale, academy: GraduationCap, page: Compass, resource: Sparkles }

export function GlobalSearch({ items = [] }) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('all')
  const KINDS = [
    { key: 'all',        label: 'Everything' },
    { key: 'blog',       label: 'Blog' },
    { key: 'tool',       label: 'Tools' },
    { key: 'use',        label: 'Use cases' },
    { key: 'blueprint',  label: 'Blueprints' },
    { key: 'comparison', label: 'Comparisons' },
    { key: 'academy',    label: 'Academy' },
    { key: 'page',       label: 'Pages' },
  ]
  const results = useMemo(() => {
    const filtered = items.filter(i => kind === 'all' || i.kind === kind)
    if (!q.trim()) return filtered.slice(0, 20)
    return filtered.map(i => ({ ...i, _s: Math.max(score(i.title, q) * 1.5, score(i.description, q), score((i.tags || []).join(' '), q) * 1.2) }))
      .filter(r => r._s > 20).sort((a, b) => b._s - a._s).slice(0, 30)
  }, [items, q, kind])
  return (
    <div className="not-prose">
      <div className="flex flex-col md:flex-row gap-3">
        <label className="flex-1 flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] px-4">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search essays, tools, use cases, blueprints, comparisons…" className="flex-1 bg-transparent outline-none py-3 text-[14px] placeholder:text-muted-foreground" autoFocus />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {KINDS.map(k => (
          <button key={k.key} onClick={() => setKind(k.key)} className={`px-3 py-1.5 text-[11px] uppercase tracking-[0.22em] rounded-full border transition ${kind===k.key ? 'border-primary/45 bg-primary/15 text-primary' : 'border-white/10 bg-white/[0.03] text-muted-foreground hover:text-foreground'}`}>{k.label}</button>
        ))}
      </div>
      <div className="mt-6 text-[11px] uppercase tracking-[0.22em] text-muted-foreground">{results.length} result{results.length === 1 ? '' : 's'}</div>
      <div className="grid gap-3 md:grid-cols-2 mt-3">
        {results.map((r) => {
          const Icon = ICONS[r.kind] || Compass
          return (
            <Link key={r.href} href={r.href} className="group glass rounded-2xl p-5 hover:border-primary/40 transition">
              <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.28em] text-primary/80">
                <Icon className="h-3.5 w-3.5" /><span>{r.kindLabel}</span>
              </div>
              <div className="mt-2 font-display text-lg leading-tight">{r.title}</div>
              {r.description && (<p className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground line-clamp-2">{r.description}</p>)}
              <div className="mt-3 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary group-hover:opacity-80">Open <ArrowRight className="h-3 w-3" /></div>
            </Link>
          )
        })}
        {results.length === 0 && (<div className="text-[13px] text-muted-foreground">No matches yet. Try a broader term.</div>)}
      </div>
    </div>
  )
}
