import PolicyPage, { policyMetadata } from '@/packages/seo/PolicyPage'
import terms from '@/packages/seo/policies/terms'

// The text of this page lives in packages/seo/policies/terms.js; prices and limits come from the plan catalog.
export const metadata = policyMetadata(terms)

export default function Page() {
  return <PolicyPage policy={terms} eyebrow="Legal" />
}
