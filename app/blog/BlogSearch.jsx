'use client'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Search, Clock, ArrowRight } from 'lucide-react'

export function BlogSearch({ articles = [], categories = {} }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('all')
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return articles.filter(a => {
      if (cat !== 'all' && a.category !== cat) return false
      if (!s) return true
      return a.title.toLowerCase().includes(s) || a.description.toLowerCase().includes(s) || (a.tags||[]).some(t => t.toLowerCase().includes(s))
    })
  }, [articles, q, cat])

  return (
    <div className="not-prose">
      <div className="flex flex-col md:flex-row gap-3 mt-2">
        <label className="flex-1 flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] px-4">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search essays, tags, ATS, interviews…" className="flex-1 bg-transparent outline-none py-3 text-[14px] placeholder:text-muted-foreground" />
        </label>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setCat('all')} className={`px-3 py-2 text-[11px] uppercase tracking-[0.22em] rounded-full border transition ${cat==='all' ? 'border-primary/45 bg-primary/15 text-primary' : 'border-white/10 bg-white/[0.03] text-muted-foreground hover:text-foreground'}`}>All</button>
          {Object.entries(categories).map(([key, meta]) => (
            <button key={key} onClick={() => setCat(key)} className={`px-3 py-2 text-[11px] uppercase tracking-[0.22em] rounded-full border transition ${cat===key ? 'border-primary/45 bg-primary/15 text-primary' : 'border-white/10 bg-white/[0.03] text-muted-foreground hover:text-foreground'}`}>{meta.label}</button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 mt-8">
        {filtered.map((a) => (
          <Link key={a.slug} href={`/blog/${a.slug}`} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.28em] text-primary/80">
              <span>{categories[a.category]?.label || a.category}</span>
              <span className="opacity-40">·</span>
              <span className="text-muted-foreground inline-flex items-center gap-1"><Clock className="h-3 w-3" /> {a.readMinutes} min</span>
            </div>
            <div className="mt-3 font-display text-2xl leading-tight">{a.title}</div>
            <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">{a.description}</p>
            <div className="mt-5 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary group-hover:opacity-80">Read <ArrowRight className="h-3 w-3" /></div>
          </Link>
        ))}
        {filtered.length === 0 && <div className="text-[13px] text-muted-foreground">No essays match that filter yet.</div>}
      </div>
    </div>
  )
}
