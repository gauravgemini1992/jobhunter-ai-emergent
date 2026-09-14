import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Press · Not Cooked Jobs — The AI Career Operating System',
  description: 'Press releases, media assets, boilerplate, founder bios, and interview contact for Not Cooked Jobs.',
  alternates: { canonical: '/press' },
  openGraph: { title: 'Press · Not Cooked Jobs', description: 'Press releases and media kit.', url: `${BASE}/press`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: `${BASE}/og/press.png`, width: 1200, height: 630, alt: 'Press · Not Cooked Jobs' }] },
  twitter: { card: 'summary_large_image', title: 'Press · Not Cooked Jobs' },
  keywords: ['press', 'media', 'press kit', 'notcookedjobs press', 'ai career news'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Press', href: '/press' }]} />
      <MarketingPageShell eyebrow="Press" title="For journalists," emphasis="analysts, and storytellers." tone="gold"
        subtitle="Everything you need to write about Not Cooked Jobs — boilerplate, founder bios, high-resolution assets, and a direct line to press@notcookedjobs.com.">
        <h2>One-line description</h2>
        <p>Not Cooked Jobs is an AI Career Operating System — resume, ATS, jobs, interviews, applications, and offers — unified into one intelligent room. Free during Beta.</p>
        <h2>Boilerplate (50 words)</h2>
        <p><em>Not Cooked Jobs is the world's first AI Career Operating System. Six intelligence engines — resume, ATS, jobs, interviews, applications, and offers — share one memory to help ambitious professionals decide with clarity. Currently in Founding Member Beta, free for the earliest users.</em></p>
        <h2>Boilerplate (150 words)</h2>
        <p><em>Not Cooked Jobs is the world's first AI Career Operating System, built for the moment every career decision — resume, ATS, jobs, interviews, applications, and offers — got scattered across a dozen disconnected tools. Six intelligence engines share a single memory so the AI understands your full context, not just one slice. Every recommendation is explainable, every ATS score is deterministic, and every user's data stays their own. The platform is currently in Founding Member Beta — free, uncapped, and shaped by the earliest users. Voice mock interviews, video rehearsal, and long-term coaching are on the public roadmap. Not Cooked Jobs was founded by a small remote team obsessed with product craft and career equity, and is available worldwide.</em></p>
        <h2>Recent releases</h2>
        <ul>
          <li><strong>{new Date().toISOString().slice(0,10)}</strong> — Founding Member Beta opens. Read the announcement on <a href="/updates">Updates</a>.</li>
          <li><strong>2026-07-30</strong> — The AI Career OS reference build ships. Six engines, unified memory. See the <a href="/how-it-works">How It Works</a> page.</li>
        </ul>
        <h2>Founder bios & headshots</h2>
        <p>Available on request. Email <a href="mailto:press@notcookedjobs.com">press@notcookedjobs.com</a>.</p>
        <h2>Brand assets</h2>
        <p>Logos, colour tokens, typography, and OG images live on the <a href="/brand">Brand Guidelines</a> and <a href="/media-kit">Media Kit</a> pages.</p>
        <h2>Interview requests</h2>
        <p>Podcast, print, and TV interviews — please email <a href="mailto:press@notcookedjobs.com">press@notcookedjobs.com</a> with the outlet, format, and target date.</p>
        <h2>Fact check</h2>
        <p>We aim to be a source you can trust. If any statistic or claim needs verification, email <a href="mailto:press@notcookedjobs.com">press@notcookedjobs.com</a> and we'll turn it around within 24 hours.</p>
      </MarketingPageShell>
    </>
  )
}
