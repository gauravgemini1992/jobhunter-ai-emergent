import PolicyPage, { policyMetadata } from '@/packages/seo/PolicyPage'
import privacy from '@/packages/seo/policies/privacy'

// The text of this page lives in packages/seo/policies/privacy.js; prices and limits come from the plan catalog.
export const metadata = policyMetadata(privacy)

export default function Page() {
  return <PolicyPage policy={privacy} eyebrow="Legal" />
}
