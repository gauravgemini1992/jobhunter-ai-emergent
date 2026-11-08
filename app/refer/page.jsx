import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { ReferralClient } from './ReferralClient'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Refer a friend',
  description: 'Referral rewards open at public launch. Nothing is counted yet. Here is what we plan.',
  alternates: { canonical: '/refer' },
  // Kept out of search results until referrals really work (nothing is counted today). Remove this line when they open.
  robots: { index: false, follow: true },
  openGraph: { title: 'Refer a friend · Not Cooked Jobs', description: 'Referral rewards open at public launch.', url: `${BASE}/refer`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Refer a friend · Not Cooked Jobs', description: 'Referral rewards open at public launch.', images: ['/og-default.png'] },
  keywords: ['referral', 'refer a friend', 'ambassador nomination', 'career os referral'],
}

export default function Page({ searchParams }) {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Refer', href: '/refer' }]} />
      <MarketingPageShell eyebrow="Refer a friend" title="Referrals open" emphasis="at public launch." tone="gold"
        subtitle="Nothing is counted and no rewards are earned yet. Here is what we plan, so you know what is coming. Until then, the best way to help is to bring someone you’d want to build with.">
        <ReferralClient />
        <h2>How it will work</h2>
        <ol>
          <li>When referrals open, your own referral link will appear on this page.</li>
          <li>Share it with people who’d get value from the Career OS.</li>
          <li>When three of them sign up, you move to the front of the waitlist.</li>
          <li>At five sign-ups, the Founding+ badge is added to your profile.</li>
          <li>At ten, you’re put forward for the next Ambassador cohort.</li>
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
