import Link from 'next/link'
import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { GatedLink } from '@/packages/ui/nav/GatedLink'
import { Rocket, CircleDashed, CircleDot, CheckCircle2, Flag, Archive } from 'lucide-react'
import { repos } from '@/repositories'

export const metadata = { title: 'Product Roadmap — Not Cooked Jobs', description: 'What we\u2019re building, in progress, in beta, and recently shipped. Direct from the team.', alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/product-roadmap` } }
export const revalidate = 60

const STATUS_ORDER = ['in_progress', 'beta', 'planned', 'released', 'deprecated']
const STATUS_META = {
  in_progress: { label: 'In Progress', icon: CircleDot,    color: 'text-amber-300 border-amber-500/30 bg-amber-500/10' },
  beta:        { label: 'Beta',        icon: Flag,         color: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  planned:     { label: 'Planned',     icon: CircleDashed, color: 'text-purple-300 border-purple-500/30 bg-purple-500/10' },
  released:    { label: 'Released',    icon: CheckCircle2, color: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' },
  deprecated:  { label: 'Deprecated',  icon: Archive,      color: 'text-muted-foreground border-border/40 bg-secondary/30' },
}

async function loadRoadmap() {
  // Was: fetch(`${base}/api/public/roadmap`) — a self-HTTP-call back into this
  // same app. During `next build`'s static generation (and in a Docker
  // build specifically, confirmed against Render) nothing is listening on
  // that URL yet, so the fetch doesn't fail fast — it hangs until Next's
  // per-page build timeout (60s x3 retries), then aborts the entire build.
  // Call the same repository the API route (`/api/public/roadmap`) itself
  // calls, directly — identical data, no self-referential network hop.
  try {
    const items = await repos.publicRoadmap.listPublic()
    return items || []
  } catch { return [] }
}

export default async function ProductRoadmapPage() {
  const items = await loadRoadmap()
  const grouped = {}
  for (const it of items) (grouped[it.status] = grouped[it.status] || []).push(it)
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      <main className="max-w-4xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Product Roadmap', href: '/product-roadmap' }]} />
        <div className="flex items-center gap-3 mb-3"><Rocket className="w-6 h-6 text-purple-400" /><h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Product Roadmap</h1></div>
        <p className="text-muted-foreground max-w-2xl">Everything we’re building for Not Cooked Jobs. Updated by our team — not marketing.</p>

        {items.length === 0 ? (
          <div className="mt-10 p-8 rounded-2xl bg-secondary/30 border border-border/40 text-center">
            <CircleDashed className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
            <div className="text-sm text-muted-foreground">The roadmap is being finalized. Check back soon.</div>
            <GatedLink href="/dashboard" className="text-xs text-purple-400 hover:underline mt-3 inline-block">Explore the product →</GatedLink>
          </div>
        ) : (
          <div className="mt-8 space-y-8">
            {STATUS_ORDER.filter(s => grouped[s]?.length).map(s => {
              const meta = STATUS_META[s]; const Icon = meta.icon
              return (
                <section key={s}>
                  <div className="flex items-center gap-2 mb-3">
                    <span className={`text-xs px-2.5 py-1 rounded-full border ${meta.color} inline-flex items-center gap-1.5`}><Icon className="w-3 h-3" />{meta.label}</span>
                    <span className="text-xs text-muted-foreground">{grouped[s].length} items</span>
                  </div>
                  <div className="space-y-3">{grouped[s].map(it => (
                    <div key={it.id} className="p-4 rounded-2xl bg-secondary/30 border border-border/40">
                      <div className="flex items-start justify-between gap-3">
                        <div className="font-medium">{it.title}</div>
                        <div className="flex items-center gap-2 shrink-0">
                          {it.priority && <span className={`text-[10px] px-1.5 py-0.5 rounded-md ${it.priority === 'critical' ? 'bg-red-500/15 text-red-300' : it.priority === 'high' ? 'bg-amber-500/15 text-amber-300' : 'bg-muted text-muted-foreground'}`}>{it.priority}</span>}
                          {it.version && <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-purple-500/15 text-purple-300">v{it.version}</span>}
                        </div>
                      </div>
                      {it.description && <div className="text-sm text-muted-foreground mt-1 leading-relaxed">{it.description}</div>}
                    </div>
                  ))}</div>
                </section>
              )
            })}
          </div>
        )}
      </main>
      <MarketingFooter />
    </div>
  )
}
