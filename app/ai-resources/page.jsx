import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import Link from 'next/link'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'AI Resource Center',
  description: 'How Not Cooked Jobs uses AI — the models, the guardrails, the explainability commitments, and how you can influence the AI that shapes your career.',
  alternates: { canonical: '/ai-resources' },
  openGraph: { title: 'AI Resource Center · Not Cooked Jobs', description: 'Responsible AI for careers.', url: `${BASE}/ai-resources`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'AI Resource Center · Not Cooked Jobs', description: 'Responsible AI for careers.', images: ['/og-default.png'] },
  keywords: ['responsible ai', 'ai transparency', 'ai in careers', 'explainable ai'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'AI Resource Center', href: '/ai-resources' }]} />
      <MarketingPageShell eyebrow="AI Resource Center" title="Responsible AI," emphasis="explained." tone="purple"
        subtitle="AI decisions shape your career. Ours are explainable and never trained on your data.">
        <h2>Principles that guide us</h2>
        <ul>
          <li><strong>Explainability first.</strong> Every AI recommendation includes a “why”.</li>
          <li><strong>A score you can read.</strong> The ATS score comes from weighted checks, and each suggestion shows the points it could add.</li>
          <li><strong>Consent for action.</strong> Auto-apply, outreach, and profile changes require your explicit approval.</li>
          <li><strong>No training on your data.</strong> Your resume, applications, and conversations are never used to train third-party models.</li>
          <li><strong>Auditability.</strong> Every AI action is logged, timestamped, and reviewable in your account.</li>
        </ul>
        <h2>Models we use</h2>
        <p>We use best-in-class provider models under strict privacy contracts. The full list, including model versions and provider policies, is on <Link href="/trust/ai-transparency">AI Transparency</Link>. Read the deeper design principles on <Link href="/trust/how-ai-works">How AI Works</Link> and our <Link href="/trust/responsible-ai">Responsible AI</Link> commitments.</p>
        <h2>Guides and essays</h2>
        <ul>
          <li><Link href="/blog/how-ats-really-works">How ATS actually works — scoring, explained</Link></li>
          <li><Link href="/blog/rehearsal-beats-intuition">Rehearsal beats intuition — the 20-minute method</Link></li>
          <li><Link href="/blog/why-cinematic-ux-matters">Why cinematic UX matters for careers</Link></li>
        </ul>
        <h2>Report an issue</h2>
        <p>Every AI output has a Report button. Reported outputs are triaged within 24 hours by a human on our team. Aggregate report data drives the model rubrics on the next release.</p>
      </MarketingPageShell>
    </>
  )
}
