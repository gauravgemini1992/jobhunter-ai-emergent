import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Partners · Distribution, Integration, and Co-marketing · Not Cooked Jobs',
  description: 'Partner with Not Cooked Jobs — bootcamps, coaches, career services, universities, and content platforms. Distribution, integrations, and co-marketing.',
  alternates: { canonical: '/partners' },
  openGraph: { title: 'Partners · Not Cooked Jobs', description: 'Bring the AI Career OS to your community.', url: `${BASE}/partners`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og/partners.png`, width: 1200, height: 630, alt: 'Partners · Not Cooked Jobs' }] },
  twitter: { card: 'summary_large_image', title: 'Partners · Not Cooked Jobs' },
  keywords: ['partners', 'partnerships', 'career bootcamp', 'coaching', 'career services', 'university partners'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Partners', href: '/partners' }]} />
      <MarketingPageShell eyebrow="Partners" title="Bring the Career OS" emphasis="to your community." tone="gold"
        subtitle="Coaches, bootcamps, universities, career services teams, and content creators — we work with partners who put the learner first.">
        <h2>Who we partner with</h2>
        <ul>
          <li><strong>Coaches.</strong> Give clients a system that remembers your notes and their goals.</li>
          <li><strong>Bootcamps.</strong> Ship graduates with a working Career OS, not just a certificate.</li>
          <li><strong>Universities.</strong> Add an AI career layer for undergrads and grad students.</li>
          <li><strong>Career services teams.</strong> Scale support without scaling headcount.</li>
          <li><strong>Content platforms.</strong> Embed the Career OS as a companion for your audience.</li>
        </ul>
        <h2>Three partnership models</h2>
        <h3>1 — Distribution</h3>
        <p>Cohort-based access, custom Founding Member codes, co-branded dashboards.</p>
        <h3>2 — Integration</h3>
        <p>API access (post-launch) for ATS resume checks, offer comparisons, and career milestone webhooks.</p>
        <h3>3 — Co-marketing</h3>
        <p>Guest essays, joint reports, webinars, and community events. All revenue-neutral, all editorial control.</p>
        <h2>What we won't do</h2>
        <ul>
          <li>Pay-to-play recruiter listings.</li>
          <li>Data-sharing partnerships. User data stays user data.</li>
          <li>Referral schemes that gamify user harm.</li>
        </ul>
        <h2>Get in touch</h2>
        <p>Email <a href="mailto:partners@notcookedjobs.com">partners@notcookedjobs.com</a> with your org, audience size, and what you'd like to build together. We reply within 3 business days.</p>
      </MarketingPageShell>
    </>
  )
}
