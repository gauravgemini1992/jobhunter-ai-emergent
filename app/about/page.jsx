import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { FROM_PRICE } from '@/packages/seo/pricing-copy'
import { withShareCards } from '@/packages/seo/share-cards'
export const metadata = withShareCards({ title: 'About', description: 'Why Not Cooked Jobs exists: one AI career operating system that sees your resume, applications, interviews and offers, not a dozen separate tools.' })
export default function Page() {
  return (
    <MarketingPageShell eyebrow="About" title="Careers deserve" emphasis="an operating system." tone="gold"
      subtitle="Not Cooked Jobs began as a small tool to make resumes recruiter-legible. It grew into an AI Career Operating System because that’s what the problem actually is.">
      <h2>Why we exist</h2>
      <p>Job hunts today are fragmented across a dozen tools — resume checkers, ATS optimisers, coaches, spreadsheets. Every tool sees a slice. The user sees the whole thing.</p>
      <p>We built the Career OS so a single system sees your resume, your goals, your applications, your interviews, and your offers — and makes intelligent decisions across all of them.</p>
      <h2>What we believe</h2>
      <ul>
        <li><strong>Explainability over cleverness.</strong> Every recommendation includes a why.</li>
        <li><strong>Craft over hype.</strong> The AI is a tool. The career belongs to you.</li>
        <li><strong>A score you can read.</strong> The ATS score comes from weighted checks, and each suggestion shows the points it could add.</li>
        <li><strong>Start free.</strong> Paid plans from {FROM_PRICE} a month, all listed on the <a href="/pricing">Pricing</a> page. Early Members shape the roadmap.</li>
      </ul>
      <h2>Where we are</h2>
      <p>We’re a small, remote team obsessed with product craft, building publicly on our <a href="/product-roadmap">Roadmap</a> and shipping updates on <a href="/updates">Updates</a>.</p>
    </MarketingPageShell>
  )
}
