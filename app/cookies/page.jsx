import PolicyPage, { policyMetadata } from '@/packages/seo/PolicyPage'
import { CookieChoices } from '@/packages/seo/CookieChoices'
import cookies from '@/packages/seo/policies/cookies'

// The text of this page lives in packages/seo/policies/cookies.js and is kept in step with the cookie section of the Privacy Policy.
export const metadata = policyMetadata(cookies)

export default function Page() {
  return (
    <PolicyPage policy={cookies} eyebrow="Privacy">
      <CookieChoices />
    </PolicyPage>
  )
}
