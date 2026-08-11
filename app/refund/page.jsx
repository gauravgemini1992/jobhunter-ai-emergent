import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'

export const metadata = { title: 'Refund Policy — Not Cooked Jobs', description: 'Our refund policy for Not Cooked Jobs subscriptions.', alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/refund` } }

export default function Page() {
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader /><OrganizationJsonLd />
      <main className="max-w-3xl mx-auto px-6 md:px-10 py-10 prose prose-invert">
        <Breadcrumbs items={[{ label: 'Refund', href: '/refund' }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Refund Policy</h1>
        <p className="text-muted-foreground text-sm">Last updated: June 2026</p>
        <p>We want you to love Not Cooked Jobs. Here’s how refunds work.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">7-day trial</h2>
        <p className="text-sm text-muted-foreground">The intro plan is ₹20 for 7 days full access. This trial fee is non-refundable because you get full product access immediately.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Monthly, Quarterly and Annual plans</h2>
        <p className="text-sm text-muted-foreground">If you cancel within <strong>3 days</strong> of a new subscription renewal (not the trial), and you have used the product less than 10 minutes in that window, email <a href="mailto:billing@notcookedjobs.com" className="text-purple-400">billing@notcookedjobs.com</a> for a full refund within 5 business days.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Cancellation</h2>
        <p className="text-sm text-muted-foreground">You can cancel your subscription any time from Settings. You keep access until the end of the current billing period.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Failed payments</h2>
        <p className="text-sm text-muted-foreground">If Razorpay reports a failed payment, we retry once. If it still fails, your account is downgraded to the free tier automatically.</p>
        <h2 className="text-xl font-semibold mt-6 mb-2">Enterprise plans</h2>
        <p className="text-sm text-muted-foreground">Custom terms are set in the contract. Contact <a href="mailto:sales@notcookedjobs.com" className="text-purple-400">sales@notcookedjobs.com</a>.</p>
      </main>
      <MarketingFooter />
    </div>
  )
}
