import PolicyPage, { policyMetadata } from '@/packages/seo/PolicyPage'
import shipping from '@/packages/seo/policies/shipping'

// The text of this page lives in packages/seo/policies/shipping.js; prices and limits come from the plan catalog.
export const metadata = policyMetadata(shipping)

export default function Page() {
  return <PolicyPage policy={shipping} eyebrow="Billing" />
}
