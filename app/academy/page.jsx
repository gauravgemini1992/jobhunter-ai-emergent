import Link from 'next/link'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { COURSES } from '@/content/courses'
import { GraduationCap, ArrowRight } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: { absolute: 'Not Cooked Jobs Academy · Coming Soon' },
  description: 'The Not Cooked Jobs Academy — ten focused programs on resume craft, ATS mastery, interviews, LinkedIn, negotiation, and career transitions. Cohorts open post-Beta.',
  alternates: { canonical: '/academy' },
  openGraph: { title: 'Not Cooked Jobs Academy', description: 'Ten focused programs on the Career OS.', url: `${BASE}/academy`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Not Cooked Jobs Academy', description: 'Ten focused programs on the Career OS.', images: ['/og-default.png'] },
  keywords: ['career academy', 'career courses', 'career bootcamp', 'ai career academy', 'career transition course'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Academy', href: '/academy' }]} />
      <MarketingPageShell eyebrow="Academy · Coming Post-Beta" title="Ten programs." emphasis="One system." tone="gold"
        subtitle="Every Academy program pairs with the Career OS — you don’t just learn, you ship. Cohorts open once the Beta stabilises. Founding Members get the first invitation.">
        <div className="not-prose grid gap-4 md:grid-cols-2 mt-4">
          {COURSES.map((c) => (
            <Link key={c.slug} href={`/academy/${c.slug}`} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
              <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10"><GraduationCap className="h-5 w-5 text-primary" /></div>
              <div className="mt-5 text-[10px] uppercase tracking-[0.28em] text-primary/80">{c.level} · {c.duration}</div>
              <div className="mt-1 font-display text-xl leading-tight">{c.title}</div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{c.promise}</p>
              <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary group-hover:opacity-80">Curriculum <ArrowRight className="h-3 w-3" /></div>
            </Link>
          ))}
        </div>
      </MarketingPageShell>
    </>
  )
}
