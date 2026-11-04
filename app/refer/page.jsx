import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { ReferralClient } from './ReferralClient'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Refer a friend',
  description: 'Invite three friends and skip the Founding Member queue. Five friends unlocks the Founding+ badge. Ten unlocks Ambassador consideration.',
  alternates: { canonical: '/refer' },
  openGraph: { title: 'Refer a friend · Not Cooked Jobs', description: 'Skip the queue with three invites.', url: `${BASE}/refer`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Refer a friend · Not Cooked Jobs', description: 'Skip the queue with three invites.', images: ['/og-default.png'] },
  keywords: ['referral', 'refer a friend', 'founding member queue', 'ambassador nomination', 'career os referral'],
}

export default function Page({ searchParams }) {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Refer', href: '/refer' }]} />
      <MarketingPageShell eyebrow="Refer a friend" title="Three invites," emphasis="one queue skip." tone="gold"
        subtitle="Founding Members shape the roadmap. The fastest way to help us build it is to bring someone you’d want to build with.">
        <ReferralClient />
        <h2>How it works</h2>
        <ol>
          <li>Copy your referral link (above).</li>
          <li>Share it with three people who’d get value from the Career OS.</li>
          <li>The moment three sign up, you jump to the front of the Founding Member queue.</li>
          <li>At five sign-ups, the Founding+ badge is added to your profile.</li>
          <li>At ten, you’re auto-nominated for the next Ambassador cohort.</li>
        </ol>
        <h2>Ground rules</h2>
        <ul>
          <li>No cash rewards. This is a signal-quality program.</li>
          <li>No purchased signups. We audit for genuine activity.</li>
          <li>No spam — be someone you’d be happy to work with.</li>
        </ul>
      </MarketingPageShell>
    </>
  )
}
