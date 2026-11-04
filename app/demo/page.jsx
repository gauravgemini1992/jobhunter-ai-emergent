// v3.5.0 — Public Demo Mode. No auth, no DB writes, no real API calls.
import { DemoClient } from './DemoClient'
import { BreadcrumbJsonLd } from '@/packages/seo/JsonLd'

export const metadata = {
  title: 'Try the AI Career OS — Live Demo',
  description: 'Experience the world’s first AI Career Operating System in under a minute. See resume intelligence, ATS scoring, career roadmap, interview studio, applications, and offers — no signup required.',
  alternates: { canonical: '/demo' },
  openGraph: {
    title: 'Live Demo — The AI Career OS',
    description: 'See the full Career OS in action. Zero signup, zero commitment.',
    url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/demo`,
    siteName: 'Not Cooked Jobs',
    type: 'website',
    images: ['/og-default.png'],
  },
  twitter: { card: 'summary_large_image', title: 'Live Demo — The AI Career OS', description: 'See the full Career OS in action. Zero signup, zero commitment.', images: ['/og-default.png'] },
}

export default function DemoPage() {
  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Demo', href: '/demo' }]} />
      <DemoClient />
    </>
  )
}
