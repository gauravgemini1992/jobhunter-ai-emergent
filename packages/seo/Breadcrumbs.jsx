import Link from 'next/link'
import { ChevronRight, Home } from 'lucide-react'
import { BreadcrumbJsonLd } from './JsonLd'

export function Breadcrumbs({ items = [] }) {
  if (!items?.length) return null
  const full = [{ label: 'Home', href: '/' }, ...items]
  return (
    <>
      <BreadcrumbJsonLd items={full} />
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-foreground mb-6 flex-wrap">
        {full.map((it, i) => {
          const last = i === full.length - 1
          return (
            <div key={i} className="flex items-center gap-1">
              {i === 0 && <Home className="w-3 h-3" />}
              {last
                ? <span className="text-foreground font-medium">{it.label}</span>
                : <Link href={it.href} className="hover:text-purple-400 transition">{it.label}</Link>}
              {!last && <ChevronRight className="w-3 h-3 opacity-50" />}
            </div>
          )
        })}
      </nav>
    </>
  )
}

export function RelatedLinks({ items = [], title = 'Related resources' }) {
  if (!items?.length) return null
  return (
    <section className="mt-12 border-t border-border/40 pt-8">
      <h2 className="text-lg font-semibold mb-4">{title}</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {items.map((r, i) => (
          <Link key={i} href={r.href} className="group flex items-center justify-between p-4 rounded-2xl bg-secondary/40 border border-border/40 hover:border-purple-500/60 hover:bg-purple-500/5 transition">
            <span className="text-sm font-medium group-hover:text-purple-300">{r.label}</span>
            <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-purple-400 transition" />
          </Link>
        ))}
      </div>
    </section>
  )
}

export function ReadingTime({ text = '', minutes }) {
  const m = minutes ?? Math.max(1, Math.round((String(text || '').split(/\s+/).filter(Boolean).length) / 220))
  return <span className="text-xs text-muted-foreground">⏱ {m} min read</span>
}

export function LastUpdated({ iso }) {
  if (!iso) return null
  const d = new Date(iso)
  return <span className="text-xs text-muted-foreground">Updated {d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
}

export function ShareButtons({ url, title }) {
  const encoded = typeof window !== 'undefined' ? encodeURIComponent(url || window.location.href) : encodeURIComponent(url || '')
  const t = encodeURIComponent(title || '')
  return (
    <div className="flex items-center gap-2 mt-6">
      <span className="text-xs text-muted-foreground">Share:</span>
      <a href={`https://twitter.com/intent/tweet?url=${encoded}&text=${t}`} target="_blank" rel="noopener noreferrer" className="text-xs px-3 py-1.5 rounded-xl bg-secondary/60 hover:bg-secondary border border-border/40 transition">Twitter</a>
      <a href={`https://www.linkedin.com/sharing/share-offsite/?url=${encoded}`} target="_blank" rel="noopener noreferrer" className="text-xs px-3 py-1.5 rounded-xl bg-secondary/60 hover:bg-secondary border border-border/40 transition">LinkedIn</a>
      <a href={`https://www.facebook.com/sharer/sharer.php?u=${encoded}`} target="_blank" rel="noopener noreferrer" className="text-xs px-3 py-1.5 rounded-xl bg-secondary/60 hover:bg-secondary border border-border/40 transition">Facebook</a>
      <a href={`https://api.whatsapp.com/send?text=${t}%20${encoded}`} target="_blank" rel="noopener noreferrer" className="text-xs px-3 py-1.5 rounded-xl bg-secondary/60 hover:bg-secondary border border-border/40 transition">WhatsApp</a>
    </div>
  )
}
