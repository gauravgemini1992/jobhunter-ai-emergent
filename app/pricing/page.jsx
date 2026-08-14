// v3.4.0 — Server wrapper for Beta pricing. Handles metadata + searchParams gate.
import { PricingClient } from './PricingClient'
import { BetaPricing } from './BetaPricing'
import { BreadcrumbJsonLd } from '@/packages/seo/JsonLd'

export const metadata = {
  title: 'Founding Member · Free During Beta — Not Cooked Jobs',
  description: 'Not Cooked Jobs is free during Beta. Founding Members get unlimited access, early features, and help shape the Career OS. Premium plans coming soon.',
  alternates: { canonical: '/pricing' },
  openGraph: {
    title: 'Founding Member · Free During Beta — Not Cooked Jobs',
    description: 'Free during Beta. Founding Members shape the future of the AI Career OS.',
    url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/pricing`,
    siteName: 'Not Cooked Jobs',
    type: 'website',
  },
}

export default async function PricingPage({ searchParams }) {
  const sp = (await searchParams) || {}
  const preview = sp.preview === '1'
  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Pricing', href: '/pricing' }]} />
      {preview ? <PricingClient /> : <BetaPricing />}
    </>
  )
}
