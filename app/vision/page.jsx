import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Our Vision · The AI Career Operating System — Not Cooked Jobs',
  description: 'Our vision is a world where every professional has an AI companion that understands their career, remembers their context, and helps them make better decisions for decades — not weeks.',
  alternates: { canonical: '/vision' },
  openGraph: { title: 'Our Vision · Not Cooked Jobs', description: 'A career OS for every professional, for the next 30 years.', url: `${BASE}/vision`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og/vision.png`, width: 1200, height: 630, alt: 'Not Cooked Jobs Vision' }] },
  twitter: { card: 'summary_large_image', title: 'Our Vision · Not Cooked Jobs', description: 'A companion your career grows with — not a tool you outgrow.' },
  keywords: ['ai career vision', 'career operating system vision', 'future of work', 'ai career companion'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Vision', href: '/vision' }]} />
      <MarketingPageShell eyebrow="Our Vision" title="A companion" emphasis="your career grows with." tone="purple"
        subtitle="Careers unfold over decades. Tools should too. We're building an OS that remembers, adapts, and grows with you — from your first interview to your final board seat.">
        <h2>Where the industry is</h2>
        <p>Career tooling today is a checkout aisle. Buy a resume review. Buy an ATS check. Buy a mock interview. Buy a course. Every purchase is a shallow slice. Nothing remembers you tomorrow.</p>
        <h2>Where we're going</h2>
        <p>We believe the next generation of career software will look nothing like the current one. It will be:</p>
        <ul>
          <li><strong>Persistent.</strong> One memory across every career moment.</li>
          <li><strong>Agentic, with consent.</strong> The OS can act on your behalf — but only when you say so.</li>
          <li><strong>Explainable.</strong> Every decision, traceable.</li>
          <li><strong>Cinematic.</strong> Beautiful, because your career deserves beauty.</li>
          <li><strong>Longitudinal.</strong> It sees the arc, not just this week.</li>
        </ul>
        <h2>The 10-year vision</h2>
        <p>By 2035, we believe every professional in the world will have an AI Career OS — the way they have an email inbox today. It will know their history, their goals, their offers, their negotiations, their teams, their mentors. It will run in the background and step forward at the exact moment they need a nudge, a plan, or a rehearsal.</p>
        <p>Not Cooked Jobs is building that OS. Today, in Beta, we're solving the six most painful parts: <a href="/how-it-works">resume, ATS, jobs, interviews, applications, offers</a>. Tomorrow: voice, video, agents, and long-term coaching.</p>
        <h2>The line we won't cross</h2>
        <p>We won't build an AI that replaces the human. The career belongs to you. The AI is a tool. Read our <a href="/trust/responsible-ai">Responsible AI</a> commitments.</p>
        <h2>Follow the build</h2>
        <p>Every meaningful step ships to <a href="/updates">Updates</a>. Every feature lands on the <a href="/product-roadmap">Roadmap</a>. Every Founding Member gets a vote.</p>
      </MarketingPageShell>
    </>
  )
}
