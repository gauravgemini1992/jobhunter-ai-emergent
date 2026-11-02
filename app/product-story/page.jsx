import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'The Product Story · From resume tool to Career OS — Not Cooked Jobs',
  description: 'How Not Cooked Jobs went from a small resume-parsing tool to a full AI Career Operating System. The design principles, engineering choices, and the moment we knew.',
  alternates: { canonical: '/product-story' },
  openGraph: { title: 'The Product Story · Not Cooked Jobs', description: 'The design principles behind the AI Career OS.', url: `${BASE}/product-story`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og/product-story.png`, width: 1200, height: 630, alt: 'Product story — Not Cooked Jobs' }] },
  twitter: { card: 'summary_large_image', title: 'The Product Story · Not Cooked Jobs', description: 'From resume tool to Career Operating System.' },
  keywords: ['product story', 'notcookedjobs journey', 'career os origin', 'design principles'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Product Story', href: '/product-story' }]} />
      <MarketingPageShell eyebrow="The Product Story" title="It started with" emphasis="a broken resume." tone="purple"
        subtitle="The AI Career OS wasn't the plan. It was the honest answer to what our users actually needed.">
        <h2>Chapter 1 — The tiny tool</h2>
        <p>We built a small utility to check whether a resume was recruiter-legible. Upload PDF, get feedback. That was it. Users loved it. But every conversation ended with the same question: “great, but what do I do next?”</p>
        <h2>Chapter 2 — The realisation</h2>
        <p>You can't answer “what next” without seeing the whole picture. The resume is a single frame. The career is the film. Once we saw that, we stopped building tools and started building an OS.</p>
        <h2>Chapter 3 — The six engines</h2>
        <p>We asked: what are the six moments where a career gets made or lost? The answer came fast: <a href="/how-it-works">resume, ATS, jobs, interviews, applications, offers</a>. Each got a dedicated engine. All six now share memory.</p>
        <h2>Chapter 4 — Design principles</h2>
        <ul>
          <li><strong>One narrative.</strong> Every screen belongs to the same story.</li>
          <li><strong>Cinematic, not decorative.</strong> Motion earns its place by carrying meaning.</li>
          <li><strong>Explainable everywhere.</strong> AI without a “why” is a black box, not a coach.</li>
          <li><strong>Deterministic where it matters.</strong> Scoring must be reproducible.</li>
        </ul>
        <h2>Chapter 5 — The early days</h2>
        <p>We kept the free plan small on purpose, a taste of the resume tools, and put our effort into the paid plans. Early Members who tell us what to build next shape the roadmap. That’s the fair trade for a system that will hold your career for years.</p>
        <h2>Chapter 6 — The next chapter</h2>
        <p>Voice mock interviews. Video rehearsal. Long-term coaching. A recruiter marketplace. All on the <a href="/product-roadmap">Roadmap</a>. All shaped by Early Member votes.</p>
        <h2>Read next</h2>
        <p><a href="/founder-story">Founder Story</a> · <a href="/mission">Our Mission</a> · <a href="/vision">Our Vision</a></p>
      </MarketingPageShell>
    </>
  )
}
