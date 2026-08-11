// Server component wrapper — exports metadata (canonical) + BreadcrumbList JSON-LD.
// RC2.1: SEO metadata fix. UI/functionality preserved verbatim in PricingClient.jsx.
import { PricingClient } from './PricingClient'
import { BreadcrumbJsonLd } from '@/packages/seo/JsonLd'

export const metadata = {
  title: 'Pricing — Not Cooked Jobs',
  description: 'Simple, transparent pricing for Not Cooked Jobs. Start with a 7-day full-access trial for ₹20. Cancel anytime.',
  alternates: { canonical: '/pricing' },
  openGraph: {
    title: 'Pricing — Not Cooked Jobs',
    description: 'Start with a 7-day full-access trial for ₹20. Cancel anytime.',
    url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/pricing`,
    siteName: 'Not Cooked Jobs',
    type: 'website',
  },
}

export default function PricingPage() {
  return (
    <>
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Pricing', href: '/pricing' }]} />
      <PricingClient />
    </>
  )
}
