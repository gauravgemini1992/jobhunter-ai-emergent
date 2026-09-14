import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Case Studies · Real outcomes from the AI Career OS · Not Cooked Jobs',
  description: 'How Founding Members used the AI Career Operating System to land offers, negotiate salaries, and land interviews at top companies.',
  alternates: { canonical: '/case-studies' },
  openGraph: { title: 'Case Studies · Not Cooked Jobs', description: 'Real outcomes from Founding Members.', url: `${BASE}/case-studies`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og/case-studies.png`, width: 1200, height: 630, alt: 'Case Studies · Not Cooked Jobs' }] },
  twitter: { card: 'summary_large_image', title: 'Case Studies · Not Cooked Jobs' },
  keywords: ['case studies', 'career success stories', 'career os outcomes', 'ai resume results'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Case Studies', href: '/case-studies' }]} />
      <MarketingPageShell eyebrow="Case Studies" title="Real outcomes." emphasis="Real Founding Members." tone="purple"
        subtitle="The Career OS is in Founding Member Beta. Here's a preview of the case study framework we'll publish as outcomes ship in. Every case study will be voluntary, verified, and told in the member's own voice.">
        <h2>How our case studies work</h2>
        <ul>
          <li><strong>Voluntary.</strong> We never publish outcomes without written consent.</li>
          <li><strong>Verified.</strong> Offers, timelines, and outcomes are checked against source documents.</li>
          <li><strong>Attributed only when the member wants it.</strong> Anonymised versions are welcome.</li>
          <li><strong>Honest about the mix.</strong> We publish what worked and what didn't — no cherry picking.</li>
        </ul>
        <h2>The three formats</h2>
        <h3>1 — The Landing (one-role case study)</h3>
        <p>One target role. One search. From resume-in to offer-in. What the OS did, what the member did, what took longer than expected.</p>
        <h3>2 — The Pivot (career switch case study)</h3>
        <p>Bigger transition — new industry, new function, or new geography. Roadmap decisions, skill gaps, interview strategy, offer negotiation.</p>
        <h3>3 — The Negotiation (offer-focused case study)</h3>
        <p>Multiple offers or a single high-stakes offer. How the OS compared, prepared, and rehearsed the negotiation. What the delta was.</p>
        <h2>Preview: the Founding Cohort</h2>
        <p>We're onboarding Founding Members throughout Beta. If you'd like to be one of the first case studies, <a href="/sign-up">claim Founding Access</a> and mention it during onboarding. Founding case studies get a permanent “Founding Member” recognition on their public profile and full editorial control over the published version.</p>
        <h2>Read more</h2>
        <p><a href="/testimonials">Testimonials</a> · <a href="/founder-story">Founder Story</a> · <a href="/how-it-works">How It Works</a></p>
      </MarketingPageShell>
    </>
  )
}
