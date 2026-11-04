import { TrustPageShell } from '../TrustShell'

import { withShareCards } from '@/packages/seo/share-cards'
export const metadata = withShareCards({ title: 'Security', description: 'How Not Cooked Jobs protects your career data: encryption, sign-in, access controls, storage, incident response and how to report a vulnerability.' })

export default function Page() {
  return (
    <TrustPageShell eyebrow="Security" title="How we keep" emphasis="your career safe." tone="gold" updated="June 2025">
      <p>The Career OS holds your resume, applications, offers, and career story. That’s serious. Here’s how we protect it.</p>
      <h2>Encryption</h2>
      <p>All data in transit is TLS 1.2+. All data at rest is encrypted using industry-standard AES-256.</p>
      <h2>Authentication</h2>
      <p>We use Clerk for authentication with support for passwordless email links, OTP, and SSO. Sessions are short-lived and refreshed on activity.</p>
      <h2>Access controls</h2>
      <p>Only the account owner can access their data. Support staff cannot view your resumes, applications, or offers without your explicit consent via a support session.</p>
      <h2>Storage</h2>
      <p>Uploaded documents live in a private object store with signed URLs. AI responses and metadata live in MongoDB. Nothing is stored in plaintext where it doesn’t need to be.</p>
      <h2>Incident response</h2>
      <p>We follow a documented incident response playbook. Any material incident is disclosed to affected users within 72 hours.</p>
      <h2>Reporting a vulnerability</h2>
      <p>Please email <a href="mailto:security@notcookedjobs.com">security@notcookedjobs.com</a>. We do not currently run a public bug-bounty program, but we recognise reporters in the Release Notes.</p>
    </TrustPageShell>
  )
}
