// Product and Offer structured data for /pricing, built from the plan catalog so it can never disagree with the page.
// Server component: the JSON is in the first HTML the crawler gets.
import { BUSINESS } from '@/packages/seo/business'
import { billingMode } from '@/services/entitlements/plan.catalog'

function Json({ data }) {
  // JSON.stringify output with "<" escaped cannot close the script tag, whatever the plan names contain.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />
}

const rupees = (paise) => (Number(paise) / 100).toFixed(2)

// ISO 8601 length of one billing period, for the plans that renew. When the plans are sold as passes (one payment, nothing renews) no
// plan has a billing period, and saying so would tell search engines and shoppers that the price repeats.
function billingDuration(plan, mode = billingMode()) {
  if (!plan.renewable || mode !== 'subscriptions') return undefined
  if (plan.duration_days === 365) return 'P1Y'
  if (plan.duration_days === 30) return 'P1M'
  return undefined
}

function offerFor(plan, url) {
  const duration = billingDuration(plan)
  return {
    '@type': 'Offer',
    price: rupees(plan.price_paise),
    priceCurrency: plan.currency || 'INR',
    availability: 'https://schema.org/InStock',
    url,
    ...(duration
      ? { priceSpecification: { '@type': 'UnitPriceSpecification', price: rupees(plan.price_paise), priceCurrency: plan.currency || 'INR', billingDuration: duration } }
      : {}),
  }
}

export function pricingGraph({ plans, voicePack, base = BUSINESS.siteUrl }) {
  const url = `${base}/pricing#plans`
  const brand = { '@type': 'Brand', name: BUSINESS.brand }
  const products = plans.map((plan) => ({
    '@type': 'Product',
    name: `${BUSINESS.brand} ${plan.name}`,
    description: plan.description,
    brand,
    category: plan.renewable && billingMode() === 'subscriptions' ? 'Career tools subscription' : 'Career tools',
    offers: offerFor(plan, url),
  }))
  if (voicePack) {
    products.push({
      '@type': 'Product',
      name: `${BUSINESS.brand} ${voicePack.name}`,
      description: voicePack.description,
      brand,
      category: 'Career tools add-on',
      offers: offerFor({ ...voicePack, renewable: false }, `${base}/pricing#extra-voice-interview`),
    })
  }
  return { '@context': 'https://schema.org', '@graph': products }
}

export function PricingJsonLd({ plans, voicePack }) {
  const base = process.env.NEXT_PUBLIC_BASE_URL || BUSINESS.siteUrl
  return <Json data={pricingGraph({ plans, voicePack, base })} />
}
