import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import Link from 'next/link'
import { BookOpen, Calculator, Compass, Sparkles, Users, Trophy, Scale, LineChart } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Career Knowledge Hub',
  description: 'The Career Knowledge Hub — blog, guides, tools, blueprints, comparisons, use cases, and AI resources. One place for every career decision.',
  alternates: { canonical: '/knowledge' },
  openGraph: { title: 'Career Knowledge Hub · Not Cooked Jobs', description: 'One hub for every career decision.', url: `${BASE}/knowledge`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Career Knowledge Hub · Not Cooked Jobs', description: 'One hub for every career decision.', images: ['/og-default.png'] },
  keywords: ['career knowledge', 'career learning hub', 'career resources', 'career guides', 'career tools'],
}

const CARDS = [
  { icon: BookOpen,   label: 'Blog',            href: '/blog',        text: 'Founder-written essays on careers, AI, resume, and interviews.' },
  { icon: Calculator, label: 'Career Tools Hub', href: '/tools',       text: 'A resume keyword matcher and eight free calculators: ATS, ROI, Health, Salary, Readiness, and more.' },
  { icon: Users,      label: 'Use Cases',        href: '/for',         text: 'The OS tuned for students, engineers, PMs, sales, marketing, career switchers.' },
  { icon: Trophy,     label: 'Success Blueprints', href: '/blueprints', text: 'Step-by-step transformations — first job, first promotion, AI transition, leadership.' },
  { icon: Scale,      label: 'Comparisons',      href: '/vs',          text: 'Honest side-by-sides with the tools you already use.' },
  { icon: Compass,    label: 'How It Works',     href: '/how-it-works',text: 'Six engines, one shared memory. End-to-end walkthrough.' },
  { icon: Sparkles,   label: 'AI Resource Center', href: '/ai-resources', text: 'How we use AI — responsibly, explainably, and never for training on your data.' },
  { icon: LineChart,  label: 'Product Roadmap',  href: '/product-roadmap', text: 'What ships next — vote, comment, shape the OS.' },
]

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Knowledge', href: '/knowledge' }]} />
      <MarketingPageShell eyebrow="Career Knowledge Hub" title="Everything" emphasis="the OS knows." tone="gold"
        subtitle="One hub for every career decision — essays, tools, blueprints, comparisons, and the resources that ship with the Career OS.">
        <div className="not-prose grid gap-4 md:grid-cols-2 mt-4">
          {CARDS.map((c) => (
            <Link key={c.href} href={c.href} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
              <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10"><c.icon className="h-5 w-5 text-primary" /></div>
              <div className="mt-5 font-display text-xl leading-tight">{c.label}</div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{c.text}</p>
            </Link>
          ))}
        </div>
      </MarketingPageShell>
    </>
  )
}
