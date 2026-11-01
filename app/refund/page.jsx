import PolicyPage, { policyMetadata } from '@/packages/seo/PolicyPage'
import refund from '@/packages/seo/policies/refund'

// The text of this page lives in packages/seo/policies/refund.js; prices and limits come from the plan catalog.
export const metadata = policyMetadata(refund)

export default function Page() {
  return <PolicyPage policy={refund} eyebrow="Billing" />
}
