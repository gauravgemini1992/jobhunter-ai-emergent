import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { FROM_PRICE } from '@/packages/seo/pricing-copy'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Our Mission',
  description: 'Our mission is to give every ambitious professional an AI Career Operating System that thinks about their entire career — not just one slice of it.',
  alternates: { canonical: '/mission' },
  openGraph: {
    title: 'Our Mission · Not Cooked Jobs',
    description: 'An AI Career Operating System for every ambitious professional. Start free.',
    url: `${BASE}/mission`, siteName: 'Not Cooked Jobs', type: 'website',
    images: [{ url: `${BASE}/og-default.png`, width: 1200, height: 630, alt: 'Not Cooked Jobs — Our Mission' }],
  },
  twitter: { card: 'summary_large_image', title: 'Our Mission · Not Cooked Jobs', description: 'One OS. Every career decision. Explainable AI. Start free.', images: ['/og-default.png'] },
  keywords: ['ai career', 'career os', 'mission', 'notcookedjobs mission', 'career operating system'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Mission', href: '/mission' }]} />
      <MarketingPageShell eyebrow="Our Mission" title="Every career" emphasis="deserves an OS." tone="gold"
        subtitle="We believe every ambitious professional deserves an AI system that understands their whole career — not just one slice of it. Resume, ATS, jobs, interviews, offers, growth. One OS. One narrative.">
        <h2>The problem we're solving</h2>
        <p>The modern career is fragmented. Resume tools don't talk to ATS tools. Interview coaches don't see your applications. Salary sites don't know your offers. You end up as the integration layer — copy-pasting across a dozen tabs, losing context, losing momentum.</p>
        <p>We think that's backwards. The user shouldn't be the glue. The <a href="/why">Career OS should be</a>.</p>
        <h2>Our mission, in one line</h2>
        <p><strong>To give every professional an AI Career Operating System that sees the whole career and helps them decide with clarity.</strong></p>
        <h2>What that looks like in practice</h2>
        <ul>
          <li><strong>One shared memory.</strong> Your resume, applications, interviews, and offers all live in one intelligent context.</li>
          <li><strong>Explainable recommendations.</strong> Every AI suggestion includes a “why”. No black boxes.</li>
          <li><strong>A score you can read.</strong> The ATS score comes from weighted checks, and each suggestion shows the points it could add.</li>
          <li><strong>Start free.</strong> Paid plans from {FROM_PRICE} a month. Early Members shape the roadmap.</li>
        </ul>
        <h2>Who this is for</h2>
        <p>Engineers negotiating their fifth offer. Product managers pivoting into AI. New grads decoding the hidden rules of hiring. Career switchers who need a system, not a spreadsheet.</p>
        <p>If your career matters to you, we built this for you.</p>
        <h2>What we won't do</h2>
        <ul>
          <li>We won't auto-apply on your behalf. Consent is non-negotiable.</li>
          <li>We won't sell your data. Ever.</li>
          <li>We won't hide the AI behind marketing gloss. Read our <a href="/trust/ai-transparency">AI Transparency</a> page.</li>
        </ul>
        <h2>The long arc</h2>
        <p>An AI Career OS is not a one-year product. It's a multi-decade companion. See our <a href="/vision">Vision</a> for where we're headed and our <a href="/product-roadmap">Roadmap</a> for what's next.</p>
      </MarketingPageShell>
    </>
  )
}
