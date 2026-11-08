import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Community',
  description: 'The Not Cooked Jobs community: Early Members, Ambassadors, career challenges and roadmap voting. Voting, challenges and the Discord and Slack hub open at public launch.',
  alternates: { canonical: '/community' },
  openGraph: { title: 'Community · Not Cooked Jobs', description: 'Early Members shape the Career OS.', url: `${BASE}/community`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og-default.png`, width: 1200, height: 630, alt: 'Community · Not Cooked Jobs' }] },
  twitter: { card: 'summary_large_image', title: 'Community · Not Cooked Jobs', images: ['/og-default.png'] },
  keywords: ['community', 'early members', 'ambassadors', 'career community', 'roadmap voting'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Community', href: '/community' }]} />
      <MarketingPageShell eyebrow="Community" title="Careers move faster" emphasis="in good company." tone="purple"
        subtitle="The Not Cooked Jobs community is a small, high-signal group of Early Members, Ambassadors, and career-minded builders shaping the OS in public.">
        <h2>Early Members</h2>
        <p>The first cohort. Early access to new features. Permanent recognition. When roadmap voting opens, your vote will count 3×. <a href="/pricing">See the plans</a>.</p>
        <h2>Ambassadors</h2>
        <p>Ten Early Members become Ambassadors each quarter. Ambassadors get early access to unreleased engines, a direct Slack channel with the founders, and a co-branded profile. <a href="/ambassadors">Apply here</a>.</p>
        <h2>Roadmap voting</h2>
        <p>Voting opens at public launch. Every feature on the <a href="/product-roadmap">Roadmap</a> will be votable, and Early Members' votes will count 3×. Until then, write to <a href="mailto:support@notcookedjobs.com">support@notcookedjobs.com</a> and tell us what you need most.</p>
        <h2>Career challenges</h2>
        <p>Monthly member-run challenges start once the community hub opens — resume rewrites, mock interview swaps, offer war-rooms. Winners will get a permanent badge and, at Ambassador level, a founder call.</p>
        <h2>Discord & Slack</h2>
        <p>The community hub opens at public launch. Early Members get the invite first. Both Discord and Slack are supported so no one has to switch chat apps.</p>
        <h2>Community principles</h2>
        <ul>
          <li><strong>Signal over noise.</strong> No promo spam. No affiliate drops.</li>
          <li><strong>Careers are personal.</strong> What's shared in DM stays in DM.</li>
          <li><strong>Kindness is a feature.</strong> Ambassadors moderate; founders show up.</li>
        </ul>
      </MarketingPageShell>
    </>
  )
}
