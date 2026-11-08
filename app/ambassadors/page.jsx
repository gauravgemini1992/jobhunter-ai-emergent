import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Ambassadors',
  description: 'Become an Ambassador — a small cohort of Early Members who shape the Career OS, get early access to unreleased engines, and a direct Slack line to the founders.',
  alternates: { canonical: '/ambassadors' },
  openGraph: { title: 'Ambassadors · Not Cooked Jobs', description: 'The Founding Ten — shape the Career OS.', url: `${BASE}/ambassadors`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og-default.png`, width: 1200, height: 630, alt: 'Ambassadors · Not Cooked Jobs' }] },
  twitter: { card: 'summary_large_image', title: 'Ambassadors · Not Cooked Jobs', images: ['/og-default.png'] },
  keywords: ['ambassadors', 'founding ten', 'ambassador program', 'community ambassadors'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Ambassadors', href: '/ambassadors' }]} />
      <MarketingPageShell eyebrow="Ambassadors" title="The Founding" emphasis="Ten." tone="purple"
        subtitle="Ten Early Members become Ambassadors each quarter. They shape what ships next.">
        <h2>What Ambassadors get</h2>
        <ul>
          <li><strong>Early access</strong> to unreleased engines — voice, video, agents.</li>
          <li><strong>Direct Slack channel</strong> with the founders.</li>
          <li><strong>5× roadmap voting weight</strong> once voting opens at public launch (Early Members get 3×; Ambassadors get 5×).</li>
          <li><strong>Co-branded profile card</strong> with the Ambassador mark.</li>
          <li><strong>Quarterly founder call</strong> — 45 minutes, agenda set by the cohort.</li>
        </ul>
        <h2>What we ask in return</h2>
        <ul>
          <li>Use the OS for real career decisions and share what breaks.</li>
          <li>Bring one substantive piece of feedback per month.</li>
          <li>Help welcome new Early Members in the community.</li>
        </ul>
        <h2>Who we're looking for</h2>
        <p>Early Members who care about product craft, career equity, and building in public. Domain doesn't matter — engineering, product, design, marketing, ops, research. Attitude does.</p>
        <h2>How to apply</h2>
        <p>Sign up as an <a href="/pricing">Early Member</a>, use the OS for at least 14 days, then email <a href="mailto:partners@notcookedjobs.com?subject=Ambassador%20application">partners@notcookedjobs.com</a> with a short note on what you'd change first.</p>
        <h2>Selection</h2>
        <p>Ten seats per quarter. Applications close on the 20th of the last month of each quarter. Selections are announced on the first of the following quarter.</p>
      </MarketingPageShell>
    </>
  )
}
