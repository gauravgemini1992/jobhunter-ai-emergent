import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { NewsletterSignup } from './NewsletterSignup'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'The Career Signal · Weekly newsletter',
  description: 'A weekly signal on AI, careers, hiring, and the Career OS. One founder-written email every Sunday. No spam. No affiliate noise.',
  alternates: { canonical: '/newsletter' },
  openGraph: { title: 'The Career Signal · Weekly newsletter', description: 'Founder-written. Weekly. Zero noise.', url: `${BASE}/newsletter`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og-default.png`, width: 1200, height: 630, alt: 'The Career Signal · Newsletter' }] },
  twitter: { card: 'summary_large_image', title: 'The Career Signal · Not Cooked Jobs', images: ['/og-default.png'] },
  keywords: ['career newsletter', 'ai newsletter', 'hiring signal', 'notcookedjobs newsletter'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Newsletter', href: '/newsletter' }]} />
      <MarketingPageShell eyebrow="The Career Signal" title="One signal." emphasis="Every Sunday." tone="gold"
        subtitle="A founder-written weekly newsletter on AI, careers, and hiring. Short. Useful. No spam. Unsubscribe anytime.">
        <NewsletterSignup />
        <h2>What you'll get</h2>
        <ul>
          <li><strong>One founder essay</strong> on careers, AI, or hiring — 3-minute read.</li>
          <li><strong>Three signals</strong> from the week — one hiring, one product, one culture.</li>
          <li><strong>One tactic</strong> you can use before Monday morning.</li>
          <li><strong>Zero</strong> affiliate links, sponsored content, or growth-hacky nonsense.</li>
        </ul>
        <h2>Past editions</h2>
        <p>The archive opens on public launch. Founding Beta subscribers get the first 12 issues before anyone else.</p>
        <h2>Why we write it</h2>
        <p>Because the best careers are built with taste, not tricks. A short weekly signal is how we share what we're seeing across thousands of resumes, offers, and interview rehearsals.</p>
      </MarketingPageShell>
    </>
  )
}
