import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import Link from 'next/link'
import { BookOpen, ArrowRight, Sparkles } from 'lucide-react'
export const metadata = { title: 'Blog · Not Cooked Jobs', description: 'Notes on careers, AI, and building the Career OS. Coming soon.', alternates: { canonical: '/blog' } }

const SOON = [
  { t: 'How our ATS engine actually works',       h: 'Deterministic scoring, explainable to the last point.',                  href: '/trust/how-ai-works' },
  { t: 'Why cinematic UX matters for careers',    h: 'The stakes are high. Beauty is not decoration — it’s a signal.',        href: '/founder-story' },
  { t: 'Rehearsal beats intuition',               h: 'Nine rubrics that improve interview performance in 20 minutes a day.',     href: '/demo' },
  { t: 'Founding Member: how it works',           h: 'Unlimited access. Permanent recognition. Roadmap influence.',              href: '/pricing' },
]

export default function Page() {
  return (
    <MarketingPageShell eyebrow="Blog" title="Notes on careers," emphasis="AI and craft." tone="purple"
      subtitle="Longer essays land here soon. For now, start with these anchor pages.">
      <div className="not-prose mt-4 grid gap-3 md:grid-cols-2">
        {SOON.map((p) => (
          <Link key={p.t} href={p.href} className="group glass rounded-2xl p-5 hover:border-primary/40 transition">
            <div className="grid h-9 w-9 place-items-center rounded-2xl border border-primary/25 bg-primary/10"><BookOpen className="h-4 w-4 text-primary" /></div>
            <div className="mt-4 font-display text-lg leading-tight">{p.t}</div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">{p.h}</p>
            <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary group-hover:opacity-80">Read <ArrowRight className="h-3 w-3" /></div>
          </Link>
        ))}
      </div>
      <h2 className="mt-12">Subscribe</h2>
      <p>New essays about once a month. Email <a href="mailto:hello@notcookedjobs.dev">hello@notcookedjobs.dev</a> with subject <strong>subscribe</strong>.</p>
    </MarketingPageShell>
  )
}
